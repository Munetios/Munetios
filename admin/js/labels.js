// Display names and badges shared across Admin Console pages.
import { t, has } from "./i18n.js";
import { h, icon, badge } from "./ui.js";

// Product names stay in English in every language.
export const APP_NAMES = {
  mail: "Munetios Mail", drive: "Munetios Drive", omniwrite: "Munetios OmniWrite", sheets: "Munetios Sheets", calendar: "Munetios Calendar",
  supanotes: "SupaNotes", tasks: "Munetios Tasks", meet: "Munetios Meet", classroom: "Munetios Classroom", webfilter: "Munetios WebFilter",
  search: "Munetios Search", photos: "Munetios Photos", supervidplayer: "SuperVidPlayer",
};
export const APP_ICONS = {
  mail: "mail", drive: "hard_drive", omniwrite: "description", sheets: "table_chart", calendar: "calendar_month", supanotes: "sticky_note_2",
  tasks: "task_alt", meet: "videocam", classroom: "school", webfilter: "filter_alt", search: "search", photos: "photo_library", supervidplayer: "smart_display",
};
export const appName = id => APP_NAMES[id] || id;

export function actionLabel(action) {
  const key = "act_" + String(action || "").replace(/\./g, "_");
  return has(key) ? t(key) : action;
}
export function roleName(role) {
  if (role?.key && has("role_" + role.key)) return t("role_" + role.key);
  return role?.name || "";
}
export const userTypeLabel = type => (has("type_" + type) ? t("type_" + type) : type);
export const platformLabel = platform => (has("platform_" + platform) ? t("platform_" + platform) : platform);

export function statusBadge(status) {
  const tone = { active: "success", suspended: "danger", pending: "warning", retired: "", verified: "success" }[status] ?? "";
  return badge(t("status_" + status), tone);
}
export function resultBadge(result) {
  const tone = { success: "success", failure: "danger", denied: "danger", partial: "warning" }[result] ?? "";
  return badge(t("result_" + result), tone);
}
export const kindBadge = kind => badge(t("kind_" + kind), kind === "managed" ? "" : "warning");

// Devices store "Browser|Operating system" labels for sessions.
export function deviceText(device) {
  const [browser, system] = String(device || "").split("|");
  return [browser, system].filter(value => value && value !== "Unknown").join(" · ") || t("unknownDevice");
}

export function alertView(alert) {
  return h("div.ad-row.ad-alert-" + alert.severity,
    h("span.mu-icon-circle" + (alert.severity === "high" ? ".mu-icon-circle-danger" : alert.severity === "medium" ? ".mu-icon-circle-warning" : ""), icon(alert.severity === "low" ? "info" : "warning")),
    h("span.ad-row-main", h("span", t("alert_" + alert.id, { count: alert.count })), h("span", t("severity_" + alert.severity))),
    alert.route ? h("a.mu-btn", { href: "#/" + alert.route }, h("span", t("review"))) : null);
}
