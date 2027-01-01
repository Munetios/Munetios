/*!
 * New SuperVidPlayer settings: Theme, SafeVideo, Country, how captions look, and what the Settings page has
 * (Language belongs to Expressive UI). svp-appearance.js uses the colors, motion and sidebar ones.
 * index.html loads this right after Munetios UI v4, before anything is drawn, so the saved theme never flashes.
 *
 * Signed in, choices are saved to the account; signed out, in this browser. They're the same ones the current
 * SuperVidPlayer uses, so a choice in either one counts in both. If the account can't be reached, everything but SafeVideo
 * stays in this browser and is sent later, and SafeVideo goes back to what it was.
 *
 * SVPSettings.apply(params) adds SafeVideo and Country to a request for videos, and comments(params) adds Safe Comments
 * to one for comments. SVPSettings.change("privacy", { … }) changes part of a group. calm() is true for less motion.
 * Events on document: "svp-settings-change" for any change, "svp-preferences-change" when videos should load again.
 */
(() => {
  "use strict";
  const API = "/api/supervidplayer";
  const LOCAL_KEY = "svp-menu-preferences"; // with ":" and the account id: choices still to send to that account
  const THEME_KEY = "svp-theme"; // the theme shown last
  const LAST_KEY = "svp-last-signed-in"; // "1" while the last answer was that someone is signed in
  const ID_KEY = "svp-last-account"; // and who that was
  const CHANNEL_KEY = "svp-last-channel"; // and their channel (svp-session.js)
  const INVALID_KEY = "svp-session-invalid"; // "1" while the session ended without anyone signing out here
  const VALUES_KEY = "svp-last-settings"; // the account's settings the last time it answered
  const EARLY_KEY = "svp-early-settings"; // chosen while the account couldn't be reached and wasn't known
  const LEVELS = ["off", "moderate", "strict"];
  // How captions look. Weight 380 is the default, and automatic captions are always aligned to the left.
  const CAPTIONS = Object.freeze({
      font: "munetios", customFont: "", size: 100, weight: 380, letterSpacing: 0, lineHeight: 135,
      color: "#FFFFFF", opacity: 100, outline: false, outlineWidth: 2, outlineColor: "#000000", shadow: true, shadowIntensity: 60,
      appearance: "liquid", background: "#08060F", backgroundOpacity: 50, padding: 8, radius: 18,
      borderColor: "#FFFFFF", borderOpacity: 0, borderWidth: 0, backgroundWidth: "line",
      glassOpacity: 30, glassTint: "#1A1030", glassSaturation: 180, glassBrightness: 100, glassBlur: 2,
      offsetX: 0, offsetY: 0, safeMargin: 5, maxWidth: 80, placement: "bottom", override: false, preset: "default",
  });
  const CAPTION_RANGES = {
    size: [50, 300], weight: [100, 1000], letterSpacing: [-5, 20], lineHeight: [100, 250], opacity: [0, 100], outlineWidth: [0, 8],
    shadowIntensity: [0, 100], backgroundOpacity: [0, 100], padding: [0, 40], radius: [0, 40], borderOpacity: [0, 100], borderWidth: [0, 8],
    glassOpacity: [1, 50], glassSaturation: [100, 200], glassBrightness: [50, 150], glassBlur: [0, 2],
    offsetX: [-40, 40], offsetY: [-40, 40], safeMargin: [0, 20], maxWidth: [30, 100],
  };
  const CAPTION_CHOICES = {
    font: ["munetios", "system", "sans", "serif", "mono", "rounded", "casual", "accessible", "custom"],
    appearance: ["none", "transparent", "solid", "liquid", "frosted"], backgroundWidth: ["line", "container"],
    placement: ["bottom", "middle", "top"],
    preset: ["default", "classic", "contrast", "transparent", "liquid", "frosted", "large", "minimal", "custom"],
  };
  // Settings that are saved together. Each has the current SuperVidPlayer's names and defaults.
  const GROUPS = {
    appearance: { accent: "", background: "#110736", textColor: "#F6F3FF", sidebarPosition: "start", reduceTransparency: false, reduceMotion: false, sidebarOrder: [], hiddenSidebar: [] },
    notifications: { mentions: true, uploads: true, comments: true, replies: true, posts: true },
    privacy: { allowMentions: true, privateFollowers: false, hideTrending: false },
    wellbeing: { // only for this device: times are "HH:MM", and the others are minutes, or 0 for off
      sleepTimer: 0, sleepEndOfVideo: false, breakReminder: 0, dailyLimit: 0, trackWatchTime: true, bedtime: false, bedtimeStart: "22:00", bedtimeEnd: "06:00",
      quietHours: false, quietStart: "22:00", quietEnd: "07:00", grayscale: false, reduceStimulation: false,
    },
    advanced: { debugVideo: false, syncDuration: false },
  };
  const GROUP_CHOICES = {
    sleepTimer: [0, 15, 30, 45, 60, 90], breakReminder: [0, 15, 30, 45, 60, 90], dailyLimit: [0, 15, 30, 45, 60, 90, 120, 180, 240, 300],
    sidebarPosition: ["start", "end"],
  };
  const DEFAULTS = {
    theme: "system", safeVideo: "moderate", country: "auto", captions: CAPTIONS, captionPresets: Object.freeze([]), videoPreviews: true, reactionPercent: false,
    ...Object.fromEntries(Object.entries(GROUPS).map(([name, values]) => [name, Object.freeze(values)])),
  };
  const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  function captionFits(name, value) {
    if (!Object.hasOwn(CAPTIONS, name) || typeof value !== typeof CAPTIONS[name]) return false;
    if (CAPTION_RANGES[name]) return value >= CAPTION_RANGES[name][0] && value <= CAPTION_RANGES[name][1];
    if (CAPTION_CHOICES[name]) return CAPTION_CHOICES[name].includes(value);
    if (name === "customFont") return /^[\p{L}\p{N} ._-]{0,80}$/u.test(value);
    return typeof value === "boolean" || /^#[0-9a-f]{6}$/i.test(value);
  }
  /** A whole caption style: what fits from this one, and the defaults for the rest. */
  const captionStyle = (style) => ({ ...CAPTIONS, ...Object.fromEntries(Object.entries(isObject(style) ? style : {}).filter(([name, value]) => captionFits(name, value))) });
  function groupFits(group, name, value) {
    const usual = GROUPS[group][name];
    if (usual === undefined) return true; // from a newer version: it's kept
    if (GROUP_CHOICES[name]) return GROUP_CHOICES[name].includes(value);
    if (Array.isArray(usual)) return Array.isArray(value) && value.every((item) => typeof item === "string");
    if (/(Start|End)$/.test(name) && typeof usual === "string") return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (typeof usual === "string") return name === "accent" && value === "" || /^#[0-9a-f]{6}$/i.test(value);
    return typeof value === typeof usual;
  }
  /** A whole group: what fits, and the defaults for the rest. */
  const wholeGroup = (group, values) => ({ ...GROUPS[group], ...Object.fromEntries(Object.entries(values).filter(([name, value]) => groupFits(group, name, value))) });
  const VALID = {
    videoPreviews: (value) => typeof value === "boolean",
    reactionPercent: (value) => typeof value === "boolean",
    ...Object.fromEntries(Object.keys(GROUPS).map((name) => [name, isObject])),
    theme: (value) => ["system", "light", "dark", "custom"].includes(value),
    safeVideo: (value) => LEVELS.includes(value),
    country: (value) => value === "auto" || /^[A-Z]{2}$/.test(value),
    captions: isObject,
    captionPresets: (value) => Array.isArray(value) && value.every((preset) => isObject(preset) && typeof preset.id === "string" && typeof preset.name === "string" && isObject(preset.style)),
  };
  const KEPT_LOCALLY = ["theme", "country", "captions", "captionPresets", "videoPreviews", "reactionPercent", "appearance", "wellbeing", "advanced"];
  const root = document.documentElement;
  const systemLight = matchMedia("(prefers-color-scheme: light)");

  /* ------------------------------------------------------------- this browser */
  function read(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  // Other settings under the same key belong to the current SuperVidPlayer, so they're left as they are
  function write(key, changes) {
    const value = { ...read(key), ...changes };
    for (const name in value) if (value[name] === undefined) delete value[name];
    if (Object.keys(value).length) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  }
  function tryWrite(key, changes) {
    try { write(key, changes); } catch { /* storage is blocked or full */ }
  }
  const pick = (values, names = Object.keys(DEFAULTS)) =>
    Object.fromEntries(names.filter((name) => VALID[name](values?.[name])).map((name) => [name, GROUPS[name] ? wholeGroup(name, values[name]) : values[name]]));

  /* ------------------------------------------------------------- theme */
  let shown = null; // "light" or "dark"
  function customTheme() {
    const color = current.appearance.background;
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    return red * 0.2126 + green * 0.7152 + blue * 0.0722 > 128 ? "light" : "dark";
  }
  function showTheme(theme, custom) {
    shown = theme === "light" || theme === "dark" ? theme : theme === "custom" ? custom : systemLight.matches ? "light" : "dark";
    if (root.getAttribute("data-mu-theme") !== shown) root.setAttribute("data-mu-theme", shown);
  }
  // Munetios UI v4 sets the attribute from its own preference when the system changes
  new MutationObserver(() => {
    if (shown && root.getAttribute("data-mu-theme") !== shown) root.setAttribute("data-mu-theme", shown);
  }).observe(root, { attributes: true, attributeFilter: ["data-mu-theme"] });

  /* ------------------------------------------------------------- values */
  let account; // undefined: not known yet, null: signed out
  let reachable = false; // the account answered the last time
  let wasSignedIn = false; // what's known until it answers
  try { wasSignedIn = localStorage.getItem(LAST_KEY) === "1"; } catch { /* storage is blocked */ }
  function rememberSignedIn(value) {
    wasSignedIn = value;
    try { if (value) localStorage.setItem(LAST_KEY, "1"); else for (const key of [LAST_KEY, ID_KEY, CHANNEL_KEY, VALUES_KEY]) localStorage.removeItem(key); } catch { /* storage is blocked */ }
  }
  function switched() {
    try { for (const key of [ID_KEY, CHANNEL_KEY, VALUES_KEY]) localStorage.removeItem(key); } catch { /* storage is blocked */ }
    setInvalid(false);
  }
  // The session ended by itself, like from another device. Everything stays as signed in, and the server refuses what needs the account
  let invalid = false;
  try { invalid = localStorage.getItem(INVALID_KEY) === "1"; } catch { /* storage is blocked */ }
  function setInvalid(value) {
    invalid = value;
    try { if (value) localStorage.setItem(INVALID_KEY, "1"); else localStorage.removeItem(INVALID_KEY); } catch { /* storage is blocked */ }
  }
  /** Did the session end by itself, or did someone sign out? */
  async function sessionEnded() {
    if (!remembered() && !invalid) return false;
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) return invalid;
      const data = await response.json();
      return Boolean(data.sessionRevoked && !data.account);
    } catch { return invalid; }
  }
  /** Someone is signed in, or was when the account last answered. */
  const remembered = () => (account === undefined ? wasSignedIn : Boolean(account));
  // What the account had the last time, so it's right before it answers, and when it can't
  const lastValues = () => (account === undefined && wasSignedIn ? pick(read(VALUES_KEY)) : {});
  let accountValues = {};
  let waiting = {}; // kept in this browser until the account can be reached
  let early = pick(read(EARLY_KEY), KEPT_LOCALLY); // chosen before the account was known
  let unsaved = {}; // chosen, and being saved now
  let minimum = "off"; // the lowest SafeVideo level a managed account or browser allows
  let managed = { comments: false, chat: false, safeComments: false }; // what WebFilter, a school or work turned off or requires
  let current;

  const pendingKey = () => `${LOCAL_KEY}:${account}`;

  function update() {
    root.toggleAttribute("data-svp-signed-in", remembered() || invalid); // what only accounts have shows with this
    const previous = current;
    const values = { ...DEFAULTS, ...(account ? { ...accountValues, ...waiting } : { ...pick(read(LOCAL_KEY)), ...lastValues(), ...early }), ...unsaved };
    values.safeVideo = LEVELS[Math.max(LEVELS.indexOf(values.safeVideo), LEVELS.indexOf(minimum))];
    current = Object.freeze(values);
    // Embeds on other websites can't see these settings, so the SafeVideo level is also in a cookie they can read (svp-embed.js)
    if (window.top === window && account !== undefined) try { document.cookie = `svp-safevideo=${current.safeVideo}; Path=/; Max-Age=31536000; SameSite=None; Secure`; } catch { /* cookies are blocked */ }
    const last = read(THEME_KEY);
    if (account === undefined && !unsaved.theme && VALID.theme(last.preference)) {
      showTheme(last.preference, last.custom || "dark"); // the theme used last time stays until the account's is known
    } else {
      showTheme(current.theme, customTheme());
      if (account !== undefined || unsaved.theme) {
        tryWrite(THEME_KEY, { preference: current.theme, custom: current.theme === "custom" ? shown : undefined });
      }
    }
    if (!previous) return;
    const changed = Object.keys(DEFAULTS).filter((name) => previous[name] !== current[name]);
    document.dispatchEvent(new Event("svp-settings-change"));
    if (changed.includes("safeVideo") || changed.includes("country")) document.dispatchEvent(new Event("svp-preferences-change"));
  }

  /* ------------------------------------------------------------- account */
  async function request(path, body) {
    const response = await fetch(API + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      ...(body && { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw Object.assign(new Error(`${path} returned ${response.status}`), { status: response.status });
    return response.json();
  }

  async function send(changes) {
    const { settings } = await request("/settings", { accountId: account, settings: changes });
    accountValues = { ...accountValues, ...changes, ...pick(settings) };
    const sent = Object.keys(changes).filter((name) => waiting[name] === changes[name]);
    remember();
    if (!sent.length) return;
    for (const name of sent) delete waiting[name];
    tryWrite(pendingKey(), Object.fromEntries(sent.map((name) => [name, undefined])));
  }

  const forget = (key) => { try { localStorage.removeItem(key); } catch { /* storage is blocked */ } };
  const remember = () => { try { localStorage.setItem(VALUES_KEY, JSON.stringify({ ...accountValues, ...waiting })); } catch { /* storage is blocked or full */ } };
  const pretending = () => (window.simulateErrors ?? window.testError)?.mode === "signedOut"; // testError("signedOut"): requests are refused, and nobody signed out
  /** Comments and live chat that WebFilter, a school or work turned off don't show (svp-menus.css). The server refuses them, too. */
  function manage(policy) {
    const next = { comments: policy.blockComments === true, chat: policy.blockLiveChat === true, safeComments: policy.forceSafeComments === true };
    const changed = Object.keys(next).some((name) => next[name] !== managed[name]);
    managed = next;
    root.toggleAttribute("data-svp-block-comments", next.comments);
    root.toggleAttribute("data-svp-block-live-chat", next.chat);
    if (changed) document.dispatchEvent(new Event("svp-managed-change"));
  }
  async function load() {
    const [saved, policy] = await Promise.allSettled([request("/settings"), request("/webfilter-policy")]);
    if (policy.status === "fulfilled") {
      if (LEVELS.includes(policy.value.forceSafeVideo)) minimum = policy.value.forceSafeVideo;
      manage(policy.value);
    }
    const out = saved.reason?.status === 401;
    if (out && !pretending()) setInvalid(await sessionEnded());
    const refused = out && !pretending() && !invalid; // someone signed out
    reachable = saved.status === "fulfilled" || refused;
    if (saved.status === "fulfilled" && saved.value.accountId) {
      account = saved.value.accountId;
      rememberSignedIn(true);
      try { localStorage.setItem(ID_KEY, account); } catch { /* storage is blocked */ }
      setInvalid(false);
      accountValues = pick(saved.value.settings);
      // Watch history is on until someone turns it off. The server keeps it off until it's told.
      if (saved.value.settings?.historyChoiceMade === false) await request("/history", { accountId: account, paused: false, saveHistory: true }).catch((error) => console.error("SuperVidPlayer could not turn on the watch history", error));
      waiting = { ...pick(read(pendingKey()), KEPT_LOCALLY), ...early };
      if (Object.keys(early).length) tryWrite(pendingKey(), early);
      early = {};
      forget(EARLY_KEY);
      if (Object.keys(waiting).length) await send({ ...waiting }).catch(() => {}); // tried again next time
    } else if (refused) {
      account = null;
      rememberSignedIn(false);
      accountValues = {};
      waiting = {};
      early = {};
      forget(EARLY_KEY);
    } else if (out && account === undefined) { // the session ended: still them, with what's known
      try { account = localStorage.getItem(ID_KEY) || null; } catch { account = null; }
      accountValues = account ? pick(read(VALUES_KEY)) : {};
      waiting = account ? pick(read(pendingKey()), KEPT_LOCALLY) : {};
    } // otherwise the account can't be reached, and what's known stays
    if (account) remember();
    update();
  }

  // One at a time, so an answer never brings back a value from before a newer choice
  let queue = Promise.resolve();
  function inTurn(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  async function store(name, value) {
    if (account === undefined) await load();
    const change = { [name]: value };
    const local = KEPT_LOCALLY.includes(name);
    if (account === null) return write(LOCAL_KEY, change);
    if (account === undefined) {
      if (!local) throw new Error("The account can't be reached");
      write(LOCAL_KEY, change);
      early = { ...early, ...change };
      tryWrite(EARLY_KEY, change);
      return;
    }
    if (local) tryWrite(LOCAL_KEY, change); // the current SuperVidPlayer starts with these before the account loads
    try {
      await send(change);
      if (waiting[name] === undefined) return;
      delete waiting[name]; // an older choice that was still waiting
      tryWrite(pendingKey(), { [name]: undefined });
    } catch (error) {
      if (!local) throw error;
      write(pendingKey(), change);
      waiting = { ...waiting, ...change };
    }
  }

  const choices = {}; // how many times each one was chosen
  /** Uses a choice right away, then saves it. Rejects, and goes back, if it can't be saved. */
  function save(name, value) {
    if (!VALID[name]?.(value)) return Promise.reject(new TypeError(`${name} can't be ${value}`));
    if (current[name] === value) return Promise.resolve();
    const choice = (choices[name] = (choices[name] || 0) + 1);
    unsaved = { ...unsaved, [name]: value };
    update();
    return inTurn(() => store(name, value)).finally(() => {
      if (choice !== choices[name]) return; // a newer choice is waiting its turn
      unsaved = { ...unsaved };
      delete unsaved[name];
      update();
    });
  }

  function apply(params) {
    params.set("safevideo", current.safeVideo);
    if (current.country !== "auto") params.set("country", current.country); // Automatic: the server finds it
    return params;
  }

  /** Changes some of a group. */
  const change = (group, values) => save(group, wholeGroup(group, { ...current[group], ...values }));

  // Signed out, Safe Comments is kept in this browser and asked for with every request
  const SAFE_COMMENTS = "svp-guest-safe-comments";
  const guestSafeComments = () => { try { return localStorage.getItem(SAFE_COMMENTS) === "1"; } catch { return false; } };
  const setGuestSafeComments = (on) => localStorage.setItem(SAFE_COMMENTS, on ? "1" : "0");
  function comments(params) {
    params.set("safevideo", current.safeVideo);
    if (!account && guestSafeComments()) params.set("safeComments", "1");
    return params;
  }

  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const calm = () => lessMotion.matches || current.appearance.reduceMotion || current.wellbeing.reduceStimulation;

  update();
  systemLight.addEventListener("change", update);
  addEventListener("storage", (event) => {
    if (event.key === LOCAL_KEY && account === null) update(); // changed in another tab
    else if (event.key === THEME_KEY && account) {
      const { preference } = read(THEME_KEY);
      if (!VALID.theme(preference) || unsaved.theme) return;
      accountValues = { ...accountValues, theme: preference };
      update();
    }
  });
  const refresh = () => inTurn(load);
  /** The top bar found out that the session is invalid. */
  function sessionInvalid() {
    if (invalid) return;
    setInvalid(true);
    reachable = false;
    update();
    if (account) void refresh();
  }
  addEventListener("online", () => void refresh());
  addEventListener("munetios-test-error-change", () => void refresh());

  /** Waits until it's known who's using it. Rejects when someone is signed in but their account can't be reached, so a page
      doesn't show what a guest would see. */
  async function sure() {
    await ready;
    if (account === undefined && wasSignedIn) await refresh();
    if (account === undefined && wasSignedIn) throw new Error("The account can't be reached");
  }
  const ready = refresh();

  window.SVPSettings = Object.freeze({
    sure,
    get: () => current,
    captionStyle,
    captionRules: Object.freeze({ ranges: CAPTION_RANGES, choices: CAPTION_CHOICES }),
    known: () => account !== undefined, // false while the account can't be reached
    signedIn: () => Boolean(account),
    remembered,
    reachable: () => reachable, // false when the account didn't answer the last time
    invalid: () => invalid || pretending() && remembered(), // true after the session ended without signing out
    sessionInvalid,
    signedOut: () => { rememberSignedIn(false); setInvalid(false); },
    accountId: () => account || null,
    allows: (level) => LEVELS.indexOf(level) >= LEVELS.indexOf(minimum),
    save,
    change,
    refresh,
    apply,
    comments,
    calm,
    guestSafeComments,
    setGuestSafeComments,
    forcedSafeVideo: () => minimum,
    managed: () => managed, // { comments, chat } turned off, and { safeComments } required, by WebFilter, a school or work
    switched, // another account is used from now on: reload after it
    ready,
  });
})();
