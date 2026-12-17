// Security: authentication, access controls, password policy, two-step verification, active sessions, and alerts.
import { t, formatDateTime, relativeTime } from "../i18n.js";
import { orgApi, query } from "../api.js";
import { h, icon, button, badge, pageHeader, section, loadInto, empty, notice, table, pagination, confirmAction, toastSuccess, toastError, avatar } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { alertView, deviceText, roleName, resultBadge } from "../labels.js";

export async function render(page, ctx, [view]) {
  const views = { authentication, access, passwords, "two-step": twoStep, sessions, alerts };
  return views[view]?.(page, ctx);
}

async function authentication(page, ctx) {
  ctx.title(t("nav_authentication"));
  page.append(pageHeader(t("nav_authentication"), { subtitle: t("authenticationSubtitle") }));
  await renderPolicy(page, ctx, "security", { fields: ["twoStepRequired", "sessionHours"], description: t("authenticationHow") });
  page.append(notice(t("authPersonalNote"), { tone: "lock" }), notice(t("signInMethods")));
}

async function passwords(page, ctx) {
  ctx.title(t("nav_passwordPolicies"));
  page.append(pageHeader(t("nav_passwordPolicies"), { subtitle: t("passwordsSubtitle") }));
  await renderPolicy(page, ctx, "security", { fields: ["passwordMinLength"], title: t("passwordLength"), description: t("passwordLengthHow") });
  page.append(section(t("howPasswordsWork"),
    h("ul.ad-plain-list",
      h("li.ad-row", icon("lock"), h("span", t("pwFact_hashed"))),
      h("li.ad-row", icon("key_off"), h("span", t("pwFact_noAdminAccess"))),
      h("li.ad-row", icon("lock_reset"), h("span", t("pwFact_reset"))),
      h("li.ad-row", icon("enhanced_encryption"), h("span", t("pwFact_keys"))))));
}

async function access(page, ctx) {
  ctx.title(t("nav_accessControls"));
  page.append(pageHeader(t("nav_accessControls"), { subtitle: t("accessSubtitle"), actions: [h("a.mu-btn", { href: "#/organization/roles" }, icon("admin_panel_settings"), h("span", t("nav_roles")))] }));
  const rolesBox = h("div");
  page.append(section(t("whoHasAdminAccess"), rolesBox));
  await loadInto(rolesBox, () => orgApi(ctx.org.id, "/roles"), ({ roles }) => h("ul.ad-plain-list", roles.map(role => h("li.ad-row",
    icon(role.key === "super_admin" ? "shield_person" : "admin_panel_settings"),
    h("span.ad-row-main", h("span", roleName(role)), h("span", role.permissions.includes("*") ? t("allPermissions") : t("permissionsCount", { count: role.permissions.length }))),
    badge(t("membersCount", { count: role.members })),
    h("a.mu-btn", { href: `#/organization/roles?role=${role.id}` }, h("span", t("details")))))), "err_loadRoles");
  if (ctx.can("audit.read")) {
    const denied = h("div");
    page.append(section(t("deniedAttempts"), h("p.mu-muted.ad-dialog-text", t("deniedAttemptsHow")), denied));
    await loadInto(denied, () => orgApi(ctx.org.id, "/audit" + query({ result: "denied", pageSize: 25 })), ({ events }) => events.length ? table([
      { label: t("col_time"), render: e => formatDateTime(e.createdAt) },
      { label: t("col_actor"), render: e => e.actorEmail || "" },
      { label: t("col_action"), render: e => e.action },
      { label: t("col_target"), render: e => e.targetLabel || "" },
      { label: t("col_result"), render: e => resultBadge(e.result) },
    ], events, { caption: t("deniedAttempts") }) : empty("verified_user", t("noDenied")), "err_loadAudit");
  }
}

async function twoStep(page, ctx) {
  ctx.title(t("nav_twoStep"));
  page.append(pageHeader(t("nav_twoStep"), { subtitle: t("twoStepSubtitle") }));
  await renderPolicy(page, ctx, "security", { fields: ["twoStepRequired"], title: t("requireTwoStep"), description: t("twoStepHow") });
  if (!ctx.can("users.read")) return;
  const list = h("div");
  let pageNumber = 1;
  page.append(section(t("enrollment"), list));
  const load = () => loadInto(list, async () => {
    const [summary, people] = await Promise.all([
      ctx.can("reports.read") ? orgApi(ctx.org.id, "/reports/accounts") : null,
      orgApi(ctx.org.id, "/users" + query({ status: "active", sort: "email", page: pageNumber, pageSize: 25 })),
    ]);
    return { summary, people };
  }, ({ summary, people }) => [
    summary ? h("p.ad-dialog-text", t("twoStepSummary", { on: summary.twoStep, total: summary.total })) : null,
    people.users.length ? table([
      { label: t("col_name"), render: u => h("a.ad-person.ad-link", { href: `#/directory/users/${u.id}` }, avatar(u.displayName, u.email), h("span.ad-person-text", h("span", u.displayName || u.email), h("span", u.email))) },
      { label: t("col_account"), render: u => t("kind_" + u.kind) },
      { label: t("nav_twoStep"), render: u => u.twoStep ? badge(t("twoStepOn"), "success") : badge(t("twoStepOff"), "warning") },
    ], people.users, { caption: t("enrollment") }) : empty("group", t("noUsersYet")),
    pagination({ page: pageNumber, pageSize: 25, total: people.total, onPage: p => { pageNumber = p; load(); } }),
    notice(t("twoStepEnrollNote")),
  ], "err_loadUsers");
  await load();
}

async function sessions(page, ctx) {
  ctx.title(t("nav_sessions"));
  page.append(pageHeader(t("nav_sessions"), { subtitle: t("sessionsSubtitle") }));
  const body = h("div");
  let pageNumber = 1;
  page.append(h("section.mu-card.ad-section", body), notice(t("personalSessionsPrivate"), { tone: "lock" }));
  const load = () => loadInto(body, () => orgApi(ctx.org.id, "/sessions" + query({ page: pageNumber, pageSize: 25 })), ({ sessions: list, total }) => list.length ? [
    h("p.mu-muted.ad-dialog-text", t("sessionsTotal", { count: total })),
    table([
      { label: t("col_user"), render: s => h("a.ad-link", { href: `#/directory/users/${s.accountId}` }, s.email) },
      { label: t("col_device"), render: s => deviceText(s.device) },
      { label: t("col_signedIn"), render: s => h("time", { title: formatDateTime(s.createdAt) }, relativeTime(s.createdAt)) },
      { label: "", render: s => ctx.can("users.sessions") ? button(t("signOut"), { icon: "logout", onclick: () => confirmAction({
        title: t("endSessionTitle"), message: t("endSessionBody", { email: s.email }), confirmLabel: t("signOut"),
        run: async () => { await orgApi(ctx.org.id, `/users/${s.accountId}/revoke-sessions`, { method: "POST", body: { sessionId: s.id } }); toastSuccess(t("sessionsRevoked", { count: 1 })); load(); },
      }).catch(error => toastError(error, "err_revokeSessions")) }) : "" },
    ], list, { caption: t("nav_sessions") }),
    pagination({ page: pageNumber, pageSize: 25, total, onPage: p => { pageNumber = p; load(); } }),
  ] : empty("devices", t("noSessions")), "err_loadSessions");
  await load();
}

async function alerts(page, ctx) {
  ctx.title(t("nav_alerts"));
  page.append(pageHeader(t("nav_alerts"), { subtitle: t("alertsSubtitle") }));
  const body = h("div");
  page.append(h("section.mu-card.ad-section", body));
  await loadInto(body, () => orgApi(ctx.org.id, "/alerts"), ({ alerts: list }) => list.length
    ? [h("p.mu-muted.ad-dialog-text", t("alertsCount", { count: list.length })), h("div.ad-plain-list", list.map(alertView))]
    : empty("verified_user", t("noAlerts")), "err_loadAlerts");
  page.append(notice(t("alertsHow")));
}
