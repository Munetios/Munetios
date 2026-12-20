/*!
 * Munetios WebFilter extension: background service worker (Manifest V3)
 * - Enforces Global, Class and temporary device blocks before pages load: rules are compiled
 *   into declarativeNetRequest redirects, so a blocked page never starts loading. A navigation
 *   listener with the same engine stays as a backup.
 * - Device name and class come from the dashboard (or managed policy). Students can't change them.
 * - Injects sanitized UserCSS and its bundled font when requested with
 *   chrome.scripting.insertCSS, which page CSPs (font-src, style-src) can't block.
 * - Blocked pages are replaced by the WebFilter block page at <server>/blocked.
 *   Restricted pages, including /blocked itself, never receive UserCSS.
 * - Blocked text: URLs containing it are blocked, and each page's content script gets
 *   the list so text containing it can't be submitted. Nothing students type is changed.
 *   Only Always allow (plus bypasses and Teacher session/Scene allows) is exempt.
 * - Scenes and sessions: a Teacher's active Scene (Free time allow list, Lesson Allow only or Block)
 *   and websites allowed for a running session are compiled into the same redirect rules, and an
 *   alarm refreshes everything when a scene, session or temporary rule ends.
 * - UserCSS editor (side panel): students write their own styles; they only run when
 *   "Inject UserCSS" is on, and always through the school's UserCSS policy sandbox.
 * - Remote management: waits for commands while the periodic heartbeat reports device status.
 */
importScripts("categories.js", "policy-engine.js");

const Engine = self.MunetiosWebFilterEngine;
const HEARTBEAT_ALARM = "mwf-heartbeat";
const EXPIRY_ALARM = "mwf-expiry";
const SCREEN_PRIVACY_VERSION = 2;
const injected = new Map();
const tabQueues = new Map();
const mainRequests = new Map();
const navigationStarts = new Map();
const blockCommits = new Map();
let ruleSync = Promise.resolve();

/* ------------------------------------------------------------- settings */

async function readBundled(name) {
  try {
    const response = await fetch(chrome.runtime.getURL(name));
    return response.ok ? await response.json() : null;
  } catch (error) {
    return null;
  }
}

async function readManaged() {
  try {
    return (await chrome.storage.managed.get(null)) || {};
  } catch (error) {
    return {};
  }
}

async function getSettings() {
  const [bundled, managed, local] = await Promise.all([
    readBundled("config.json"),
    readManaged(),
    chrome.storage.local.get(["deviceId", "assignedName", "assignedClassId", "workspaceName"]),
  ]);
  const config = Object.assign({}, bundled || {});
  ["serverUrl", "orgId", "enrollToken"].forEach(key => { if (typeof managed[key] === "string" && managed[key]) config[key] = managed[key]; });
  // Managed policy first, then what an Admin or Teacher set in the dashboard. Never the student.
  const fromDashboard = { deviceName: local.assignedName, classId: local.assignedClassId, studentName: "" };
  const pick = key => (typeof managed[key] === "string" && managed[key] ? managed[key] : fromDashboard[key] || "");
  return {
    serverUrl: String(config.serverUrl || "").replace(/\/+$/, ""),
    orgId: config.orgId || "",
    workspaceName: String(local.workspaceName || config.workspaceName || "").slice(0, 120),
    enrollToken: config.enrollToken || "",
    deviceId: local.deviceId || "",
    deviceName: pick("deviceName"),
    studentName: pick("studentName"),
    classId: pick("classId"),
    managed: {
      deviceName: !!managed.deviceName,
      studentName: !!managed.studentName,
      classId: !!managed.classId,
      server: !!managed.serverUrl,
    },
  };
}

async function ensureDeviceId() {
  const { deviceId } = await chrome.storage.local.get("deviceId");
  if (deviceId) return deviceId;
  const created = "dev-" + crypto.randomUUID();
  await chrome.storage.local.set({ deviceId: created });
  return created;
}

async function getPolicy() {
  const { policy } = await chrome.storage.local.get("policy");
  if (policy) return policy;
  const bundled = await readBundled("policy.json");
  if (bundled) await chrome.storage.local.set({ policy: bundled, policyVersion: Number(bundled.version) || 0 });
  return bundled || { global: {}, classes: [] };
}

async function getContext() {
  const [settings, policy, local] = await Promise.all([
    getSettings(),
    getPolicy(),
    chrome.storage.local.get(["tempBlocks", "tempAllows", "locked", "injectUserCss", "userStyles"]),
  ]);
  const now = Date.now();
  const tempBlocks = (local.tempBlocks || []).filter(block => !block.until || block.until > now);
  const tempAllows = (local.tempAllows || []).filter(item => !item.until || item.until > now);
  return {
    settings, policy, tempBlocks, tempAllows, locked: local.locked || null, classId: settings.classId, now,
    blockPageUrl: blockPageUrl(settings),
    injectUserCss: !!local.injectUserCss,
    userStyles: Array.isArray(local.userStyles) ? local.userStyles : [],
  };
}

/* ------------------------------------------------------------ enforcement */

function blockPageUrl(settings) {
  return settings.serverUrl ? settings.serverUrl + "/blocked" : "";
}

function blockPage(ctx, mode, ticket) {
  const query = new URLSearchParams(ticket ? { mode, ticket } : { mode });
  return (ctx.blockPageUrl || "about:blank") + "?" + query;
}

const blockKey = tabId => "blockPage:" + tabId;
const pendingBlockKey = tabId => "pendingBlockPage:" + tabId;

async function showBlockPage(tabId, ctx, mode, target = "", message = "") {
  if (!ctx.blockPageUrl) return;
  const url = blockPage(ctx, mode, crypto.randomUUID());
  await chrome.storage.session.set({ [pendingBlockKey(tabId)]: { url, mode, target, message, expires: Date.now() + 60000 } });
  await chrome.tabs.update(tabId, { url }).catch(() => {});
}

/* ------------------------------------------------- redirect before load */
// Compiles the policy into declarativeNetRequest rules (priority mirrors the engine's order).
const ALL_PAGES = "^(https?://.*)$";
const SEP = "(?:[^a-z0-9]|%[0-9a-f]{2})";

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redirectTo(ctx, mode) {
  return { type: "redirect", redirect: { url: blockPage(ctx, mode) } };
}

// The 17 WebFilter languages; browser locales map onto them (es-MX -> es-419, zh-HK -> zh-TW, ...).
const FRAME_LOCALES = ["en-US", "en-GB", "es-419", "es-ES", "es-US", "fr-FR", "fr-CA", "de", "it", "pt-BR", "pt-PT", "zh-CN", "zh-TW", "ko", "ar", "hi", "co"];
function frameBlockPath() {
  const language = chrome.i18n.getUILanguage().replace(/_/g, "-");
  const family = language.split("-")[0];
  const region = (language.split("-")[1] || "").toUpperCase();
  let locale = FRAME_LOCALES.find(item => item.toLowerCase() === language.toLowerCase()) || "";
  if (!locale) {
    if (family === "en") locale = ["GB", "AU", "NZ", "IE", "IN", "ZA"].includes(region) ? "en-GB" : "en-US";
    else if (family === "es") locale = region === "ES" ? "es-ES" : region === "US" ? "es-US" : "es-419";
    else if (family === "fr") locale = region === "CA" ? "fr-CA" : "fr-FR";
    else if (family === "pt") locale = region === "PT" ? "pt-PT" : "pt-BR";
    else if (family === "zh") locale = ["TW", "HK", "MO", "HANT"].includes(region) ? "zh-TW" : "zh-CN";
    else locale = FRAME_LOCALES.includes(family) ? family : "en-US";
  }
  return "/frame-blocked/" + locale + ".html";
}

function patternCondition(value, type) {
  const pattern = Engine.normalizePattern(value, type);
  if (!pattern) return null;
  if (pattern.type === "domain") return { regexFilter: ALL_PAGES, requestDomains: [pattern.value] };
  if (pattern.type === "keyword") return { regexFilter: "^(https?://.*" + escapeRegex(pattern.value) + ".*)$" };
  return urlPatternCondition(pattern.value, "https?");
}

// Dedicated advertising and cross-site measurement endpoints.
// Never use hostname prefixes such as "ad*": admin.microsoft.com, adobe.com,
// and adafruit.com are legitimate websites, not ad-delivery services.
const ADS_AND_TRACKERS = [
  "2mdn.net", "adform.net", "adnxs.com", "ads-twitter.com", "adsrvr.org",
  "advertising.com", "amazon-adsystem.com", "app-measurement.com", "bat.bing.com",
  "bidr.io", "bizible.com", "bluekai.com", "casalemedia.com", "chartbeat.com",
  "clarity.ms", "criteo.com", "criteo.net", "demdex.net", "doubleclick.net",
  "everesttech.net", "google-analytics.com", "googleadservices.com",
  "googlesyndication.com", "googletagservices.com", "hotjar.com", "hotjar.io",
  "imrworldwide.com", "indexww.com", "krxd.net", "lijit.com", "mathtag.com",
  "mixpanel.com", "moatads.com", "omtrdc.net", "openx.net", "outbrain.com",
  "pippio.com", "pubmatic.com", "quantserve.com", "revcontent.com",
  "rfihub.com", "rlcdn.com", "rubiconproject.com", "scorecardresearch.com",
  "sharethrough.com", "smartadserver.com", "spotxchange.com", "taboola.com",
  "teads.tv", "tealiumiq.com", "turn.com", "yieldmo.com", "yldbt.com",
];
// Dedicated tracking hosts: never block their entire parent service domain.
const ADS_AND_TRACKER_HOSTS = [
  "adservice.google.com", "analytics.tiktok.com", "analytics.twitter.com",
  "pixel.facebook.com", "tr.snapchat.com",
];
// Preserve admin console functionality. Site-safety, classroom, and hard-block
// policies still take precedence over this optional privacy filtering.
const PRIVACY_EXEMPT_INITIATORS = [
  "admin.microsoft.com", "admin.google.com", "admin.googleworkspace.com",
  "admin.shopify.com", "admin.atlassian.com", "admin.munetios.com",
  "webfilter.munetios.com",
];

function urlPatternCondition(value, schemes) {
  const prefix = value.replace(/^www\./, "");
  const endOfHost = prefix.search(/[/?]/);
  const host = endOfHost === -1 ? prefix : prefix.slice(0, endOfHost);
  const path = endOfHost === -1 ? "" : prefix.slice(endOfHost);
  const tail = path.includes("?") ? ".*" : "(?:[/?#].*)?";
  return { regexFilter: "^(?:" + schemes + ")://(?:[^/?]*@)?(?:www\\.)?" + escapeRegex(host) + "(?::[0-9]+)?" + escapeRegex(path) + tail + "$" };
}

function hardBlockCondition(rule) {
  const pattern = Engine.normalizePattern(rule.value, rule.type);
  if (!pattern) return null;
  if (pattern.type === "domain") return { requestDomains: [pattern.value] };
  if (pattern.type === "keyword") {
    const keyword = escapeRegex(pattern.value);
    return { regexFilter: "^(?:https?|wss?)://(?:[^/?]*@)?[^/?]*" + keyword + "|^(?:https?|wss?)://[^/?]+[/?][^#]*" + keyword };
  }
  return urlPatternCondition(pattern.value, "https?|wss?");
}

function compilePrivacyRules(ctx, firstId) {
  const policy = Engine.normalizePolicy(ctx.policy);
  const klass = policy.classes.find(item => item.id === ctx.classId);
  const global = Engine.effectiveGlobal(policy, ctx.classId);
  const base = [];
  const hard = [];
  let id = firstId;
  const blocked = { type: "block" };
  const topLevel = ctx.blockPageUrl ? redirectTo(ctx, "blocked") : blocked;
  const add = (rules, priority, action, condition) => rules.push({ id: id++, priority, action, condition });
  if (ctx.blockPageUrl) {
    const target = ctx.blockPageUrl.replace(/\/$/, "");
    add(base, 1200, { type: "allow" }, { resourceTypes: ["main_frame", "sub_frame"], regexFilter: "^" + escapeRegex(target) + "/?(?:[?#]|$)" });
  }
  const blockRequests = (rules, priority, condition) => {
    add(rules, priority, blocked, { ...condition, excludedResourceTypes: ["main_frame", "sub_frame"] });
    add(rules, priority, { type: "redirect", redirect: { extensionPath: frameBlockPath() } }, { ...condition, resourceTypes: ["sub_frame"] });
    if (!ctx.locked) add(rules, priority, topLevel, { ...condition, resourceTypes: ["main_frame"] });
  };
  const forcedDomains = [...new Set(Engine.FORCED_CATEGORIES.flatMap(category => Engine.categoryDomains(category, policy)))];
  if (forcedDomains.length) blockRequests(base, 1150, { requestDomains: forcedDomains });
  if (policy.global.blockAdsAndTrackers) {
    const privacyCondition = {
      excludedResourceTypes: ["main_frame"],
      excludedInitiatorDomains: PRIVACY_EXEMPT_INITIATORS,
    };
    add(base, 1040, blocked, { ...privacyCondition, requestDomains: ADS_AND_TRACKERS });
    // Exact hostname filtering prevents accidental blocking of entire app domains.
    add(base, 1040, blocked, { ...privacyCondition, requestDomains: ADS_AND_TRACKER_HOSTS });
  }
  // Site safety: translation proxies open any website through a translation domain.
  if (policy.global.siteSafety.blockTranslateProxies) {
    blockRequests(base, 1150, { requestDomains: ["translate.goog", "translate.googleusercontent.com"] });
    blockRequests(base, 1150, { regexFilter: "^https?://translate\\.google\\.(?:com|[a-z]{2}|(?:com|co)\\.[a-z]{2})/(?:translate|website)[/?].*[?&]u=" });
  }
  for (const rule of global.rules.concat(klass?.rules || [])) {
    if (rule.enabled === false || rule.action !== "hard-block" || !Engine.isRuleActive(rule, ctx.now)) continue;
    const condition = hardBlockCondition(rule);
    if (condition) blockRequests(hard, 1050, condition);
  }
  return { base, hard, nextId: id };
}

function blockDetails(verdict) {
  const { reason, rule, scope } = verdict;
  return {
    reason,
    blockId: Engine.blockedWebsiteId(rule?.id, [scope, reason, rule?.value].join(":")),
    category: reason === "category-block" ? rule?.value : undefined,
    sceneName: reason === "scene-block" ? String(rule?.scene || "").slice(0, 120) : undefined,
    sceneMode: reason === "scene-block" ? rule?.sceneMode || "" : undefined,
    until: rule?.until || 0,
  };
}

function compileRedirectRules(ctx) {
  const policy = Engine.normalizePolicy(ctx.policy);
  const klass = ctx.classId ? policy.classes.find(item => item.id === ctx.classId) || null : null;
  const global = Engine.effectiveGlobal(policy, ctx.classId);
  const rules = [];
  const frameBlock = { type: "redirect", redirect: { extensionPath: frameBlockPath() } };
  const push = (priority, action, condition, resourceTypes) => {
    rules.push({ id: rules.length + 1, priority, action, condition: { ...condition, resourceTypes, isUrlFilterCaseSensitive: false } });
  };
  const add = (priority, action, condition) => {
    if (!condition) return;
    if (action.type === "allow") {
      push(priority, action, condition, ctx.blockPageUrl ? ["main_frame", "sub_frame"] : ["sub_frame"]);
      return;
    }
    if (ctx.blockPageUrl) push(priority, action, condition, ["main_frame"]);
    push(priority, frameBlock, condition, ["sub_frame"]);
  };
  const allow = { type: "allow" };
  let serverHost = "";
  try { serverHost = new URL(ctx.settings.serverUrl).hostname; } catch (error) { serverHost = ""; }
  if (serverHost) push(1000, allow, { requestDomains: [serverHost] }, ["main_frame"]);
  if (ctx.locked) {
    add(900, redirectTo(ctx, "lock"), { regexFilter: ALL_PAGES });
    return rules;
  }
  const block = redirectTo(ctx, "blocked");
  // Always allow overrides ordinary blocks, Scenes and blocked URL words, but not privacy/hard blocks.
  const alwaysAllowRules = global.rules.concat(klass?.rules || []);
  alwaysAllowRules.filter(rule => rule.enabled !== false && rule.action === "always-allow" && Engine.isRuleActive(rule, ctx.now) &&
    (rule.type === "domain" || rule.type === "url")).forEach(rule => add(950, allow, patternCondition(rule.value, rule.type)));
  ctx.tempAllows.forEach(item => add(800, allow, patternCondition(item.pattern)));
  ctx.tempBlocks.forEach(item => add(700, block, patternCondition(item.pattern)));
  // Websites allowed for a running session, then the class's active Scene.
  const session = Engine.activeSession(klass, ctx.now);
  if (session) session.allows.forEach(site => add(680, allow, patternCondition(site)));
  const scene = Engine.activeScene(klass, ctx.now);
  if (scene) {
    if (scene.type === "lesson" && scene.mode === "block") {
      scene.sites.forEach(site => add(660, block, patternCondition(site)));
    } else {
      scene.sites.forEach(site => add(660, allow, patternCondition(site)));
      if (scene.type === "lesson") add(640, block, { regexFilter: ALL_PAGES });
    }
  }
  // Scheduled rules are only compiled while they apply; scheduleExpiry wakes the worker when that changes.
  const ruleSet = (list, action, priority) => list.filter(rule => rule.enabled !== false && rule.action === action && Engine.isRuleActive(rule, ctx.now)).forEach(rule => {
    add(priority, action === "allow" ? allow : block, patternCondition(rule.value, rule.type));
  });
  if (klass) ruleSet(klass.rules, "block", 620);
  ruleSet(global.rules, "block", 610);
  // URL/word blocks take precedence over both class and Global ordinary Allow.
  const phrases = Array.from(new Set(global.blockedText.concat(klass ? klass.blockedText : []).map(Engine.normalizePhrase).filter(Boolean)));
  phrases.forEach(phrase => {
    const words = phrase.split(" ").map(escapeRegex);
    add(600, block, { regexFilter: "^(https?://.*?" + SEP + words.join(SEP + "+") + "(?:" + SEP + "|$).*)$" });
  });
  if (klass) ruleSet(klass.rules, "allow", 500);
  ruleSet(global.rules, "allow", 490);
  const blocked = Array.from(new Set(global.blockedCategories.concat(klass ? klass.blockedCategories : [])));
  const overrides = Engine.categoryOverridesOf(policy);
  blocked.filter(category => category !== "unrated" && !Engine.FORCED_CATEGORIES.includes(category)).forEach(category => {
    const domains = Engine.categoryDomains(category, policy);
    if (domains.length) add(200, block, { regexFilter: ALL_PAGES, requestDomains: domains });
    if (category === "education") add(200, block, { regexFilter: "^(https?://[^/:]*\\.(?:edu|(?:edu|ac|sch)\\.[a-z]{2})(?::\\d+)?(?:[/?#].*)?)$" });
    if (category === "government") add(200, block, { regexFilter: "^(https?://[^/:]*\\.(?:gov|mil|(?:gov|gob|gouv|govt)\\.[a-z]{2})(?::\\d+)?(?:[/?#].*)?)$" });
  });
  // A custom category can move a subdomain out of a blocked category.
  const movedOut = Object.entries(overrides).filter(([, category]) => !blocked.includes(category)).map(([domain]) => domain);
  if (movedOut.length && blocked.length) add(210, allow, { requestDomains: movedOut });
  if (blocked.includes("unrated")) {
    add(150, allow, { requestDomains: Engine.categorizedDomains(policy) });
    if (!blocked.includes("education")) add(150, allow, { regexFilter: "^https?://[^/:]*\\.(?:edu|(?:edu|ac|sch)\\.[a-z]{2})(?::\\d+)?(?:[/?#]|$)" });
    if (!blocked.includes("government")) add(150, allow, { regexFilter: "^https?://[^/:]*\\.(?:gov|mil|(?:gov|gob|gouv|govt)\\.[a-z]{2})(?::\\d+)?(?:[/?#]|$)" });
    add(100, block, { regexFilter: ALL_PAGES });
  }
  if (policy.global.allowlistOnly || (klass && klass.allowlistOnly)) {
    add(90, block, { regexFilter: ALL_PAGES });
  }
  return rules;
}

function compileSiteModeRules(ctx, firstId) {
  const { safeModes, safeSearch, httpsOnly, youtubeRestriction } = Engine.effectiveSiteControls(ctx.policy, ctx.classId);
  const rules = [];
  const forceParam = (key, value, match, resourceTypes) => {
    rules.push({
      id: firstId + rules.length,
      priority: 80,
      action: { type: "redirect", redirect: { transform: { queryTransform: { addOrReplaceParams: [{ key, value }] } } } },
      condition: { ...match, resourceTypes, requestMethods: ["get"] },
    });
  };
  // Strict SafeSearch on every search engine the workspace forces it for.
  const engines = new Set(safeSearch);
  if (safeModes.includes("google")) engines.add("google");
  engines.forEach(engine => {
    const rule = Engine.SAFE_SEARCH[engine];
    if (rule) forceParam(rule.key, rule.value, { regexFilter: rule.filter }, ["main_frame", "sub_frame", "xmlhttprequest"]);
  });
  if (httpsOnly) {
    rules.push({
      id: firstId + rules.length,
      priority: 70,
      action: { type: "upgradeScheme" },
      condition: { regexFilter: "^http://", excludedRequestDomains: ["localhost"], resourceTypes: ["main_frame", "sub_frame"] },
    });
  }
  if (safeModes.includes("munetios")) {
    // The player replaces its history entries. Never redirect those routes to add schoolMode.
    forceParam("schoolMode", "true", {
      requestDomains: ["munetios.com"], excludedRequestDomains: Engine.SUPERVIDPLAYER_DOMAINS,
    }, ["main_frame", "sub_frame"]);
    // The backend checks lowercase safevideo first, including for signed-out viewers.
    forceParam("safevideo", "strict", {
      requestDomains: Engine.SUPERVIDPLAYER_DOMAINS,
      regexFilter: "^https?://[^/]+/api/supervidplayer([/?]|$)",
    }, ["xmlhttprequest", "media", "main_frame", "sub_frame"]);
  }
  if (youtubeRestriction) {
    for (const frameCondition of [{ resourceTypes: ["main_frame"] }, { excludedResourceTypes: ["main_frame", "stylesheet", "font", "image"] }]) {
      rules.push({
        id: firstId + rules.length,
        priority: 1100,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "YouTube-Restrict", operation: "set", value: youtubeRestriction }] },
        condition: { requestDomains: Engine.YOUTUBE_RESTRICT_DOMAINS, ...frameCondition },
      });
    }
  }
  return rules;
}

function syncRedirectRules() {
  ruleSync = ruleSync.catch(() => {}).then(updateRedirectRules);
  return ruleSync;
}

async function updateRedirectRules() {
  if (!chrome.declarativeNetRequest) return;
  const context = await getContext();
  const redirects = compileRedirectRules(context);
  const { base, hard, nextId } = compilePrivacyRules(context, redirects.length + 1);
  const modeRules = compileSiteModeRules(context, nextId);
  const youtubeHeader = rules => rules.flatMap(rule => rule.action.requestHeaders || []).find(header => header.header.toLowerCase() === "youtube-restrict")?.value;
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map(rule => rule.id);
  const privacyAndModes = base.concat(modeRules);
  await scheduleExpiry(context);
  for (const addRules of [privacyAndModes.concat(hard, redirects), privacyAndModes.concat(hard), privacyAndModes]) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
      return youtubeHeader(existing) !== youtubeHeader(addRules);
    } catch (error) {
      console.warn("Munetios WebFilter: network rules not applied", error);
    }
  }
  return false;
}

// Wake up when a Scene, session or temporary rule ends so the redirect rules match the engine.
async function scheduleExpiry(ctx) {
  if (!chrome.alarms) return;
  const policy = Engine.normalizePolicy(ctx.policy);
  const klass = policy.classes.find(item => item.id === ctx.classId) || null;
  const ends = [
    Engine.activeScene(klass, ctx.now)?.endsAt,
    Engine.activeSession(klass, ctx.now)?.endsAt,
    Engine.nextScheduleChange(policy.global.rules.concat(klass?.rules || []), ctx.now) || undefined,
    ...ctx.tempBlocks.map(item => item.until),
    ...ctx.tempAllows.map(item => item.until),
  ].filter(time => Number.isFinite(time) && time > ctx.now);
  if (!ends.length) { await chrome.alarms.clear(EXPIRY_ALARM).catch(() => {}); return; }
  await chrome.alarms.create(EXPIRY_ALARM, { when: Math.min(...ends) + 500 });
}

function isBlockPage(url, ctx) {
  return Engine.isBlockPage(url, ctx.blockPageUrl);
}

function isOwnPage(url) {
  return String(url || "").startsWith(chrome.runtime.getURL(""));
}

function isWebUrl(url) {
  return /^https?:/i.test(String(url || ""));
}

function isLockPage(url, ctx) {
  return isBlockPage(url, ctx) && new URL(url).searchParams.get("mode") === "lock";
}

// Returns true when the tab was sent to a WebFilter page.
async function enforce(tabId, url, ctx, applySiteModes = true) {
  const context = ctx || (await getContext());
  if (!isWebUrl(url) || isBlockPage(url, context)) return false;
  if (context.locked) {
    const current = await getContext();
    if (!current.locked) return false;
    await showBlockPage(tabId, current, "lock", url);
    return true;
  }
  const verdict = Engine.evaluateAccess(url, context.policy, context);
  if (!verdict.blocked) {
    if (!applySiteModes) return false;
    const controls = Engine.effectiveSiteControls(context.policy, context.classId);
    const forcedUrl = Engine.forcedSafeUrl(url, controls.safeModes, controls.safeSearch);
    if (!forcedUrl) return false;
    // Declarative rules cover requests. This also covers same-document navigations and
    // pages explicitly allowed by a higher-priority rule.
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.url === url && !tab.pendingUrl) await chrome.tabs.update(tabId, { url: forcedUrl }).catch(() => {});
    return true;
  }
  await removeInjected(tabId, 0);
  await showBlockPage(tabId, context, "blocked", url);
  return true;
}

async function enforceFrame(tabId, { documentId, url }, ctx) {
  if (!documentId || !isWebUrl(url)) return;
  const context = ctx || await getContext();
  if (isBlockPage(url, context) || (!context.locked && !Engine.evaluateAccess(url, context.policy, context).blocked)) return;
  await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    func: (expectedUrl, destination) => {
      if (location.href === expectedUrl) location.replace(destination);
    },
    args: [url, chrome.runtime.getURL(frameBlockPath().slice(1))],
  }).catch(() => {});
}

async function removeInjected(tabId, frameId) {
  const key = tabId + ":" + frameId;
  const previous = injected.get(key);
  if (!previous) return;
  injected.delete(key);
  await chrome.scripting.removeCSS({ target: { tabId, frameIds: [frameId] }, css: previous, origin: "AUTHOR" }).catch(() => {});
}

// Serializes CSS work per tab so overlapping navigations never double-inject.
function queueTab(tabId, task) {
  const previous = tabQueues.get(tabId) || Promise.resolve();
  const next = previous.then(task, task);
  tabQueues.set(tabId, next.catch(() => {}));
  return next;
}

function applyToTab(tabId, frameId, url) {
  return queueTab(tabId, async () => {
    const ctx = await getContext();
    // The block page is a WebFilter restricted page: never styled.
    if (isBlockPage(url, ctx)) { await removeInjected(tabId, frameId); return { restricted: true }; }
    if (await enforce(tabId, url, ctx)) return { restricted: true };
    const page = Engine.computePageStyles(url, ctx.policy, ctx);
    // Restricted pages never get UserCSS (they are redirected above); Blocked URLs load unstyled.
    if (page.mode === "restricted") { await removeInjected(tabId, frameId); return { restricted: true, mode: page.mode }; }
    const { integrityFailed = {} } = await chrome.storage.session.get("integrityFailed").catch(() => ({}));
    const userCss = integrityFailed[tabId] === url || !page.css ? "" : await Engine.resolveCssResources(page.css, page.mode, AbortSignal.timeout(5000), page.importUrls);
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (frameId === 0 && (current?.url !== url || (current.pendingUrl && current.pendingUrl !== url))) return { restricted: false, mode: page.mode };
    await removeInjected(tabId, frameId);
    const fonts = Engine.bundledFontFamilies(userCss);
    if (userCss) {
      const css = fonts.map(family => Engine.fontFaceCss(chrome.runtime.getURL(Engine.BUNDLED_FONTS[family]), family)).join("") + userCss;
      try {
        await chrome.scripting.insertCSS({ target: { tabId, frameIds: [frameId] }, css, origin: "AUTHOR" });
        injected.set(tabId + ":" + frameId, css);
      } catch (error) {
        return { restricted: false, mode: page.mode, error: String(error && error.message || error) };
      }
    }
    const phrases = page.textFilter.phrases;
    chrome.tabs.sendMessage(tabId, { type: "mwf:text-filter", phrases }, { frameId }).catch(() => {});
    return { restricted: false, mode: page.mode, fonts, stripped: page.violations.length, phrases };
  });
}

function sameBlockLocation(a, b) {
  return Engine.isBlockPage(a, b) && new URL(a).search === new URL(b).search;
}

async function readBlock(tabId) {
  await blockCommits.get(tabId);
  const key = blockKey(tabId);
  return (await chrome.storage.session.get(key))[key];
}

// Redirects retain their browser request ID. A standalone visit has no preceding request.
chrome.webRequest.onBeforeRequest.addListener(({ tabId, requestId, url }) => {
  if (tabId < 0) return;
  const last = mainRequests.get(tabId);
  const target = last?.requestId !== requestId ? "" : sameBlockLocation(url, last.url) ? last.target : last.url;
  mainRequests.set(tabId, { requestId, url, target });
}, { urls: ["<all_urls>"], types: ["main_frame"] });

async function recordBlockCommit(details, request, startUrl) {
  const { tabId, url, documentId, transitionType, transitionQualifiers } = details;
  const key = blockKey(tabId);
  const pendingKey = pendingBlockKey(tabId);
  const mode = new URL(url).searchParams.get("mode");
  if (!["blocked", "lock", "notice"].includes(mode)) { await chrome.storage.session.remove(key); return; }
  const ctx = await getContext();
  if (!isBlockPage(url, ctx)) { await chrome.storage.session.remove(key); return; }
  const stored = await chrome.storage.session.get([key, pendingKey]);
  const pending = stored[pendingKey];
  const previous = stored[key];
  let record;
  if (pending && pending.expires >= Date.now() && sameBlockLocation(url, pending.url)) {
    record = { mode: pending.mode, target: pending.target, message: pending.message };
    await chrome.storage.session.remove(pendingKey);
  } else if (previous && sameBlockLocation(url, previous.url) && (previous.documentId === documentId || transitionType === "reload")) {
    record = previous;
  } else if (request && startUrl && !isBlockPage(startUrl, ctx) && transitionQualifiers.includes("server_redirect")) {
    // Cached internal redirects may commit without a final webRequest event.
    const target = sameBlockLocation(url, request.url) ? request.target : request.url;
    if (!isWebUrl(target) || isBlockPage(target, ctx)) { await chrome.storage.session.remove(key); return; }
    if (ctx.locked && sameBlockLocation(url, blockPage(ctx, "lock"))) record = { mode: "lock", target };
    else if (sameBlockLocation(url, blockPage(ctx, "blocked")) && Engine.evaluateAccess(target, ctx.policy, ctx).blocked) {
      record = { mode: "blocked", target };
    }
  }
  if (record) await chrome.storage.session.set({ [key]: { ...record, documentId, url } });
  else await chrome.storage.session.remove(key);
}

async function refreshAllTabs() {
  const youtubeModeChanged = await syncRedirectRules();
  const ctx = await getContext();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async tab => {
    if (tab.id && isBlockPage(tab.url, ctx) && !ctx.locked) {
      const block = await readBlock(tab.id);
      const target = block?.mode === "blocked" && sameBlockLocation(tab.url, block.url) ? block.target : "";
      if (isWebUrl(target) && !Engine.evaluateAccess(target, ctx.policy, ctx).blocked) await chrome.tabs.update(tab.id, { url: target }).catch(() => {});
      return;
    }
    if (!tab.id || !isWebUrl(tab.url) || isBlockPage(tab.url, ctx)) return;
    if (await enforce(tab.id, tab.url, ctx)) return;
    if (youtubeModeChanged && Engine.YOUTUBE_RESTRICT_DOMAINS.some(domain => Engine.hostMatches(Engine.parseUrl(tab.url)?.hostname, domain))) {
      await chrome.tabs.reload(tab.id).catch(() => {});
      return;
    }
    await Promise.all([
      applyToTab(tab.id, 0, tab.url),
      chrome.webNavigation.getAllFrames({ tabId: tab.id }).then(frames =>
        Promise.all((frames || []).filter(frame => frame.frameId !== 0 && !frame.errorOccurred)
          .map(frame => enforceFrame(tab.id, frame, ctx)))
      ).catch(() => {}),
    ]);
  }));
}

chrome.webNavigation.onBeforeNavigate.addListener(details => {
  if (details.frameId !== 0) return;
  mainRequests.delete(details.tabId);
  navigationStarts.set(details.tabId, details.url);
  enforce(details.tabId, details.url, null, false).catch(() => {});
});
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) {
    enforceFrame(details.tabId, details).catch(() => {});
    return;
  }
  const request = mainRequests.get(details.tabId);
  const startUrl = navigationStarts.get(details.tabId);
  mainRequests.delete(details.tabId);
  navigationStarts.delete(details.tabId);
  const prior = blockCommits.get(details.tabId) || Promise.resolve();
  const commit = prior.then(() => recordBlockCommit(details, request, startUrl)).catch(() => {});
  blockCommits.set(details.tabId, commit);
  commit.then(() => { if (blockCommits.get(details.tabId) === commit) blockCommits.delete(details.tabId); });
  if (isWebUrl(details.url)) applyToTab(details.tabId, 0, details.url);
});
chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
  if (details.frameId === 0) applyToTab(details.tabId, 0, details.url);
  else enforceFrame(details.tabId, details).catch(() => {});
  if (Engine.YOUTUBE_VIDEO_DOMAINS.some(domain => Engine.hostMatches(Engine.parseUrl(details.url)?.hostname, domain))) {
    chrome.tabs.sendMessage(details.tabId, { type: "mwf:youtube-navigated" }, { frameId: details.frameId, documentId: details.documentId }).catch(() => {});
  }
});
chrome.webNavigation.onReferenceFragmentUpdated.addListener(details => {
  if (details.frameId !== 0) enforceFrame(details.tabId, details).catch(() => {});
});
function rememberWebTab(tab) {
  if (tab && tab.id != null && isWebUrl(tab.url)) chrome.storage.session.set({ lastWebTabId: tab.id }).catch(() => {});
}
chrome.tabs.onActivated.addListener(({ tabId }) => { chrome.tabs.get(tabId).then(rememberWebTab, () => {}); });
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === "complete" && tab.active) rememberWebTab(tab); });

chrome.tabs.onRemoved.addListener(tabId => {
  injected.delete(tabId + ":0");
  tabQueues.delete(tabId);
  mainRequests.delete(tabId);
  navigationStarts.delete(tabId);
  (blockCommits.get(tabId) || Promise.resolve()).then(() => chrome.storage.session.remove([blockKey(tabId), pendingBlockKey(tabId)])).catch(() => {});
});

/* --------------------------------------------------------------- server */

async function api(settings, route, init) {
  const response = await fetch(settings.serverUrl + "/api/webfilter/orgs/" + encodeURIComponent(settings.orgId) + route, Object.assign({
    credentials: "omit",
    cache: "no-store",
  }, init, {
    headers: Object.assign({ "Content-Type": "application/json", "X-WebFilter-Enroll": settings.enrollToken }, (init && init.headers) || {}),
  }));
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

function connected(settings) {
  return !!(settings.serverUrl && settings.orgId && settings.enrollToken);
}

async function syncPolicy() {
  const settings = await getSettings();
  if (!connected(settings)) throw new Error("not-configured");
  const result = await api(settings, "/policy", { method: "GET" });
  if (result.policy) {
    await chrome.storage.local.set({ policy: result.policy, policyVersion: result.version, ...(typeof result.workspaceName === "string" ? { workspaceName: result.workspaceName } : {}), lastSync: Date.now(), lastError: "" });
    await refreshAllTabs();
  } else {
    await chrome.storage.local.set({ lastSync: Date.now(), lastError: "" });
  }
  return result.version;
}

async function profileEmail() {
  try {
    const info = await chrome.identity.getProfileUserInfo({ accountStatus: "ANY" });
    return info && info.email ? info.email : "";
  } catch (error) {
    return "";
  }
}

// Real device names on managed Chromebooks (asset ID, hostname, location set in the Admin console).
async function deviceAttributes() {
  const api = chrome.enterprise && chrome.enterprise.deviceAttributes;
  if (!api) return {};
  const call = name => new Promise(resolve => {
    try { api[name](value => resolve(chrome.runtime.lastError ? "" : value || "")); } catch (error) { resolve(""); }
  });
  return { hostname: await call("getDeviceHostname"), assetId: await call("getDeviceAssetId"), location: await call("getDeviceAnnotatedLocation") };
}

async function screenPrivacySnapshot(tab) {
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (active?.id !== tab.id || active.url !== tab.url || active.pendingUrl || active.status !== "complete") return null;
  const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
  if (!frames?.some(frame => frame.frameId === 0 && frame.documentId) ||
      frames.some(frame => !frame.documentId || frame.errorOccurred || (frame.documentLifecycle && frame.documentLifecycle !== "active"))) return null;
  const checks = await Promise.all(frames.map(async frame => {
    const revision = await chrome.tabs.sendMessage(tab.id, { type: "mwf:screen-privacy" }, { documentId: frame.documentId });
    return Number.isSafeInteger(revision) ? [frame.documentId, revision] : null;
  }));
  return checks.every(Boolean) ? JSON.stringify(checks.sort(([a], [b]) => a.localeCompare(b))) : null;
}

async function captureScreen(tab) {
  if (!Number.isInteger(tab?.id) || tab.windowId == null || !isWebUrl(tab.url)) return "";
  let changed = false;
  const activated = info => { if (info.windowId === tab.windowId) changed = true; };
  const navigating = info => { if (info.tabId === tab.id) changed = true; };
  chrome.tabs.onActivated.addListener(activated);
  chrome.webNavigation.onBeforeNavigate.addListener(navigating);
  try {
    const before = await screenPrivacySnapshot(tab);
    if (!before || changed) return "";
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 });
    const after = await screenPrivacySnapshot(tab);
    if (changed || before !== after) return "";
    const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
    const scale = Math.min(1, 960 / bitmap.width);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return changed ? "" : "data:image/jpeg;base64," + btoa(binary);
  } catch (error) {
    return "";
  } finally {
    chrome.tabs.onActivated.removeListener(activated);
    chrome.webNavigation.onBeforeNavigate.removeListener(navigating);
  }
}

let heartbeatInFlight;
let commandWatch;
function heartbeat() {
  if (!heartbeatInFlight) heartbeatInFlight = sendHeartbeat().finally(() => { heartbeatInFlight = null; });
  return heartbeatInFlight;
}

function watchRemoteCommands() {
  if (!commandWatch) commandWatch = waitForRemoteCommands().catch(() => {}).finally(() => { commandWatch = null; });
}

async function waitForRemoteCommands() {
  while (true) {
    const settings = await getSettings();
    if (!connected(settings)) return;
    const deviceId = settings.deviceId || (await ensureDeviceId());
    const update = await api(settings, "/devices/" + encodeURIComponent(deviceId) + "/command-ready", { signal: AbortSignal.timeout(25000) });
    if (typeof update.ready !== "boolean") return;
    if (update.ready && !(await heartbeat()).ok) return;
  }
}

async function sendHeartbeat() {
  const settings = await getSettings();
  if (!connected(settings)) return { ok: false, reason: "not-configured" };
  const deviceId = settings.deviceId || (await ensureDeviceId());
  const [tabs, active, local, ctx] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    chrome.storage.local.get(["policyVersion", "locked", "tempBlocks"]),
    getContext(),
  ]);
  const reportedTabs = await Promise.all(tabs.filter(tab => Number.isInteger(tab.id)).map(async tab => {
    const item = { id: tab.id, url: tab.url || "", title: tab.title || "", active: !!tab.active };
    if (!isBlockPage(tab.url, ctx)) return item;
    // A block page reports the website it replaced (without credentials) so a Teacher can allow it.
    const block = await readBlock(tab.id).catch(() => null);
    if (block?.mode !== "blocked" || !sameBlockLocation(tab.url, block.url) || !isWebUrl(block.target)) return item;
    try {
      const blockedUrl = new URL(block.target);
      blockedUrl.username = "";
      blockedUrl.password = "";
      item.blockedUrl = blockedUrl.href;
    } catch (error) { /* report the tab without it */ }
    return item;
  }));
  const activeTab = active[0] || tabs.find(tab => tab.active && isWebUrl(tab.url)) || null;
  const platform = await chrome.runtime.getPlatformInfo().catch(() => ({ os: "" }));
  const [attributes, screen] = await Promise.all([deviceAttributes(), captureScreen(activeTab)]);
  try {
    const result = await api(settings, "/devices/heartbeat", {
      method: "POST",
      body: JSON.stringify({
        deviceId,
        deviceName: settings.deviceName || attributes.assetId || attributes.hostname || "",
        reportedName: (settings.managed.deviceName ? settings.deviceName : "") || attributes.assetId || attributes.hostname || "",
        hostname: attributes.hostname || "",
        assetId: attributes.assetId || "",
        location: attributes.location || "",
        screen,
        screenPrivacy: SCREEN_PRIVACY_VERSION,
        user: settings.studentName || (await profileEmail()),
        classId: settings.classId,
        managedClassId: settings.managed.classId ? settings.classId : "",
        version: chrome.runtime.getManifest().version,
        platform: platform.os || "",
        activeUrl: activeTab ? activeTab.url || "" : "",
        activeTitle: activeTab ? activeTab.title || "" : "",
        locked: !!local.locked,
        policyVersion: local.policyVersion || 0,
        tempBlocks: (local.tempBlocks || []).filter(block => !block.until || block.until > Date.now()),
        tabs: reportedTabs,
      }),
    });
    await chrome.storage.local.set({
      lastHeartbeat: Date.now(), lastError: "",
      ...(typeof result.workspaceName === "string" ? { workspaceName: result.workspaceName } : {}),
    });
    if (typeof result.workspaceName === "string" && result.workspaceName !== settings.workspaceName) await syncRedirectRules();
    if (result.assignment) {
      const { assignedClassId = "", assignedName = "" } = await chrome.storage.local.get(["assignedClassId", "assignedName"]);
      if (result.assignment.classId !== assignedClassId || result.assignment.name !== assignedName) {
        await chrome.storage.local.set({ assignedClassId: result.assignment.classId || "", assignedName: result.assignment.name || "" });
        await refreshAllTabs();
      }
    }
    if (result.policyVersion > (local.policyVersion || 0)) await syncPolicy().catch(() => {});
    if (Array.isArray(result.commands) && result.commands.length) {
      const results = [];
      for (const command of result.commands) results.push(await runCommand(command));
      await api(settings, "/devices/" + encodeURIComponent(deviceId) + "/ack", { method: "POST", body: JSON.stringify({ results }) }).catch(() => {});
    }
    return { ok: true };
  } catch (error) {
    await chrome.storage.local.set({ lastError: String(error && error.message || error) });
    return { ok: false, reason: String(error && error.message || error) };
  }
}

/* ------------------------------------------------------- remote actions */

async function lockDevice(message) {
  await chrome.storage.local.set({ locked: { message: message || "", at: Date.now() } });
  await syncRedirectRules();
  const ctx = await getContext();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id) continue;
    if (isWebUrl(tab.url) || tab.active) {
      const block = await readBlock(tab.id);
      const url = isBlockPage(tab.url, ctx) ? block?.target : tab.url;
      await showBlockPage(tab.id, ctx, "lock", url);
    }
  }
}

async function unlockDevice() {
  const { lockedTabs = {} } = await chrome.storage.local.get("lockedTabs");
  await chrome.storage.local.remove("locked");
  await syncRedirectRules();
  const ctx = await getContext();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id) continue;
    const page = tab.pendingUrl || tab.url;
    if (!isLockPage(page, ctx)) continue;
    const block = await readBlock(tab.id);
    const original = (block?.mode === "lock" && sameBlockLocation(page, block.url) ? block.target : "") || lockedTabs[tab.id];
    try {
      await chrome.tabs.update(tab.id, { url: isWebUrl(original) ? original : "chrome://newtab/" });
    } catch (error) {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current && isLockPage(current.pendingUrl || current.url, ctx)) throw error;
    }
  }
  await chrome.storage.local.remove("lockedTabs");
}

async function pushNotice(message) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab && tab.id && isWebUrl(tab.url)) {
    try {
      const shown = await chrome.tabs.sendMessage(tab.id, { type: "mwf:notice", message });
      if (shown && shown.ok) return;
    } catch (error) {
      // No content script on this page; fall back to a notice tab.
    }
  }
  const ctx = await getContext();
  if (!ctx.blockPageUrl) return;
  const notice = await chrome.tabs.create({ active: true });
  await showBlockPage(notice.id, ctx, "notice", "", message);
}

async function runCommand(command) {
  try {
    const payload = command.payload || {};
    if (command.type === "lock") await lockDevice(payload.message);
    else if (command.type === "unlock") await unlockDevice();
    else if (command.type === "notice") await pushNotice(payload.message);
    else if (command.type === "sync") await syncPolicy();
    else if (command.type === "open_tab") await chrome.tabs.create({ url: payload.url, active: true });
    else if (command.type === "close_tab") await chrome.tabs.remove(Number(payload.tabId));
    else if (command.type === "temp_block") {
      const { tempBlocks = [] } = await chrome.storage.local.get("tempBlocks");
      const now = Date.now();
      const next = tempBlocks.filter(block => !block.until || block.until > now);
      next.push({ id: command.id, pattern: String(payload.pattern), until: now + Number(payload.minutes) * 60000 });
      await chrome.storage.local.set({ tempBlocks: next });
      await refreshAllTabs();
    } else if (command.type === "clear_temp_blocks") {
      await chrome.storage.local.set({ tempBlocks: [] });
      await refreshAllTabs();
    } else {
      return { id: command.id, ok: false, error: "unknownCommand" };
    }
    return { id: command.id, ok: true };
  } catch (error) {
    return { id: command.id, ok: false, error: String(error && error.message || error) };
  }
}

/* ------------------------------------------------------------ block page */
async function handleBlockPage(type, message, sender) {
  const { tab, url, documentId, frameId } = sender;
  const ctx = await getContext();
  if (frameId !== 0 || !documentId || !isBlockPage(url, ctx)) return null;
  const block = await readBlock(tab.id);
  if (!block || block.documentId !== documentId || !sameBlockLocation(url, block.url)) return null;
  const settings = ctx.settings;
  const { target, mode } = block;
  if (type === "mwf:blocked-hello") {
    const workspaceName = settings.workspaceName;
    if (mode === "notice") return { verified: true, mode, workspaceName, message: block.message };
    if (mode === "lock" && ctx.locked) return { verified: true, mode, workspaceName, message: ctx.locked.message };
    if (mode !== "blocked" || ctx.locked || !isWebUrl(target)) return null;
    const verdict = Engine.evaluateAccess(target, ctx.policy, ctx);
    if (!verdict.blocked) return null;
    const blockedUrl = new URL(target);
    blockedUrl.username = "";
    blockedUrl.password = "";
    const available = connected(settings);
    const bypass = available && verdict.bypassable !== false ? await api(settings, "/bypass", { method: "GET", signal: AbortSignal.timeout(700) }).catch(() => null) : null;
    const blockPageSettings = Engine.normalizePolicy(ctx.policy).global.blockPage;
    return {
      verified: true, mode, available, workspaceName, blockedUrl: blockedUrl.href, ...blockDetails(verdict),
      bypassEnabled: bypass?.enabled === true && blockPageSettings.showBypass,
      custom: { title: blockPageSettings.title, message: blockPageSettings.message },
    };
  }
  if (mode !== "blocked" || ctx.locked || !connected(settings) || !isWebUrl(target)) return { ok: false, error: "unavailable" };
  if (type !== "mwf:blocked-status" && !Engine.evaluateAccess(target, ctx.policy, ctx).blocked) return { ok: false, error: "unavailable" };
  const deviceId = settings.deviceId || (await ensureDeviceId());
  const pageSettings = Engine.normalizePolicy(ctx.policy).global.blockPage;
  if (type === "mwf:blocked-bypass") {
    if (!pageSettings.showBypass || Engine.evaluateAccess(target, ctx.policy, ctx).bypassable === false) return { ok: false, error: "unavailable" };
    try {
      const result = await api(settings, "/bypass/verify", { method: "POST", body: JSON.stringify({ password: String(message.password || ""), url: target, deviceId }) });
      const host = new URL(target).hostname.replace(/^www\./, "");
      const { tempAllows = [] } = await chrome.storage.local.get("tempAllows");
      const now = Date.now();
      const next = tempAllows.filter(item => !item.until || item.until > now);
      next.push({ pattern: host, until: now + Number(result.minutes || 30) * 60000 });
      await chrome.storage.local.set({ tempAllows: next });
      await syncRedirectRules();
      await chrome.tabs.update(tab.id, { url: target }).catch(() => {});
      return { ok: true, minutes: result.minutes };
    } catch (error) {
      return { ok: false, error: /403/.test(String(error.message)) ? "wrong" : "unavailable" };
    }
  }
  if (type === "mwf:blocked-request") {
    try {
      const user = settings.studentName || (await profileEmail());
      const result = await api(settings, "/requests", { method: "POST", body: JSON.stringify({ deviceId, url: target, reason: String(message.reason || ""), user }) });
      return { ok: true, id: result.request.id };
    } catch (error) {
      return { ok: false, error: "unavailable" };
    }
  }
  if (type === "mwf:blocked-status") {
    try {
      const result = await api(settings, "/requests/" + encodeURIComponent(String(message.id || "")), { method: "GET", headers: { "X-WebFilter-Device": deviceId } });
      if (result.request.status === "approved") {
        await syncPolicy().catch(() => {});
        const fresh = await getContext();
        if (!Engine.evaluateAccess(target, fresh.policy, fresh).blocked) await chrome.tabs.update(tab.id, { url: target }).catch(() => {});
      }
      return { ok: true, status: result.request.status };
    } catch (error) {
      return { ok: false, error: "unavailable" };
    }
  }
  return null;
}

/* -------------------------------------------------------------- messages */

async function popupState() {
  const ctx = await getContext();
  const local = await chrome.storage.local.get(["lastSync", "lastHeartbeat", "lastError", "policyVersion"]);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const configuredName = ctx.settings.deviceName !== ctx.settings.deviceId ? ctx.settings.deviceName : "";
  const attributes = configuredName ? {} : await deviceAttributes();
  const deviceName = configuredName || attributes.assetId || attributes.hostname || "";
  let page = null;
  if (tab && isWebUrl(tab.url)) {
    const styles = Engine.computePageStyles(tab.url, ctx.policy, ctx);
    const controls = Engine.effectiveSiteControls(ctx.policy, ctx.classId);
    const videoUnavailable = controls.blockedYouTubeVideos.includes(Engine.youtubeVideoId(tab.url));
    page = { url: tab.url, blocked: styles.access.blocked, reason: styles.access.reason, mode: styles.mode, videoUnavailable };
  }
  const policy = Engine.normalizePolicy(ctx.policy);
  return {
    settings: Object.assign({}, ctx.settings, { enrollToken: undefined, deviceName }),
    connected: connected(ctx.settings),
    classes: policy.classes.map(item => ({ id: item.id, name: item.name })),
    locked: !!ctx.locked,
    lastSync: local.lastSync || 0,
    lastHeartbeat: local.lastHeartbeat || 0,
    lastError: local.lastError || "",
    policyVersion: local.policyVersion || policy.version || 0,
    version: chrome.runtime.getManifest().version,
    page,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message && message.type;
  if (sender.id === chrome.runtime.id && sender.tab && Engine.YOUTUBE_VIDEO_DOMAINS.some(domain => Engine.hostMatches(Engine.parseUrl(sender.url)?.hostname, domain))) {
    if (type === "mwf:youtube-policy") {
      getContext().then(ctx => sendResponse(Engine.effectiveSiteControls(ctx.policy, ctx.classId).blockedYouTubeVideos), () => sendResponse(null));
      return true;
    }
    if (type === "mwf:youtube-unavailable" && sender.documentId) {
      const videoId = Engine.youtubeVideoId(message.url);
      getContext().then(async ctx => {
        if (!videoId || !Engine.effectiveSiteControls(ctx.policy, ctx.classId).blockedYouTubeVideos.includes(videoId)) return false;
        const [execution] = await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
          world: "MAIN",
          args: [message.url, videoId],
          func: (url, id) => {
            if (location.href !== url) return false;
            const player = document.querySelector("ytd-reel-video-renderer[is-active] .html5-video-player")
              || document.querySelector("#movie_player, .html5-video-player");
            if (typeof player?.loadVideoById !== "function") return false;
            const currentId = player.getVideoData?.()?.video_id;
            if (currentId && currentId !== id) return false;
            // An impossible video ID makes YouTube's player render its own unavailable state.
            player.loadVideoById("___________");
            return true;
          },
        });
        return execution?.result === true;
      }).then(sendResponse, () => sendResponse(false));
      return true;
    }
  }
  // JavaScript URLs are blocked unless the page (or the tab's top page) is on the allowed list.
  if (type === "mwf:script-urls" && sender.id === chrome.runtime.id) {
    getContext().then(ctx => sendResponse({ allowed: Engine.javascriptUrlAllowed(ctx.policy, [sender.url, sender.tab?.url, sender.origin]) }), () => sendResponse({ allowed: false }));
    return true;
  }
  if (type === "mwf:script-url-blocked" && sender.id === chrome.runtime.id && sender.tab && sender.tab.id != null) {
    const message = chrome.i18n.getMessage("ext_javascript_url_blocked") || "Your school's WebFilter blocked a JavaScript link on this page.";
    chrome.tabs.sendMessage(sender.tab.id, { type: "mwf:notice", message }, { frameId: 0 }).catch(() => {});
    return false;
  }
  if (type === "mwf:page" && sender.tab && sender.tab.id != null) {
    applyToTab(sender.tab.id, sender.frameId || 0, sender.url || message.url).then(sendResponse, () => sendResponse({ restricted: true }));
    return true;
  }
  if (type === "mwf:integrity" && sender.tab && sender.tab.id != null) {
    // A notice was hidden on this page: turn its UserCSS off until the next navigation.
    chrome.storage.session.get("integrityFailed").then(({ integrityFailed = {} }) => {
      integrityFailed[sender.tab.id] = sender.tab.url;
      return chrome.storage.session.set({ integrityFailed });
    }).then(() => applyToTab(sender.tab.id, 0, sender.tab.url)).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  // The block page talks to the extension through its content script.
  if (type && type.startsWith("mwf:blocked-") && sender.tab && sender.tab.id != null) {
    handleBlockPage(type, message, sender).then(sendResponse, () => sendResponse(null));
    return true;
  }
  // Extension pages only (popup, UserCSS editor): content scripts on web pages can't change settings.
  if (sender.id !== chrome.runtime.id || (sender.tab && !isOwnPage(sender.url)) || (!sender.tab && sender.url && !isOwnPage(sender.url))) return false;
  if (type === "mwf:editor-state") {
    (async () => {
      const ctx = await getContext();
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      // In the side panel the active tab is the page; when the editor is open in its own tab,
      // use the website tab the student was last on.
      let web = tab && isWebUrl(tab.url) ? tab : null;
      if (!web) {
        const { lastWebTabId } = await chrome.storage.session.get("lastWebTabId").catch(() => ({}));
        if (lastWebTabId != null) web = await chrome.tabs.get(lastWebTabId).catch(() => null);
        if (web && !isWebUrl(web.url)) web = null;
      }
      sendResponse({
        policy: ctx.policy,
        classId: ctx.classId,
        blockPageUrl: ctx.blockPageUrl,
        injectUserCss: ctx.injectUserCss,
        userStyles: ctx.userStyles,
        tab: web ? { id: web.id, url: web.url, title: web.title || "" } : null,
      });
    })();
    return true;
  }
  if (type === "mwf:pick-start" || type === "mwf:pick-stop") {
    chrome.tabs.sendMessage(Number(message.tabId), { type }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (type === "mwf:popup-state") {
    popupState().then(sendResponse);
    return true;
  }
  if (type === "mwf:sync") {
    (async () => {
      let ok = true;
      try { await syncPolicy(); } catch (error) { ok = false; await chrome.storage.local.set({ lastError: String(error && error.message || error) }); }
      const beat = await heartbeat();
      sendResponse(Object.assign(await popupState(), { ok: ok && beat.ok }));
    })();
    return true;
  }
  return false;
});

/* ------------------------------------------------------------- lifecycle */

async function start() {
  await ensureDeviceId();
  await getPolicy();
  await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 0.5 });
  await refreshAllTabs();
  await syncPolicy().catch(() => {});
  await heartbeat();
  watchRemoteCommands();
}

chrome.runtime.onInstalled.addListener(() => { start(); });
chrome.runtime.onStartup.addListener(() => { start(); });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === HEARTBEAT_ALARM) heartbeat().finally(watchRemoteCommands);
  if (alarm.name === EXPIRY_ALARM) refreshAllTabs().catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "managed") refreshAllTabs().then(heartbeat).finally(watchRemoteCommands);
  // The UserCSS editor saves as the student types: apply the change to open pages right away.
  if (area === "local" && (changes.userStyles || changes.injectUserCss)) refreshAllTabs();
});
