// Apps: the Munetios apps and whether they're on, app access by organization/unit/group/user, and app settings.
import { t } from "../i18n.js";
import { orgApi } from "../api.js";
import { h, icon, pageHeader, loadInto, badge, notice, hashParams } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { APP_ICONS, appName } from "../labels.js";

export async function render(page, ctx, [view]) {
  if (view === "list") return renderList(page, ctx);
  if (view === "access") return renderAccess(page, ctx);
  if (view === "settings") return renderSettings(page, ctx);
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
