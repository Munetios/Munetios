// Data and privacy: sharing policies, audit log retention, storage use, and CSV exports.
import { t, formatBytes } from "../i18n.js";
import { orgApi, query, download } from "../api.js";
import { h, icon, button, pageHeader, section, loadInto, empty, notice, table, pagination, stat, toastSuccess, toastError } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { appName } from "../labels.js";

export async function render(page, ctx, [view]) {
  const views = { sharing, retention, storage, exports };
  return views[view]?.(page, ctx);
}

async function sharing(page, ctx) {
  ctx.title(t("nav_sharing"));
  page.append(pageHeader(t("nav_sharing"), { subtitle: t("sharingSubtitle") }));
  await renderPolicy(page, ctx, "drive", { title: appName("drive"), fields: ["externalSharing", "publicLinks"], description: t("driveSharingHow") });
  await renderPolicy(page, ctx, "docs", { title: t("policy_docs"), description: t("docsSharingHow") });
  page.append(notice(t("sharingPrivacy"), { tone: "lock" }));
}

async function retention(page, ctx) {
  ctx.title(t("nav_retention"));
  page.append(pageHeader(t("nav_retention"), { subtitle: t("retentionSubtitle") }));
  await renderPolicy(page, ctx, "retention", { description: t("retentionHow") });
  page.append(notice(t("retentionScope")));
}

async function storage(page, ctx) {
  ctx.title(t("nav_storage"));
  page.append(pageHeader(t("nav_storage"), { subtitle: t("storageSubtitle") }));
  const body = h("div.ad-page");
  let pageNumber = 1;
  page.append(body);
  const load = () => loadInto(body, () => orgApi(ctx.org.id, "/storage" + query({ page: pageNumber, pageSize: 25 })), data => [
    h("div.ad-stats",
      stat("group", data.total, t("managedAccounts")),
      stat("sync", formatBytes(data.totals.syncBytes), t("syncStorage")),
      stat("hard_drive", data.driveAvailable ? formatBytes(data.totals.driveBytes) : t("unavailable"), appName("drive"))),
    data.driveAvailable ? null : notice(t("driveUsageUnavailable"), { tone: "warning" }),
    section(t("storageByPerson"), data.people.length ? [
      table([
        { label: t("col_user"), render: p => h("a.ad-link", { href: `#/directory/users/${p.id}` }, p.email) },
        { label: t("syncStorage"), render: p => formatBytes(p.syncBytes) },
        { label: appName("drive"), render: p => data.driveAvailable ? formatBytes(p.driveBytes) : "" },
        { label: t("total"), render: p => formatBytes(p.syncBytes + p.driveBytes) },
      ], data.people, { caption: t("storageByPerson") }),
      pagination({ page: pageNumber, pageSize: 25, total: data.total, onPage: p => { pageNumber = p; load(); } }),
    ] : empty("cloud", t("noManagedAccounts"))),
    notice(t("storagePrivacy"), { tone: "lock" }),
  ], "err_loadStorage");
  await load();
}

async function exports(page, ctx) {
  ctx.title(t("nav_exports"));
  page.append(pageHeader(t("nav_exports"), { subtitle: t("exportsSubtitle") }));
  const items = [
    ["users.csv", "group", "export_users", true],
    ["groups.csv", "groups", "export_groups", true],
    ["devices.csv", "devices", "export_devices", true],
    ["audit.csv", "history", "export_audit", ctx.can("audit.read")],
  ].filter(([, , , allowed]) => allowed);
  page.append(section(null, h("ul.ad-plain-list", items.map(([file, iconName, key]) => h("li.ad-row",
    h("span.mu-icon-circle", icon(iconName)),
    h("span.ad-row-main", h("span", t(key)), h("span", t(key + "_desc"))),
    button(t("download"), { icon: "download", onclick: () => download(ctx.org.id, file).then(() => toastSuccess(t("exportStarted"))).catch(error => toastError(error, "err_export")) }))))),
  notice(t("exportsPrivacy"), { tone: "lock" }));
}
