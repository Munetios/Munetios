// Munetios WebFilter in the Admin Console: link the organization's WebFilter workspace, manage organization-wide
// rules, start and stop Scenes and Free Time, review managed browsers, and deploy the extension.
// Requests go to the WebFilter API with the administrator's own WebFilter membership. Policy edits change only the
// parts shown here and keep everything else (UserCSS, styles, categories, site safety) exactly as it was.
import { t, formatDateTime, relativeTime, formatBytes } from "../i18n.js";
import { orgApi, webfilter } from "../api.js";
import { h, icon, button, iconButton, badge, pageHeader, section, loadInto, empty, notice, field, input, select, table, dialog, confirmAction, copyField, toastSuccess, toastError, errorText, definitionList } from "../ui.js";
import { platformLabel } from "../labels.js";

const Engine = () => window.MunetiosWebFilterEngine;
const linkedId = ctx => ctx.org.settings.integrations?.webfilterOrgId || null;

export async function render(page, ctx, [view]) {
  if (view === "policies") return policies(page, ctx);
  if (view === "scenes") return scenes(page, ctx, false);
  if (view === "free-time") return scenes(page, ctx, true);
  if (view === "browsers") return renderBrowsers(page, ctx, "nav_managedBrowsers");
  if (view === "extension") return extension(page, ctx);
}

// Linking: pick one of the administrator's WebFilter workspaces, or create one.
function linkSection(ctx, onLinked) {
  const body = h("div");
  const canLink = ctx.can("webfilter.manage");
  const link = async id => {
    await orgApi(ctx.org.id, "/integrations/webfilter", { method: "PUT", body: { id } });
    await ctx.reloadOrg();
    toastSuccess(t(id ? "webfilterLinkedToast" : "webfilterUnlinkedToast"));
    onLinked();
  };
  loadInto(body, () => webfilter("/orgs"), ({ organizations }) => {
    const admins = organizations.filter(item => item.member?.role === "admin");
    const create = canLink ? button(t("createWorkspace"), { icon: "add", kind: "primary", onclick: () => {
      const name = input({ value: ctx.org.name, maxlength: 120 });
      dialog({ title: t("createWorkspace"), iconName: "filter_alt", submitLabel: t("create"), body: [field(t("workspaceName"), name)],
        async submit() {
          let created;
          try { created = await webfilter("/orgs", { method: "POST", body: { name: name.value.trim() } }); }
          catch (error) { throw errorText(error, "err_linkWebFilter"); }
          await link(created.orgId);
          dialog({ title: t("enrollmentToken"), iconName: "key", body: [h("p.ad-dialog-text", t("enrollmentTokenBody")), copyField(created.enrollToken, t("enrollmentToken")), notice(t("enrollmentTokenOnce"), { tone: "warning" })] });
          return true;
        } });
    } }) : null;
    return [h("p.ad-dialog-text", t("linkWebFilterIntro")),
      admins.length ? h("ul.ad-plain-list", admins.map(item => h("li.ad-row", icon("filter_alt"), h("span.ad-row-main", h("span", item.name)),
        canLink ? button(t("link"), { icon: "link", onclick: () => link(item.orgId).catch(error => toastError(error, "err_linkWebFilter")) }) : null))) : h("p.mu-muted", t("noWorkspaces")),
      create];
  }, "err_loadWebFilter");
  return section(t("linkWebFilter"), body);
}

// Loads the linked workspace's status and policy. Returns null (and renders why) when it isn't usable.
async function workspace(ctx) {
  const id = linkedId(ctx);
  if (!id) return { id: null };
  const [status, policy] = await Promise.all([webfilter(`/orgs/${id}/status`), webfilter(`/orgs/${id}/policy`)]);
  return { id, status, raw: policy.policy, version: policy.version };
}
function unusable(ctx, error, reload) {
  return section(t("linkedWorkspace"), notice(t(error?.status === 403 || error?.status === 404 ? "webfilterNoAccess" : "err_loadWebFilter"), { tone: "warning" }),
    ctx.can("webfilter.manage") ? button(t("unlink"), { icon: "link_off", onclick: () => orgApi(ctx.org.id, "/integrations/webfilter", { method: "PUT", body: { id: null } }).then(() => ctx.reloadOrg()).then(reload).catch(e => toastError(e, "err_linkWebFilter")) }) : null);
}
// Saves a policy change built from the current policy. 409 means someone else saved first: reload and try again.
async function savePolicy(ws, change) {
  const current = ws.raw ? structuredClone(ws.raw) : Engine().normalizePolicy({});
  const next = change(current);
  await webfilter(`/orgs/${ws.id}/policy`, { method: "PUT", body: { policy: next, expectedVersion: ws.version } });
}

async function policies(page, ctx) {
  ctx.title(t("nav_filteringPolicies"));
  page.append(pageHeader(t("nav_filteringPolicies"), { subtitle: t("filteringSubtitle"), actions: [h("a.mu-btn", { href: "/webfilter/", target: "_blank", rel: "noopener" }, icon("open_in_new"), h("span", t("openWebFilter")))] }));
  const body = h("div.ad-page");
  page.append(body);
  const load = () => loadInto(body, () => workspace(ctx).catch(error => ({ error })), ws => {
    if (ws.error) return unusable(ctx, ws.error, load);
    if (!ws.id) return linkSection(ctx, load);
    const isAdmin = ws.status.member?.role === "admin";
    const policy = Engine().normalizePolicy(ws.raw || {});
    const rules = policy.global.rules;
    const addRule = () => {
      const site = input({ placeholder: "example.com", dir: "ltr", spellcheck: "false", maxlength: 500 });
      const action = select(["block", "allow", "always-allow", "hard-block"].map(a => [a, t("rule_" + a)]), "block");
      const note = input({ maxlength: 200 });
      dialog({ title: t("addRule"), iconName: "add_link", submitLabel: t("add"), body: [field(t("siteOrUrl"), site), field(t("ruleAction"), action, { help: t("ruleActionHelp") }), field(t("noteOptional"), note)],
        async submit() {
          const pattern = Engine().normalizePattern(site.value);
          if (!pattern) throw t("err_invalidSite");
          if (action.value === "always-allow" && !["domain", "url"].includes(pattern.type)) throw t("err_invalidSite");
          try {
            await savePolicy(ws, current => {
              current.global = current.global || {};
              current.global.rules = [...(current.global.rules || []), { id: Engine().createId("rule"), action: action.value, type: pattern.type, value: pattern.value, note: note.value.trim(), enabled: true, createdBy: ctx.me.account.id, createdByRole: "admin", createdAt: Date.now() }];
              return current;
            });
          } catch (error) { throw errorText(error, "err_saveWebFilter"); }
          toastSuccess(t("ruleAdded"));
          load();
          return true;
        } });
    };
    const removeRule = rule => confirmAction({ title: t("removeRuleTitle", { site: rule.value }), message: t("removeRuleBody"), confirmLabel: t("remove"),
      run: async () => {
        await savePolicy(ws, current => { current.global.rules = (current.global.rules || []).filter(item => item.id !== rule.id); return current; });
        toastSuccess(t("ruleRemoved"));
        load();
      } }).catch(error => { toastError(error, "err_saveWebFilter"); load(); });
    const toggleRule = rule => savePolicy(ws, current => {
      current.global.rules = (current.global.rules || []).map(item => (item.id === rule.id ? { ...item, enabled: item.enabled === false } : item));
      return current;
    }).then(() => { toastSuccess(t("settingsSaved")); load(); }).catch(error => { toastError(error, "err_saveWebFilter"); load(); });
    return [
      section(ws.status.name, definitionList([
        [t("yourWebFilterRole"), t("wfRole_" + (ws.status.member?.role || "teacher"))],
        [t("managedBrowsers"), String(ws.status.devices)],
        [t("classesCount", { count: policy.classes.length }), policy.classes.map(c => c.name).join(", ") || "—"],
        [t("policyVersion"), String(ws.version || 0)],
        [t("lastUpdated"), policy.updatedAt ? formatDateTime(policy.updatedAt) : "—"],
      ]), ctx.can("webfilter.manage") ? h("div.ad-inline-actions", button(t("unlink"), { icon: "link_off", onclick: () => confirmAction({
        title: t("unlink"), message: t("unlinkWebFilterBody"), confirmLabel: t("unlink"), danger: false,
        run: async () => { await orgApi(ctx.org.id, "/integrations/webfilter", { method: "PUT", body: { id: null } }); await ctx.reloadOrg(); load(); },
      }).catch(error => toastError(error, "err_linkWebFilter")) })) : null),
      section(t("orgWideRules"),
        h("p.mu-muted.ad-dialog-text", t("orgWideRulesHow")),
        isAdmin ? h("div.ad-inline-actions", button(t("addRule"), { icon: "add", kind: "primary", onclick: addRule })) : notice(t("webfilterTeacherNote")),
        rules.length ? table([
          { label: t("siteOrUrl"), render: r => h("span.ad-row-main", h("span.ad-mono", r.value), r.note ? h("span", r.note) : null) },
          { label: t("ruleAction"), render: r => badge(t("rule_" + r.action), r.action.includes("block") ? "danger" : "success") },
          { label: t("col_status"), render: r => badge(r.enabled === false ? t("off") : t("on"), r.enabled === false ? "" : "success") },
          { label: "", render: r => isAdmin ? h("div.ad-inline-actions",
            iconButton(r.enabled === false ? "toggle_off" : "toggle_on", t(r.enabled === false ? "turnOn" : "turnOff"), () => toggleRule(r)),
            iconButton("delete", t("remove"), () => removeRule(r))) : "" },
        ], rules, { caption: t("orgWideRules") }) : empty("rule", t("noRules"))),
      notice(t("moreInWebFilter"), { title: t("moreSettings") }),
    ];
  }, "err_loadWebFilter");
  await load();
}

async function scenes(page, ctx, freeOnly) {
  const titleKey = freeOnly ? "nav_freeTime" : "nav_scenes";
  ctx.title(t(titleKey));
  page.append(pageHeader(t(titleKey), { subtitle: t(freeOnly ? "freeTimeSubtitle" : "scenesSubtitle") }));
  const body = h("div.ad-page");
  page.append(body);
  const load = () => loadInto(body, () => workspace(ctx).catch(error => ({ error })), ws => {
    if (ws.error) return unusable(ctx, ws.error, load);
    if (!ws.id) return linkSection(ctx, load);
    const policy = Engine().normalizePolicy(ws.raw || {});
    if (!policy.classes.length) return section(null, empty("school", t("noWebFilterClasses")), h("a.mu-btn", { href: "/webfilter/", target: "_blank", rel: "noopener" }, icon("open_in_new"), h("span", t("openWebFilter"))));
    const now = Date.now();
    const start = (klass, scene) => {
      const length = select([["0", t("untilStopped")], ["15", t("minutes", { count: 15 })], ["30", t("minutes", { count: 30 })], ["45", t("minutes", { count: 45 })], ["60", t("minutes", { count: 60 })], ["90", t("minutes", { count: 90 })]], "0");
      dialog({ title: t("startScene", { name: scene.name || t("untitledScene") }), iconName: "play_circle", submitLabel: t("start"), body: [h("p.ad-dialog-text", t("startSceneBody", { name: klass.name })), field(t("duration"), length)],
        async submit() {
          const minutes = Number(length.value);
          try {
            await savePolicy(ws, current => {
              const target = current.classes.find(item => item.id === klass.id);
              if (target) target.activeScene = { sceneId: scene.id, startedAt: Date.now(), endsAt: minutes ? Date.now() + minutes * 60000 : 0, startedBy: ctx.me.account.id };
              return current;
            });
          } catch (error) { throw errorText(error, "err_saveWebFilter"); }
          toastSuccess(t("sceneStarted"));
          load();
          return true;
        } });
    };
    const stop = klass => savePolicy(ws, current => {
      const target = current.classes.find(item => item.id === klass.id);
      if (target) target.activeScene = null;
      return current;
    }).then(() => { toastSuccess(t("sceneStopped")); load(); }).catch(error => { toastError(error, "err_saveWebFilter"); load(); });
    return [
      ...policy.classes.map(klass => {
        const list = klass.scenes.filter(scene => !freeOnly || scene.type === "free");
        const active = klass.activeScene && (!klass.activeScene.endsAt || klass.activeScene.endsAt > now) ? klass.activeScene : null;
        const activeScene = active && klass.scenes.find(scene => scene.id === active.sceneId);
        return section(klass.name || t("untitledClass"),
          activeScene ? h("div.mu-alert", { role: "status" }, icon("play_circle"), h("div.mu-alert-body",
            h("span.mu-alert-title", t("sceneRunning", { name: activeScene.name || t("untitledScene") })),
            h("span", active.endsAt ? t("endsAt", { time: formatDateTime(active.endsAt) }) : t("runsUntilStopped"))),
          button(t("stop"), { icon: "stop_circle", onclick: () => stop(klass) })) : null,
          list.length ? h("ul.ad-plain-list", list.map(scene => h("li.ad-row",
            icon(scene.type === "free" ? "celebration" : scene.mode === "block" ? "block" : "checklist"),
            h("span.ad-row-main", h("span", scene.name || t("untitledScene")), h("span", [t(scene.type === "free" ? "scene_free" : scene.mode === "block" ? "scene_lessonBlock" : "scene_lessonAllow"), t("sitesCount", { count: scene.sites.length })].join(" · "))),
            active?.sceneId === scene.id ? badge(t("running"), "success") : button(t("start"), { icon: "play_arrow", onclick: () => start(klass, scene) }))))
            : h("p.mu-muted", t(freeOnly ? "noFreeTime" : "noScenes")));
      }),
      notice(t(freeOnly ? "freeTimeHow" : "scenesHow")),
    ];
  }, "err_loadWebFilter");
  await load();
}

// WebFilter reports platforms in its own words; the console keeps one of its device platforms.
function platformOf(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("win")) return "windows";
  if (text.includes("cros") || text.includes("chrome os") || text.includes("chromeos")) return "chromeos";
  if (text.includes("mac")) return "macos";
  if (text.includes("android")) return "android";
  if (text.includes("ipad")) return "ipados";
  if (text.includes("ios") || text.includes("iphone")) return "ios";
  if (text.includes("linux")) return "linux";
  return "other";
}

export async function renderBrowsers(page, ctx, titleKey) {
  ctx.title(t(titleKey));
  page.append(pageHeader(t(titleKey), { subtitle: t("browsersSubtitle"), actions: [h("a.mu-btn", { href: "/webfilter/", target: "_blank", rel: "noopener" }, icon("open_in_new"), h("span", t("openWebFilter")))] }));
  const body = h("div.ad-page");
  page.append(body);
  const load = () => loadInto(body, async () => {
    const id = linkedId(ctx);
    if (!id) return { id: null };
    try { return { id, ...(await webfilter(`/orgs/${id}/devices`)) }; } catch (error) { return { error }; }
  }, data => {
    if (data.error) return unusable(ctx, data.error, load);
    if (!data.id) return ctx.can("webfilter.manage") ? linkSection(ctx, load) : notice(t("browsersNeedLink"));
    const devices = data.devices || [];
    const syncButton = ctx.can("devices.manage") && devices.length ? button(t("addToInventory"), { icon: "inventory", onclick: async event => {
      event.currentTarget.disabled = true;
      try {
        const result = await orgApi(ctx.org.id, "/devices/webfilter-sync", { method: "POST", body: { devices: devices.map(d => ({ id: d.id, name: d.name, platform: platformOf(d.platform), lastSeen: d.lastSeen })) } });
        toastSuccess(t("inventoryUpdated", { added: result.added, updated: result.updated }));
      } catch (error) { toastError(error, "err_saveDevice"); }
      event.currentTarget.disabled = false;
    } }) : null;
    return [
      section(t("managedBrowsers"), h("div.ad-inline-actions", h("span.mu-muted", t("browsersCount", { count: devices.length })), h("span.ad-spacer"), syncButton),
        devices.length ? table([
          { label: t("deviceName"), render: d => h("span.ad-row-main", h("span", d.name || t("unknownDevice")), h("span", platformLabel(platformOf(d.platform)))) },
          { label: t("col_status"), render: d => badge(d.online ? t("online") : t("offline"), d.online ? "success" : "") },
          { label: t("lastSeen"), render: d => d.lastSeen ? h("time", { title: formatDateTime(d.lastSeen) }, relativeTime(d.lastSeen)) : "" },
        ], devices, { caption: t("managedBrowsers") }) : empty("web", t("noBrowsers"))),
      notice(t("browsersPrivacy"), { tone: "lock" }),
    ];
  }, "err_loadWebFilter");
  await load();
}

async function extension(page, ctx) {
  ctx.title(t("nav_extension"));
  page.append(pageHeader(t("nav_extension"), { subtitle: t("extensionSubtitle") }));
  const body = h("div.ad-page");
  page.append(body);
  const load = () => loadInto(body, () => workspace(ctx).catch(error => ({ error })), ws => {
    if (ws.error) return unusable(ctx, ws.error, load);
    if (!ws.id) return linkSection(ctx, load);
    const ext = ws.status.extension;
    const updateUrl = `${location.origin}/api/webfilter/orgs/${ws.id}/update.xml`;
    if (ws.status.member?.role !== "admin") return notice(t("extensionAdminsOnly"), { tone: "warning" });
    if (!ext) return [section(t("extensionPackage"), empty("extension", t("extensionNotPublished")), h("a.mu-btn.mu-btn-primary", { href: "/webfilter/", target: "_blank", rel: "noopener" }, icon("upload"), h("span", t("publishInWebFilter")))), notice(t("extensionHow"))];
    return [
      section(t("extensionPackage"), definitionList([
        [t("extensionId"), h("span.ad-mono", ext.appId)], [t("version"), ext.version], [t("size"), formatBytes(ext.size)], [t("published"), formatDateTime(ext.publishedAt)],
        [t("checksum"), h("span.ad-mono", ext.sha256)],
      ])),
      section(t("deployToBrowsers"),
        h("p.ad-dialog-text", t("deployIntro")),
        h("div.mu-field", h("span.mu-field-label", t("updateUrl")), copyField(updateUrl, t("updateUrl"))),
        h("div.mu-field", h("span.mu-field-label", t("forceInstallValue")), copyField(`${ext.appId};${updateUrl}`, t("forceInstallValue")), h("span.mu-field-help", t("forceInstallHelp"))),
        notice(t("deployEnrollment"))),
    ];
  }, "err_loadWebFilter");
  await load();
}
