// Devices: the organization's device inventory, device policies, and browser management (WebFilter-managed browsers).
import { t, formatDate, relativeTime, formatDateTime } from "../i18n.js";
import { orgApi, query, download } from "../api.js";
import { h, icon, clear, button, iconButton, pageHeader, loadInto, empty, field, input, textarea, select, table, pagination, searchBox, dialog, confirmAction, toastSuccess, toastError, errorText, badge, hashParams, setHashParams } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { platformLabel, statusBadge } from "../labels.js";
import { lookups } from "./directory.js";

const PLATFORMS = ["windows", "macos", "chromeos", "linux", "ios", "ipados", "android", "other"];

export async function render(page, ctx, [view]) {
  if (view === "managed") return renderManaged(page, ctx);
  if (view === "policies") {
    ctx.title(t("nav_devicePolicies"));
    page.append(pageHeader(t("nav_devicePolicies"), { subtitle: t("devicePoliciesSubtitle") }));
    return renderPolicy(page, ctx, "devices", { description: t("devicePolicyHow") });
  }
  if (view === "browsers") {
    const { renderBrowsers } = await import("./webfilter.js");
    return renderBrowsers(page, ctx, "nav_browserManagement");
  }
}

async function renderManaged(page, ctx) {
  ctx.title(t("nav_managedDevices"));
  const params = hashParams();
  const state = { q: params.get("q") || "", status: params.get("status") || "", source: params.get("source") || "", page: Math.max(1, Number(params.get("page")) || 1), pageSize: 25 };
  const look = await lookups(ctx);
  let staleDays = 30;
  try { staleDays = (await orgApi(ctx.org.id, "/policies/devices")).effective.staleAfterDays; } catch { /* default */ }
  const manage = ctx.can("devices.manage");
  page.append(pageHeader(t("nav_managedDevices"), { subtitle: t("devicesSubtitle"), actions: [
    manage ? button(t("addDevice"), { icon: "add", kind: "primary", onclick: () => deviceDialog(null) }) : null,
    ctx.can("data.export") ? button(t("exportCsv"), { icon: "download", onclick: () => download(ctx.org.id, "devices.csv").catch(error => toastError(error, "err_export")) }) : null,
  ].filter(Boolean) }));
  const toolbar = h("div.ad-toolbar");
  const body = h("div.ad-page");
  page.append(h("section.mu-card.ad-section", toolbar, body));
  const sync = () => setHashParams({ q: state.q, status: state.status, source: state.source, page: state.page > 1 ? state.page : "" });
  const filter = (key, options, label) => {
    const control = select([["", label], ...options], state[key], { "aria-label": label, class: "ad-filter" });
    control.addEventListener("change", () => { state[key] = control.value; state.page = 1; sync(); load(); });
    return control;
  };
  clear(toolbar,
    searchBox(state.q, q => { state.q = q; state.page = 1; sync(); load(); }, t("searchDevices")),
    filter("status", [["active", t("status_active")], ["retired", t("status_retired")]], t("anyStatus")),
    filter("source", [["manual", t("source_manual")], ["webfilter", t("source_webfilter")]], t("anySource")));

  function deviceDialog(device) {
    const name = input({ value: device?.name || "", maxlength: 120, required: true });
    const platform = select(PLATFORMS.map(p => [p, platformLabel(p)]), device?.platform || "windows");
    const serial = input({ value: device?.serial || "", maxlength: 120, dir: "ltr" });
    const assetTag = input({ value: device?.assetTag || "", maxlength: 120, dir: "ltr" });
    const unit = select(look.unitOptions, device?.ouId || look.root?.id || "");
    const assignee = input({ value: device?.assignedEmail || "", type: "email", maxlength: 254, dir: "ltr", placeholder: t("assignByEmail") });
    const notes = textarea({ rows: 2, maxlength: 500 });
    notes.value = device?.notes || "";
    dialog({
      title: t(device ? "editDevice" : "addDevice"), iconName: "devices", submitLabel: t(device ? "save" : "add"), size: "lg",
      body: [h("div.ad-form-grid", field(t("deviceName"), name), field(t("platform"), platform), field(t("serialNumber"), serial), field(t("assetTag"), assetTag),
        field(t("orgUnit"), unit), field(t("assignedTo"), assignee, { help: t("assignHelp") }), h("div.ad-span", field(t("notes"), notes)))],
      async submit() {
        let assignedAccountId = null;
        const email = assignee.value.trim().toLowerCase();
        if (email) {
          const { users } = await orgApi(ctx.org.id, "/users" + query({ q: email, pageSize: 10 }));
          const match = users.find(user => user.email === email);
          if (!match) throw t("err_notMember");
          assignedAccountId = match.id;
        }
        const body = { name: name.value.trim(), platform: platform.value, serial: serial.value.trim(), assetTag: assetTag.value.trim(), ouId: unit.value, notes: notes.value.trim(), assignedAccountId };
        if (!body.name) throw t("err_invalidRequest");
        try {
          if (device) await orgApi(ctx.org.id, `/devices/${device.id}`, { method: "PATCH", body });
          else await orgApi(ctx.org.id, "/devices", { method: "POST", body });
        } catch (error) { throw errorText(error, "err_saveDevice"); }
        toastSuccess(t("deviceSaved"));
        load();
        return true;
      },
    });
  }

  function load() {
    return loadInto(body, () => orgApi(ctx.org.id, "/devices" + query({ q: state.q, status: state.status, source: state.source, page: state.page, pageSize: state.pageSize })), ({ devices, total }) => {
      if (!devices.length) return empty("devices", state.q || state.status || state.source ? t("noDevicesMatch") : t("noDevicesYet"), manage && !state.q ? button(t("addDevice"), { icon: "add", kind: "primary", onclick: () => deviceDialog(null) }) : null);
      const staleBefore = Date.now() - staleDays * 86400000;
      return [table([
        { label: t("deviceName"), render: d => h("span.ad-row-main", h("span", d.name), h("span", platformLabel(d.platform))) },
        { label: t("serialAsset"), render: d => [d.serial, d.assetTag].filter(Boolean).join(" · ") },
        { label: t("assignedTo"), render: d => d.assignedEmail || "" },
        { label: t("orgUnit"), render: d => look.path(d.ouId) },
        { label: t("col_status"), render: d => h("div.ad-tags", statusBadge(d.status), d.source === "webfilter" ? badge(t("source_webfilter")) : null,
          d.status === "active" && d.lastSeenAt && d.lastSeenAt < staleBefore ? badge(t("stale"), "warning") : null) },
        { label: t("lastSeen"), render: d => d.lastSeenAt ? h("time", { title: formatDateTime(d.lastSeenAt) }, relativeTime(d.lastSeenAt)) : t("enrolledOn", { date: formatDate(d.enrolledAt) }) },
        { label: "", render: d => manage ? h("div.ad-inline-actions",
          iconButton("edit", t("editDevice"), () => deviceDialog(d)),
          d.status === "active"
            ? iconButton("inventory_2", t("retire"), () => orgApi(ctx.org.id, `/devices/${d.id}/retire`, { method: "POST", body: {} }).then(() => { toastSuccess(t("deviceRetired")); load(); }).catch(error => toastError(error, "err_saveDevice")))
            : iconButton("restore", t("restore"), () => orgApi(ctx.org.id, `/devices/${d.id}/restore`, { method: "POST", body: {} }).then(() => { toastSuccess(t("deviceRestored")); load(); }).catch(error => toastError(error, "err_saveDevice"))),
          iconButton("delete", t("delete"), () => confirmAction({
            title: t("deleteDeviceTitle", { name: d.name }), message: t("deleteDeviceBody"), confirmLabel: t("delete"),
            run: async () => { await orgApi(ctx.org.id, `/devices/${d.id}`, { method: "DELETE" }); toastSuccess(t("deviceDeleted")); load(); },
          }).catch(error => toastError(error, "err_saveDevice")))) : "" },
      ], devices, { caption: t("nav_managedDevices") }),
      pagination({ page: state.page, pageSize: state.pageSize, total, onPage: p => { state.page = p; sync(); load(); } })];
    }, "err_loadDevices");
  }
  await load();
  if (page.isConnected && manage && hashParams().get("add")) { setHashParams({ add: "" }); deviceDialog(null); }
}
