// Reporting: the audit log, account activity, app usage, and security activity. Every number comes from records.
import { t, formattingLocale, formatDateTime, formatBytes, formatNumber, formatDate } from "../i18n.js";
import { orgApi, query, download } from "../api.js";
import { h, icon, clear, button, pageHeader, section, loadInto, empty, notice, table, pagination, searchBox, select, field, stat, dialog, toastError, toastSuccess, hashParams, setHashParams, definitionList, bars } from "../ui.js";
import { actionLabel, resultBadge, appName, userTypeLabel, alertView } from "../labels.js";

const ACTIONS = ["access.denied", "apps.access_update", "data.export", "department.create", "department.delete", "department.update", "device.enroll", "device.remove", "device.restore", "device.retire",
  "device.update", "device.webfilter_sync", "domain.add", "domain.remove", "domain.update", "domain.verify", "grade_level.create", "grade_level.delete", "grade_level.update", "group.create", "group.delete",
  "group.member_add", "group.member_remove", "group.member_update", "group.update", "integration.link", "integration.unlink", "invitation.revoke", "organization.branding_update", "organization.create",
  "organization.type_change", "organization.update", "ou.create", "ou.delete", "ou.update", "policy.update", "role.create", "role.delete", "role.update", "security.policy_update", "user.create",
  "user.delete", "user.files_transfer", "user.import", "user.invite", "user.join", "user.mailbox_create", "user.move", "user.password_reset", "user.password_reset_complete", "user.reactivate", "user.remove",
  "user.roles_update", "user.sessions_revoke", "user.setup_complete", "user.suspend", "user.update"];

export async function render(page, ctx, [view]) {
  const views = { audit, accounts, apps, security };
  return views[view]?.(page, ctx);
}

const dayStart = value => (value ? new Date(value + "T00:00:00").getTime() : "");
const dayEnd = value => (value ? new Date(value + "T23:59:59.999").getTime() : "");

function dateParam(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : "";
}

function dateField(label, value, onChange) {
  const selected = h("span.mu-picker-value", { "data-placeholder": t("auditAnyDate") });
  const trigger = h("button.mu-picker-field", { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => {
    window.MunetiosUI.pickDate({
      anchor: trigger, value, locale: formattingLocale(), allowClear: true,
      labels: {
        date: label, clear: t("auditClearDate"), today: t("auditToday"),
        previous: t("auditPreviousMonth"), next: t("auditNextMonth"),
        chooseMonth: t("auditChooseMonth"), chooseYear: t("auditChooseYear"),
      },
      onPick(next) { value = next || ""; update(); onChange(value); },
    });
  } }, icon("calendar_today"), selected);
  function update() {
    selected.textContent = window.MunetiosUI.formatPickerValue("date", value, formattingLocale());
    trigger.setAttribute("aria-label", [label, selected.textContent || t("auditAnyDate")].join(", "));
  }
  update();
  return field(label, trigger);
}

async function audit(page, ctx) {
  ctx.title(t("nav_audit"));
  const params = hashParams();
  const state = { q: params.get("q") || "", action: params.get("action") || "", result: params.get("result") || "", from: dateParam(params.get("from")), to: dateParam(params.get("to")), page: Math.max(1, Number(params.get("page")) || 1), pageSize: 50 };
  const filters = () => ({ q: state.q, action: state.action, result: state.result, from: dayStart(state.from), to: dayEnd(state.to) });
  const exportCsv = ctx.can("data.export") ? button(t("exportCsv"), { icon: "download", onclick: () =>
    download(ctx.org.id, "audit.csv", filters()).then(() => toastSuccess(t("exportStarted"))).catch(error => toastError(error, "err_export")) }) : null;
  page.append(pageHeader(t("nav_audit"), { subtitle: t("auditSubtitle"), actions: exportCsv ? [exportCsv] : [] }));
  const toolbar = h("div.ad-toolbar");
  const body = h("div.ad-page");
  page.append(h("section.mu-card.ad-section", toolbar, body), notice(t("auditPrivacy"), { tone: "lock" }));
  const sync = () => setHashParams({ q: state.q, action: state.action, result: state.result, from: state.from, to: state.to, page: state.page > 1 ? state.page : "" });
  const change = () => { state.page = 1; sync(); load(); };
  const action = select([["", t("anyAction")], ...ACTIONS.map(a => [a, actionLabel(a)]).sort((a, b) => a[1].localeCompare(b[1]))], state.action, { "aria-label": t("col_action"), class: "ad-filter" });
  action.addEventListener("change", () => { state.action = action.value; change(); });
  const result = select([["", t("anyResult")], ...["success", "failure", "denied", "partial"].map(r => [r, t("result_" + r)])], state.result, { "aria-label": t("col_result"), class: "ad-filter" });
  result.addEventListener("change", () => { state.result = result.value; change(); });
  const from = dateField(t("fromDate"), state.from, value => { state.from = value; change(); });
  const to = dateField(t("toDate"), state.to, value => { state.to = value; change(); });
  clear(toolbar, searchBox(state.q, q => { state.q = q; change(); }, t("searchAudit")), action, result, h("div.ad-form-grid.ad-audit-dates", from, to));
  function details(event) {
    const entries = Object.entries(event.details || {});
    dialog({ title: actionLabel(event.action), iconName: "history", size: "lg", body: [definitionList([
      [t("col_time"), formatDateTime(event.createdAt)], [t("col_actor"), event.actorEmail || t("system")], [t("col_action"), event.action],
      [t("col_target"), [event.targetType, event.targetLabel].filter(Boolean).join(" · ")], [t("col_result"), resultBadge(event.result)],
      ...entries.map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]),
    ])] });
  }
  function load() {
    const reversed = Boolean(state.from && state.to && state.from > state.to);
    if (exportCsv) exportCsv.disabled = reversed;
    return loadInto(body, () => reversed ? null : orgApi(ctx.org.id, "/audit" + query({ ...filters(), page: state.page, pageSize: state.pageSize })), data => {
      if (!data) return h("p.mu-inline-error", { role: "alert" }, t("auditDateRangeOrder"));
      const { events, total } = data;
      return events.length ? [
        table([
          { label: t("col_time"), render: e => h("time", { datetime: new Date(e.createdAt).toISOString() }, formatDateTime(e.createdAt)) },
          { label: t("col_actor"), render: e => e.actorEmail || t("system") },
          { label: t("col_action"), render: e => actionLabel(e.action) },
          { label: t("col_target"), render: e => e.targetLabel || "" },
          { label: t("col_result"), render: e => resultBadge(e.result) },
          { label: "", render: e => button(t("details"), { onclick: () => details(e) }) },
        ], events, { caption: t("nav_audit") }),
        pagination({ page: state.page, pageSize: state.pageSize, total, onPage: p => { state.page = p; sync(); load(); } }),
      ] : empty("history", t("noAuditMatch"));
    }, "err_loadAudit");
  }
  await load();
}

async function accounts(page, ctx) {
  ctx.title(t("nav_accountActivity"));
  page.append(pageHeader(t("nav_accountActivity"), { subtitle: t("accountActivitySubtitle") }));
  const body = h("div.ad-page");
  page.append(body);
  await loadInto(body, () => orgApi(ctx.org.id, "/reports/accounts"), r => [
    h("div.ad-stats",
      stat("group", r.total, t("stat_totalUsers")), stat("today", r.active7, t("active7")), stat("date_range", r.active30, t("active30")), stat("calendar_month", r.active90, t("active90")),
      stat("hourglass_top", r.neverSignedIn, t("stat_pendingSetup")), stat("block", r.suspended, t("stat_suspended")), stat("verified_user", r.twoStep, t("twoStepOn"))),
    h("div.ad-grid",
      section(t("byAccountType"), bars([[t("kind_managed"), r.managed], [t("kind_personal"), r.personal]], r.total)),
      section(t("byUserType"), bars(Object.entries(r.byType).map(([type, n]) => [userTypeLabel(type), n]), r.total))),
    notice(t("activityHow")),
  ], "err_loadReport");
}

async function apps(page, ctx) {
  ctx.title(t("nav_appUsage"));
  page.append(pageHeader(t("nav_appUsage"), { subtitle: t("appUsageSubtitle") }));
  const body = h("div.ad-page");
  page.append(body);
  await loadInto(body, () => orgApi(ctx.org.id, "/reports/apps"), r => {
    const visible = ctx.catalog.apps.filter(app => !app.education || ctx.isEducation);
    return [
      h("div.ad-stats", stat("group", r.managedUsers, t("activeManaged")), stat("hard_drive", r.driveBytes === null ? t("unavailable") : formatBytes(r.driveBytes), appName("drive"))),
      section(t("whoHasAccess"), r.managedUsers ? bars(visible.map(app => [appName(app.id), r.access[app.id] || 0]), r.managedUsers) : empty("apps", t("noManagedAccounts"))),
      section(t("syncedItems"), h("p.mu-muted.ad-dialog-text", t("syncedItemsHow")),
        Object.keys(r.syncItems).length ? bars(Object.entries(r.syncItems).map(([app, n]) => [appName(app), n]), Math.max(...Object.values(r.syncItems))) : empty("sync", t("noSyncedItems"))),
      notice(t("appUsagePrivacy"), { tone: "lock" }),
    ];
  }, "err_loadReport");
}

async function security(page, ctx) {
  ctx.title(t("nav_securityActivity"));
  page.append(pageHeader(t("nav_securityActivity"), { subtitle: t("securityActivitySubtitle") }));
  const body = h("div.ad-page");
  page.append(body);
  await loadInto(body, () => orgApi(ctx.org.id, "/reports/security"), r => [
    h("p.mu-muted", t("sinceDate", { date: formatDate(r.since, { year: true }) })),
    h("div.ad-stats", stat("devices", r.activeSessions, t("activeSessions")), stat("warning", r.alerts.length, t("nav_alerts"), "#/security/alerts")),
    section(t("securityEvents"), r.events.length ? table([
      { label: t("col_action"), render: e => actionLabel(e.action) },
      { label: t("col_result"), render: e => resultBadge(e.result) },
      { label: t("count"), render: e => formatNumber(e.count) },
      { label: "", render: e => h("a.mu-btn", { href: `#/reporting/audit?action=${encodeURIComponent(e.action)}&result=${e.result}` }, h("span", t("view"))) },
    ], r.events.sort((a, b) => b.count - a.count), { caption: t("securityEvents") }) : empty("verified_user", t("noSecurityEvents"))),
    r.alerts.length ? section(t("nav_alerts"), h("div.ad-plain-list", r.alerts.map(alertView))) : null,
  ], "err_loadReport");
}
