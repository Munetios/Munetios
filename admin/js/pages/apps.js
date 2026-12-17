// Apps: the Munetios apps and whether they're on, app access by organization/unit/group/user, and app settings.
import { t } from "../i18n.js";
import { orgApi } from "../api.js";
import { h, icon, clear, pageHeader, loadInto, badge, notice, hashParams } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { APP_ICONS, appName } from "../labels.js";

export async function render(page, ctx, [view]) {
  if (view === "list") return renderList(page, ctx);
  if (view === "access") return renderAccess(page, ctx);
  if (view === "settings") return renderSettings(page, ctx);
  if (view === "policies") return renderPolicies(page, ctx);
}

// Policies: many settings for each app, for everyone, a unit, a group, or one person. The chosen scope stays the same
// while moving between apps, and the address keeps both, so a unit or person page can link straight here.
async function renderPolicies(page, ctx) {
  ctx.title(t("nav_appPolicies"));
  const params = hashParams();
  const keys = ctx.catalog.policies.filter(policy => policy.app && (!policy.education || ctx.isEducation || policy.key === "classroom")).map(policy => policy.key);
  let app = keys.includes(params.get("app")) ? params.get("app") : keys[0];
  let scope = ["ou", "group", "user"].includes(params.get("scopeType")) && params.get("scopeId")
    ? { scopeType: params.get("scopeType"), scopeId: params.get("scopeId"), label: params.get("label") || "" } : null;
  page.append(pageHeader(t("nav_appPolicies"), { subtitle: t("appPoliciesSubtitle") }));
  const picker = h("div.ad-tags", { role: "group", "aria-label": t("chooseApp") });
  const body = h("div");
  page.append(h("section.mu-card.ad-section", h("h2.mu-h-title.ad-section-title", t("chooseApp")), picker), body);
  const remember = next => {
    scope = next.scopeType === "org" ? null : next.scopeId ? next : scope;
    const url = new URLSearchParams({ app });
    if (scope) { url.set("scopeType", scope.scopeType); url.set("scopeId", scope.scopeId); if (scope.label) url.set("label", scope.label); }
    history.replaceState(history.state, "", "#/apps/policies?" + url);
  };
  const draw = async () => {
    clear(picker, keys.map(key => h("button.mu-chip", { type: "button", "aria-pressed": String(key === app), onclick: () => { if (key !== app) { app = key; draw(); } } },
      icon(APP_ICONS[key] || "apps"), h("span", { translate: "no" }, appName(key)))));
    clear(body);
    await renderPolicy(body, ctx, app, { title: appName(app), description: t("appPoliciesHow"), scope, onScopeChange: remember });
  };
  await draw();
  page.append(notice(t("appPoliciesEnforcementNote"), { title: t("howPoliciesApply") }), notice(t("appsPersonalNote")));
}

async function renderList(page, ctx) {
  ctx.title(t("nav_munetiosApps"));
  page.append(pageHeader(t("nav_munetiosApps"), { subtitle: t("appsSubtitle"), actions: ctx.can("apps.manage") ? [h("a.mu-btn.mu-btn-primary", { href: "#/apps/access" }, icon("tune"), h("span", t("manageAccess")))] : [] }));
  const body = h("div");
  page.append(body);
  await loadInto(body, () => orgApi(ctx.org.id, "/policies/apps"), data => {
    const apps = ctx.catalog.apps.filter(app => !app.education || ctx.isEducation || data.effective[app.id]);
    return [
      h("div.ad-app-grid", apps.map(app => h("article.ad-app",
        h("div.ad-app-head", h("span.mu-icon-circle", icon(APP_ICONS[app.id] || "apps")), h("span.ad-app-name", { translate: "no" }, appName(app.id)),
          badge(data.effective[app.id] ? t("on") : t("off"), data.effective[app.id] ? "success" : "")),
        h("p.mu-muted.ad-dialog-text", t("appDesc_" + app.id)),
        h("div.ad-tags", badge(t("enforced_server"), "success"),
          data.overrides.some(item => item.fields.includes(app.id)) ? badge(t("hasOverrides")) : null)))),
      notice(t("appsPersonalNote")),
      ctx.isEducation ? null : notice(t("appsEducationHidden")),
    ];
  }, "err_loadApps");
}

async function renderAccess(page, ctx) {
  ctx.title(t("nav_appAccess"));
  const params = hashParams();
  const scopeType = ["ou", "group", "user"].includes(params.get("scopeType")) ? params.get("scopeType") : "org";
  page.append(pageHeader(t("nav_appAccess"), { subtitle: t("appAccessSubtitle") }));
  const fields = ctx.catalog.apps.filter(app => !app.education || ctx.isEducation).map(app => app.id);
  // Business organizations can still turn on Classroom and WebFilter when they choose to.
  if (!ctx.isEducation) fields.push("classroom", "webfilter");
  await renderPolicy(page, ctx, "apps", {
    fields: [...new Set(fields)],
    title: t("policy_apps"),
    description: t("appAccessHow"),
    scope: scopeType === "org" ? null : { scopeType, scopeId: params.get("scopeId") || "", label: params.get("label") || "" },
  });
  page.append(notice(t("appsPersonalNote")));
}

async function renderSettings(page, ctx) {
  ctx.title(t("nav_appSettings"));
  page.append(pageHeader(t("nav_appSettings"), { subtitle: t("appSettingsSubtitle") }));
  await renderPolicy(page, ctx, "meet", { title: appName("meet"), description: t("meetPolicyHow") });
  await renderPolicy(page, ctx, "classroom", { title: appName("classroom"), description: t("classroomPolicyHow") });
  await renderPolicy(page, ctx, "drive", { title: appName("drive"), fields: ["transferOnRemoval"], description: t("drivePolicyHow") });
  page.append(notice(t("sharingLivesInData"), { title: t("lookingForSharing") }), h("a.mu-btn", { href: "#/data/sharing" }, icon("share"), h("span", t("nav_sharing"))));
}
