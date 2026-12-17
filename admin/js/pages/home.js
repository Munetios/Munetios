// Home: the organization's real numbers, setup checklist, security alerts, recent admin activity, and quick actions.
import { t, formatBytes, relativeTime, formatDateTime } from "../i18n.js";
import { orgApi } from "../api.js";
import { h, icon, pageHeader, section, stat, loadInto, empty, bars } from "../ui.js";
import { actionLabel, alertView, resultBadge, appName } from "../labels.js";

export async function render(page, ctx) {
  ctx.title(t("nav_home"));
  const welcome = new URLSearchParams(location.hash.split("?")[1] || "").has("welcome");
  const quick = [
    ctx.can("users.create") && ["person_add", t("quick_addUser"), "#/directory/users?add=1"],
    ctx.can("users.create") && ["forward_to_inbox", t("quick_invite"), "#/directory/users?invite=1"],
    ctx.can("groups.manage") && ["group_add", t("quick_createGroup"), "#/directory/groups?add=1"],
    ctx.can("domains.manage") && ["language", t("quick_addDomain"), "#/organization/domains?add=1"],
    ctx.can("apps.manage") && ["apps", t("quick_appAccess"), "#/apps/access"],
    ctx.can("audit.read") && ["history", t("quick_audit"), "#/reporting/audit"],
  ].filter(Boolean);
  page.append(pageHeader(t("homeTitle", { name: ctx.org.name }), {
    subtitle: t(ctx.isEducation ? "homeSubtitleEducation" : "homeSubtitleBusiness"),
  }));
  if (welcome) page.append(h("div.mu-alert", { role: "status" }, icon("celebration"), h("div.mu-alert-body", h("span.mu-alert-title", t("welcomeTitle")), h("span", t("welcomeBody")))));
  const body = h("div.ad-page");
  page.append(body);
  // The overview, plus the activity and app reports for the charts (only for administrators who can read reports).
  const reports = ctx.can("reports.read");
  const load = async () => {
    const [overview, accounts, apps] = await Promise.all([
      orgApi(ctx.org.id, "/overview"),
      reports ? orgApi(ctx.org.id, "/reports/accounts").catch(() => null) : null,
      reports ? orgApi(ctx.org.id, "/reports/apps").catch(() => null) : null,
    ]);
    return { ...overview, accounts, apps };
  };
  await loadInto(body, load, data => {
    const s = data.stats;
    const stats = h("div.ad-stats",
      stat("group", s.totalUsers, t("stat_totalUsers"), ctx.can("users.read") ? "#/directory/users" : null),
      stat("how_to_reg", s.activeUsers, t("stat_activeUsers")),
      stat("block", s.suspendedUsers, t("stat_suspended"), ctx.can("users.read") ? "#/directory/users?status=suspended" : null),
      stat("hourglass_top", s.pendingSetup, t("stat_pendingSetup"), ctx.can("users.read") ? "#/directory/users?status=pending" : null),
      stat("forward_to_inbox", s.pendingInvitations, t("stat_pendingInvitations"), ctx.can("users.read") ? "#/directory/users?tab=invitations" : null),
      stat("groups", s.groups, t("stat_groups"), ctx.can("groups.read") ? "#/directory/groups" : null),
      stat("devices", s.devices, t("stat_devices"), ctx.can("devices.read") ? "#/devices/managed" : null),
      stat("apps", t("appsEnabled", { enabled: s.enabledApps, total: s.totalApps }), t("stat_apps"), ctx.can("apps.read") ? "#/apps/list" : null),
      stat("cloud", s.storage.driveAvailable ? formatBytes(s.storage.syncBytes + s.storage.driveBytes) : formatBytes(s.storage.syncBytes), t(s.storage.driveAvailable ? "stat_storage" : "stat_storageSync"), ctx.can("data.read") ? "#/data/storage" : null));

    const done = data.checklist.filter(item => item.done).length;
    const checklist = section(t("setupChecklist"),
      h("div.ad-progress-label", h("span", t("checklistProgress", { done, total: data.checklist.length })), h("span", Math.round(done / data.checklist.length * 100) + "%")),
      h("div.mu-progress", { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(data.checklist.length), "aria-valuenow": String(done), "aria-label": t("setupChecklist") },
        h("span", { style: `width:${(done / data.checklist.length) * 100}%` })),
      h("ul.ad-checklist", data.checklist.map(item => h("li",
        h("a.ad-check-item" + (item.done ? ".is-done" : ""), { href: "#/" + item.route },
          icon(item.done ? "check_circle" : "radio_button_unchecked"),
          h("span.ad-row-main", h("span", t("check_" + item.id)), item.done ? h("span", t("done")) : h("span", t("checkHint_" + item.id))),
          icon("chevron_right"))))));

    const alerts = section(t("securityAlerts"),
      data.alerts.length ? h("div.ad-plain-list", data.alerts.map(alertView)) : empty("verified_user", t("noAlerts")));

    const activity = section(t("recentActivity"),
      data.recentActivity.length ? h("ul.ad-activity", data.recentActivity.map(event => h("li",
        icon(event.result === "success" ? "history" : "report"),
        h("div.ad-activity-text",
          h("span", actionLabel(event.action), event.targetLabel ? " · " + event.targetLabel : ""),
          h("span", h("time", { datetime: new Date(event.createdAt).toISOString(), title: formatDateTime(event.createdAt) }, relativeTime(event.createdAt)), " · ", event.actorEmail || t("system"))),
        event.result !== "success" ? resultBadge(event.result) : null)))
        : empty("history", t("noActivity")),
      ctx.can("audit.read") ? h("a.mu-btn", { href: "#/reporting/audit" }, h("span", t("viewAuditLog"))) : null);

    const quickActions = quick.length ? section(t("quickActions"), h("div.ad-inline-actions", quick.map(([iconName, label, href]) => h("a.mu-btn", { href }, icon(iconName), h("span", label))))) : null;

    let education = null;
    if (data.education) {
      const e = data.education;
      education = section(t("educationSummary"),
        h("div.ad-stats",
          stat("backpack", e.students, t("stat_students"), "#/education/students"),
          stat("co_present", e.teachers, t("stat_teachers"), "#/education/teachers"),
          stat("badge", e.staff, t("stat_staff")),
          stat("stairs", e.gradeLevels, t("stat_gradeLevels"), "#/education/grades")),
        h("div.ad-inline-actions",
          h("a.mu-btn", { href: "#/education/classrooms" }, icon("school"), h("span", e.classroomSchoolId ? t("classroomLinked") : t("linkClassroom"))),
          h("a.mu-btn", { href: "#/webfilter/policies" }, icon("filter_alt"), h("span", e.webfilterOrgId ? t("webfilterLinked") : t("linkWebFilter")))));
    }
    let glance = null;
    if (data.accounts || data.apps) {
      const a = data.accounts;
      const activityChart = a ? section(t("homeActivity"), h("p.mu-muted.ad-section-hint", t("homeActivityHint")),
        a.total ? bars([[t("active7"), a.active7], [t("active30"), a.active30], [t("active90"), a.active90]], a.total) : empty("monitoring", t("noUsersYet")),
        h("a.mu-btn", { href: "#/reporting/accounts" }, icon("monitoring"), h("span", t("viewReport")))) : null;
      const p = data.apps;
      const visible = p ? ctx.catalog.apps.filter(app => !app.education || ctx.isEducation) : [];
      const appChart = p ? section(t("homeAppAccess"), h("p.mu-muted.ad-section-hint", t("homeAppAccessHint")),
        p.managedUsers ? bars(visible.map(app => [appName(app.id), p.access[app.id] || 0, ctx.can("apps.read") ? "#/apps/access" : null]).sort((x, y) => y[1] - x[1]), p.managedUsers)
          : empty("apps", t("noManagedAccounts")),
        h("a.mu-btn", { href: "#/reporting/apps" }, icon("apps"), h("span", t("viewReport")))) : null;
      glance = h("div.ad-grid", activityChart, appChart);
    }
    return [stats, quickActions, glance, education, h("div.ad-grid", checklist, h("div.ad-page", alerts, activity))];
  }, "err_loadOverview");
}
