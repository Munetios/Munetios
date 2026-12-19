// Directory: users (managed and personal), user details, groups, organizational units, and departments.
import { t, formatDate, formatDateTime, relativeTime } from "../i18n.js";
import { orgApi, query, download } from "../api.js";
import {
  h, icon, clear, button, iconButton, badge, pageHeader, section, loadInto, empty, notice, field, input, textarea, select, checkbox,
  table, pagination, searchBox, dialog, confirmAction, copyField, toastSuccess, toastError, toast, errorText, definitionList, avatar,
  hashParams, setHashParams, uid, fileInput,
} from "../ui.js";
import { roleName, userTypeLabel, statusBadge, kindBadge, deviceText } from "../labels.js";

export async function render(page, ctx, [view, id]) {
  if (view === "users" && id) return renderUser(page, ctx, id);
  if (view === "users") return renderUsers(page, ctx);
  if (view === "groups" && id) return renderGroup(page, ctx, id);
  if (view === "groups") return renderGroups(page, ctx);
  if (view === "units") return renderUnits(page, ctx);
  if (view === "departments") return renderDepartments(page, ctx);
}

/* ------------------------------------------------------------------ lookups */

// Units (with full paths), departments, grade levels, and groups, loaded once per page.
export async function lookups(ctx) {
  const [units, departments, grades, groups] = await Promise.all([
    ctx.can("ous.read") || ctx.can("users.read") ? orgApi(ctx.org.id, "/ous").then(data => data.units).catch(() => []) : [],
    ctx.can("users.read") ? orgApi(ctx.org.id, "/departments").then(data => data.items).catch(() => []) : [],
    ctx.isEducation && ctx.can("education.read") ? orgApi(ctx.org.id, "/grade-levels").then(data => data.items).catch(() => []) : [],
    ctx.can("groups.read") ? orgApi(ctx.org.id, "/groups").then(data => data.groups).catch(() => []) : [],
  ]);
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const path = unitId => { const names = []; let at = byId.get(unitId); while (at) { names.unshift(at.name); at = at.parentId ? byId.get(at.parentId) : null; } return names.join(" / "); };
  const unitOptions = units.map(unit => [unit.id, path(unit.id)]).sort((a, b) => a[1].localeCompare(b[1]));
  return { units, unitOptions, path, departments, grades, groups, root: units.find(unit => !unit.parentId) };
}
const userTypes = ctx => ctx.catalog.userTypes;

/* ------------------------------------------------------------------ users */

const SORTABLE = { name: "name", email: "email", type: "type", status: "status", lastActive: "lastActive" };

export async function renderUsers(page, ctx, { fixedType = "", titleKey = "nav_users", subtitleKey = "usersSubtitle" } = {}) {
  ctx.title(t(titleKey));
  const params = hashParams();
  const state = {
    q: params.get("q") || "", status: params.get("status") || "", kind: params.get("kind") || "", type: fixedType || params.get("type") || "",
    ouId: params.get("ouId") || "", departmentId: params.get("departmentId") || "", groupId: params.get("groupId") || "", gradeLevelId: params.get("gradeLevelId") || "",
    sort: SORTABLE[params.get("sort")] || "name", dir: params.get("dir") === "desc" ? "desc" : "asc",
    page: Math.max(1, Number(params.get("page")) || 1), pageSize: [10, 25, 50, 100].includes(Number(params.get("pageSize"))) ? Number(params.get("pageSize")) : 25,
    tab: !fixedType && params.get("tab") === "invitations" ? "invitations" : "people",
  };
  const selected = new Set();
  const look = await lookups(ctx);
  if (!page.isConnected) return;
  const actions = [];
  if (ctx.can("users.create")) {
    actions.push(button(t("addUser"), { icon: "person_add", kind: "primary", onclick: () => addUserDialog(ctx, look, fixedType, reload) }));
    actions.push(button(t("inviteUsers"), { icon: "forward_to_inbox", onclick: () => inviteDialog(ctx, look, fixedType, reload) }));
    actions.push(button(t("importCsv"), { icon: "upload_file", onclick: () => importDialog(ctx, reload) }));
  }
  if (ctx.can("data.export")) actions.push(button(t("exportCsv"), { icon: "download", onclick: () => download(ctx.org.id, "users.csv").then(() => toastSuccess(t("exportStarted"))).catch(error => toastError(error, "err_export")) }));
  page.append(pageHeader(t(titleKey), { subtitle: t(subtitleKey), actions }));

  const tabsId = uid("directory-tabs");
  const tabs = fixedType ? null : h("div.mu-tabs", { role: "tablist", "aria-label": t(titleKey), onkeydown: event => {
    const buttons = [...event.currentTarget.children];
    const active = buttons.indexOf(event.target);
    if (active < 0) return;
    let target;
    if (event.key === "Home") target = buttons[0];
    else if (event.key === "End") target = buttons.at(-1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") target = buttons[(active + 1) % buttons.length];
    if (!target) return;
    event.preventDefault();
    target.focus();
    target.click();
  } },
  ["people", "invitations"].map(tab => h("button", {
    type: "button", id: `${tabsId}-${tab}`, role: "tab", "data-mu-tab": tab,
    "aria-controls": `${tabsId}-${tab}-panel`, "aria-selected": String(state.tab === tab), tabindex: state.tab === tab ? 0 : -1,
    onclick: () => {
      if (state.tab === tab) return;
      state.tab = tab;
      setHashParams({ tab: tab === "people" ? "" : tab });
      for (const item of tabs.children) item.tabIndex = item.dataset.muTab === tab ? 0 : -1;
      draw();
    },
  }, t("tab_" + tab))));
  const panelAttrs = tab => ({
    id: `${tabsId}-${tab}-panel`, role: "tabpanel", "aria-labelledby": `${tabsId}-${tab}`, "data-mu-panel": tab,
    hidden: state.tab !== tab,
  });
  const toolbar = h("div.ad-toolbar");
  const results = h("div.ad-page");
  const invitations = tabs ? h("div.ad-page", panelAttrs("invitations")) : null;
  const bulk = h("div.ad-bulk", { hidden: true, role: "region", "aria-label": t("bulkActions") });
  const people = h("div.ad-page", tabs ? panelAttrs("people") : {}, toolbar, results, bulk);
  page.append(h("section.mu-card.ad-section", tabs, people, invitations));

  function filterSelect(key, options, label) {
    const control = select([["", label], ...options], state[key], { "aria-label": label, class: "ad-filter" });
    control.addEventListener("change", () => { state[key] = control.value; state.page = 1; sync(); load(); });
    return control;
  }
  function sync() {
    setHashParams({ q: state.q, status: state.status, kind: state.kind, type: fixedType ? "" : state.type, ouId: state.ouId, departmentId: state.departmentId, groupId: state.groupId, gradeLevelId: state.gradeLevelId,
      sort: state.sort === "name" ? "" : state.sort, dir: state.dir === "asc" ? "" : state.dir, page: state.page > 1 ? state.page : "", pageSize: state.pageSize === 25 ? "" : state.pageSize });
  }
  function drawToolbar() {
    clear(toolbar,
      searchBox(state.q, q => { state.q = q; state.page = 1; sync(); load(); }, t("searchUsers")),
      filterSelect("status", ["active", "pending", "suspended"].map(s => [s, t("status_" + s)]), t("anyStatus")),
      filterSelect("kind", ["managed", "personal"].map(k => [k, t("kind_" + k)]), t("anyAccountType")),
      fixedType ? null : filterSelect("type", userTypes(ctx).map(type => [type, userTypeLabel(type)]), t("anyUserType")),
      look.unitOptions.length > 1 ? filterSelect("ouId", look.unitOptions, t("anyUnit")) : null,
      look.departments.length ? filterSelect("departmentId", look.departments.map(d => [d.id, d.name]), t("anyDepartment")) : null,
      look.groups.length ? filterSelect("groupId", look.groups.map(g => [g.id, g.name]), t("anyGroup")) : null,
      ctx.isEducation && look.grades.length ? filterSelect("gradeLevelId", look.grades.map(g => [g.id, g.name]), t("anyGrade")) : null);
  }
  function drawBulk() {
    bulk.hidden = !selected.size;
    if (!selected.size) return;
    const run = (action, extra = {}) => bulkRun(ctx, action, [...selected], extra).then(done => { if (done) { selected.clear(); reload(); } });
    clear(bulk,
      h("span.mu-action-bar-count", t("selectedCount", { count: selected.size })),
      ctx.can("users.suspend") ? button(t("suspend"), { icon: "block", onclick: () => confirmAction({ title: t("suspendSelectedTitle", { count: selected.size }), message: t("suspendBody"), confirmLabel: t("suspend"), run: () => run("suspend") }) }) : null,
      ctx.can("users.suspend") ? button(t("reactivate"), { icon: "check_circle", onclick: () => run("reactivate") }) : null,
      ctx.can("users.sessions") ? button(t("signOutEverywhere"), { icon: "logout", onclick: () => confirmAction({ title: t("revokeSelectedTitle", { count: selected.size }), message: t("revokeBody"), confirmLabel: t("signOutEverywhere"), run: () => run("revokeSessions") }) }) : null,
      ctx.can("users.update") && look.unitOptions.length > 1 ? button(t("moveToUnit"), { icon: "drive_file_move", onclick: () => pickDialog(t("moveToUnit"), look.unitOptions, t("chooseUnit"), ouId => run("move", { ouId })) }) : null,
      ctx.can("groups.manage") && look.groups.length ? button(t("addToGroup"), { icon: "group_add", onclick: () => pickDialog(t("addToGroup"), look.groups.map(g => [g.id, g.name]), t("chooseGroup"), groupId => run("addToGroup", { groupId })) }) : null,
      ctx.can("users.delete") ? button(t("removeFromOrg"), { icon: "person_remove", kind: "danger-outline", onclick: () => confirmAction({ title: t("removeSelectedTitle", { count: selected.size }), message: t("removeBody"), confirmLabel: t("removeFromOrg"), run: () => run("remove") }) }) : null,
      h("span.ad-spacer"),
      button(t("clearSelection"), { icon: "close", onclick: () => { selected.clear(); draw(); } }));
  }

  function load() {
    selected.clear();
    drawBulk();
    return loadInto(results, () => orgApi(ctx.org.id, "/users" + query({ q: state.q, status: state.status, kind: state.kind, type: state.type, ouId: state.ouId, departmentId: state.departmentId, groupId: state.groupId, gradeLevelId: state.gradeLevelId, sort: state.sort, dir: state.dir, page: state.page, pageSize: state.pageSize })), drawPeople, "err_loadUsers");
  }
  function drawPeople({ users, total }) {
    if (!users.length) {
      return empty("person_search", state.q || state.status || state.kind || state.ouId || state.departmentId || state.groupId || state.gradeLevelId ? t("noUsersMatch") : t("noUsersYet"),
        ctx.can("users.create") ? button(t("addUser"), { icon: "person_add", kind: "primary", onclick: () => addUserDialog(ctx, look, fixedType, reload) }) : null);
    }
    const columns = [
      { label: t("col_name"), sortKey: "name", render: user => h("a.ad-person.ad-link", { href: `#/directory/users/${user.id}` }, avatar(user.displayName, user.email), h("span.ad-person-text", h("span", user.displayName || user.email), h("span", user.email))) },
      { label: t("col_type"), sortKey: "type", render: user => userTypeLabel(user.userType) },
      { label: t("col_account"), render: user => kindBadge(user.kind) },
      { label: t("col_status"), sortKey: "status", render: user => statusBadge(user.status) },
      { label: t("col_unit"), render: user => look.path(user.ouId) },
      { label: t("col_roles"), render: user => user.roles.length ? h("div.ad-tags", user.roles.map(role => badge(roleName(role)))) : "" },
      { label: t("col_lastActive"), sortKey: "lastActive", render: user => user.lastActiveAt ? h("time", { datetime: new Date(user.lastActiveAt).toISOString(), title: formatDateTime(user.lastActiveAt) }, relativeTime(user.lastActiveAt)) : t("never") },
    ];
    const pageSize = select([10, 25, 50, 100].map(n => [n, t("perPage", { count: n })]), state.pageSize, { "aria-label": t("rowsPerPage") });
    pageSize.addEventListener("change", () => { state.pageSize = Number(pageSize.value); state.page = 1; sync(); load(); });
    return [
      table(columns, users, {
        selectable: ctx.can("users.suspend") || ctx.can("users.sessions") || ctx.can("users.update") || ctx.can("groups.manage") || ctx.can("users.delete"),
        selected, onSelect: drawBulk, rowLabel: user => user.email, caption: t(titleKey),
        sort: { key: state.sort, dir: state.dir }, onSort: (key, dir) => { state.sort = key; state.dir = dir; sync(); load(); },
      }),
      h("div.ad-pager", pagination({ page: state.page, pageSize: state.pageSize, total, onPage: p => { state.page = p; sync(); load(); } }), pageSize)];
  }
  async function drawInvitations() {
    await loadInto(invitations, () => orgApi(ctx.org.id, "/invitations"), ({ invitations }) => invitations.length
      ? table([
        { label: t("col_email"), render: item => item.email },
        { label: t("col_kind"), render: item => badge(t("invite_" + item.kind)) },
        { label: t("col_type"), render: item => userTypeLabel(item.userType) },
        { label: t("col_sent"), render: item => formatDate(item.createdAt) },
        { label: t("col_expires"), render: item => formatDateTime(item.expiresAt) },
        { label: "", render: item => ctx.can("users.create") ? button(t("revoke"), { icon: "cancel", onclick: () => confirmAction({
          title: t("revokeInvitationTitle"), message: t("revokeInvitationBody", { email: item.email }), confirmLabel: t("revoke"),
          run: async () => { await orgApi(ctx.org.id, `/invitations/${item.id}/revoke`, { method: "POST", body: {} }); toastSuccess(t("invitationRevoked")); drawInvitations(); },
        }).catch(error => toastError(error, "err_revokeInvitation")) }) : "" },
      ], invitations, { caption: t("tab_invitations") })
      : empty("mark_email_read", t("noInvitations")), "err_loadInvitations");
  }
  function draw() {
    if (invitations && state.tab === "invitations") {
      clear(toolbar);
      drawInvitations();
    } else {
      drawToolbar();
      load();
    }
  }
  function reload() { draw(); }
  draw();
  const open = hashParams();
  if (open.get("add") && ctx.can("users.create")) { setHashParams({ add: "" }); addUserDialog(ctx, look, fixedType, reload); }
  if (open.get("invite") && ctx.can("users.create")) { setHashParams({ invite: "" }); inviteDialog(ctx, look, fixedType, reload); }
  if (open.get("import") && ctx.can("users.create")) { setHashParams({ import: "" }); importDialog(ctx, reload); }
}

function pickDialog(title, options, placeholder, onPick) {
  const picker = select([["", placeholder], ...options], "", { required: true });
  dialog({
    title, iconName: "checklist", submitLabel: t("apply"), body: [field(placeholder, picker)],
    async submit() { if (!picker.value) throw t("chooseOne"); await onPick(picker.value); return true; },
  });
}

async function bulkRun(ctx, action, ids, extra) {
  try {
    const { results } = await orgApi(ctx.org.id, "/users/bulk", { method: "POST", body: { action, ids, ...extra } });
    const failed = results.filter(row => row.error);
    if (!failed.length) toastSuccess(t("bulkDone", { count: results.length }));
    else toast(t("bulkPartial", { done: results.length - failed.length, failed: failed.length, reason: errorText({ code: failed[0].error }) }), "error");
    return true;
  } catch (error) {
    toastError(error, "err_bulk");
    return false;
  }
}

// Shared fields for creating or inviting people.
function placementFields(ctx, look, fixedType) {
  const type = fixedType ? null : select(userTypes(ctx).map(value => [value, userTypeLabel(value)]), userTypes(ctx)[0]);
  const unit = look.unitOptions.length > 1 ? select(look.unitOptions, look.root?.id || "") : null;
  return { type, unit, nodes: [type ? field(t("userType"), type) : null, unit ? field(t("orgUnit"), unit) : null] };
}

async function addUserDialog(ctx, look, fixedType, done) {
  // An organization domain is optional: without a verified one, new accounts use @munetios.com.
  let domains = [];
  try { domains = (await orgApi(ctx.org.id, "/domains")).domains.filter(d => d.status === "verified").sort((a, b) => (b.kind === "primary") - (a.kind === "primary")).map(d => d.domain); } catch { /* @munetios.com still works */ }
  domains = [...new Set([...domains, "munetios.com"])];
  const first = input({ autocomplete: "off", maxlength: 80, required: true });
  const last = input({ autocomplete: "off", maxlength: 80 });
  const local = input({ autocomplete: "off", spellcheck: "false", maxlength: 64, required: true, dir: "ltr" });
  const domain = select(domains.map(d => [d, "@" + d]), domains[0], { "aria-label": t("domain") });
  const title = input({ maxlength: 120 });
  const employeeId = input({ maxlength: 64 });
  const department = look.departments.length ? select([["", t("none")], ...look.departments.map(d => [d.id, d.name])], "") : null;
  const grade = ctx.isEducation && look.grades.length ? select([["", t("none")], ...look.grades.map(g => [g.id, g.name])], "") : null;
  const place = placementFields(ctx, look, fixedType);
  dialog({
    title: t("addUser"), iconName: "person_add", submitLabel: t("createAccount"), size: "lg",
    body: [
      h("p.ad-dialog-text.mu-muted", t("addUserIntro")),
      h("div.ad-form-grid",
        field(t("firstName"), first), field(t("lastName"), last),
        h("div.ad-span", field(t("emailAddress"), h("div.ad-inline-actions", local, domain), { id: local.id || (local.id = "adNewLocal") })),
        ...place.nodes, field(t("jobTitle"), title), field(t(ctx.isEducation ? "studentOrStaffId" : "employeeId"), employeeId),
        department ? field(t("department"), department) : null, grade ? field(t("gradeLevel"), grade) : null),
    ],
    async submit() {
      const email = `${local.value.trim()}@${domain.value}`.toLowerCase();
      if (!first.value.trim() || !/^[a-z0-9._+-]{1,64}$/i.test(local.value.trim())) throw t("err_invalidRequest");
      const body = { email, firstName: first.value.trim(), lastName: last.value.trim(), title: title.value.trim(), employeeId: employeeId.value.trim(),
        userType: fixedType || place.type?.value, ouId: place.unit?.value || undefined, ...(department ? { departmentId: department.value || null } : {}), ...(grade ? { gradeLevelId: grade.value || null } : {}) };
      try {
        const result = await orgApi(ctx.org.id, "/users", { method: "POST", body });
        done?.();
        setupLinkDialog(t("userCreated"), email, result, "setup");
        return true;
      } catch (error) { throw errorText(error, "err_createUser"); }
    },
  });
}

// Shows a one-time setup or reset link once. The administrator never sees or sets the password.
function setupLinkDialog(title, email, result, kind) {
  dialog({
    title, iconName: "key",
    body: [
      h("p.ad-dialog-text", t(kind === "setup" ? "setupLinkBody" : "resetLinkBody", { email, date: formatDateTime(result.expiresAt) })),
      copyField(result.setupLink, t("setupLink")),
      notice(result.emailed ? t("linkEmailed", { email }) : t("linkNotEmailed"), { tone: result.emailed ? "success" : "warning" }),
      notice(t(kind === "setup" ? "setupLinkPrivacy" : "resetLinkPrivacy"), { tone: "lock" }),
    ],
  });
}

function inviteDialog(ctx, look, fixedType, done) {
  const emails = textarea({ rows: 4, spellcheck: "false", placeholder: "name@example.com", dir: "ltr" });
  const place = placementFields(ctx, look, fixedType);
  dialog({
    title: t("inviteUsers"), iconName: "forward_to_inbox", submitLabel: t("sendInvitations"),
    body: [h("p.ad-dialog-text.mu-muted", t("inviteIntro")), field(t("emailAddresses"), emails, { help: t("emailsHelp") }), ...place.nodes],
    async submit(_form, { close }) {
      const list = [...new Set(emails.value.split(/[\s,;]+/).map(v => v.trim().toLowerCase()).filter(Boolean))];
      if (!list.length) throw t("err_invalidRequest");
      let data;
      try { data = await orgApi(ctx.org.id, "/users/invite", { method: "POST", body: { emails: list, userType: fixedType || place.type?.value, ouId: place.unit?.value || undefined } }); }
      catch (error) { throw errorText(error, "err_invite"); }
      done?.();
      close();
      dialog({
        title: t("invitationsSent"), iconName: "mark_email_read",
        body: [h("ul.ad-results", data.results.map(row => h("li" + (row.error ? ".is-error" : ".is-ok"), icon(row.error ? "error" : "check_circle"),
          h("span.ad-row-main", h("span", row.email), h("span", row.error ? errorText({ code: row.error }) : row.emailed ? t("invitationEmailed") : t("invitationNotEmailed"))),
          row.joinLink ? copyField(row.joinLink, t("joinLink")) : null))),
        notice(t("inviteKeepsPersonal"), { tone: "lock" })],
      });
      return true;
    },
  });
}

function importDialog(ctx, done) {
  const file = fileInput(t("chooseCsvFile"), ".csv,text/csv");
  dialog({
    title: t("importCsv"), iconName: "upload_file", submitLabel: t("import"), size: "lg",
    body: [h("p.ad-dialog-text", t("importIntro")), h("p.ad-mono", "email,first name,last name,user type,organizational unit,department,title,employee id,phone,mode"),
      h("p.ad-dialog-text.mu-muted", t("importModes")), file.element],
    async submit(_form, { close }) {
      const chosen = file.input.files[0];
      if (!chosen) throw t("chooseFile");
      if (chosen.size > 900_000) throw t("err_tooLarge");
      let data;
      try { data = await orgApi(ctx.org.id, "/users/import", { method: "POST", body: { csv: await chosen.text() } }); }
      catch (error) { throw errorText(error, "err_import"); }
      done?.();
      close();
      const failed = data.results.filter(row => row.error).length;
      dialog({
        title: t("importFinished"), iconName: failed ? "rule" : "task_alt", size: "lg",
        body: [h("p.ad-dialog-text", t("importSummary", { done: data.results.length - failed, failed })),
          h("ul.ad-results", data.results.map(row => h("li" + (row.error ? ".is-error" : ".is-ok"), icon(row.error ? "error" : "check_circle"),
            h("span.ad-row-main", h("span", t("csvLine", { line: row.line }), " · ", row.email || "—"),
              h("span", row.error ? errorText({ code: row.error }) : row.mode === "invite" ? t("invitationCreated") : t("managedCreated"))),
            row.setupLink ? copyField(row.setupLink, t("setupLink")) : row.joinLink ? copyField(row.joinLink, t("joinLink")) : null)))],
      });
      return true;
    },
  });
}

/* ------------------------------------------------------------------ one user */

async function renderUser(page, ctx, accountId) {
  const back = h("a.ad-back", { href: "#/directory/users" }, icon("arrow_back"), h("span", t("allUsers")));
  const body = h("div.ad-page");
  page.append(back, body);
  let look = null;
  const load = () => loadInto(body, async () => {
    look = look || await lookups(ctx);
    const [user, roles] = await Promise.all([
      orgApi(ctx.org.id, `/users/${encodeURIComponent(accountId)}`).then(data => data.user),
      ctx.can("roles.read") ? orgApi(ctx.org.id, "/roles").then(data => data.roles) : Promise.resolve([]),
    ]);
    return { user, roles };
  }, ({ user, roles }) => userView(ctx, look, user, roles, load), "err_loadUser");
  await load();
}

function userView(ctx, look, user, roles, reload) {
  ctx.title(user.displayName || user.email);
  const managed = user.kind === "managed";
  const isSelf = user.id === ctx.me.account.id;
  const header = pageHeader(user.displayName || user.email, { subtitle: user.email });
  header.querySelector(".ad-page-heading").append(h("div.ad-tags", kindBadge(user.kind), statusBadge(user.status), badge(userTypeLabel(user.userType)), user.twoStep ? badge(t("twoStepOn"), "success") : badge(t("twoStepOff"))));
  const parts = [header];
  parts.push(notice(t(managed ? "managedNotice" : "personalNotice"), { tone: "lock" }));

  // Profile and placement.
  const f = {
    firstName: input({ value: user.firstName, maxlength: 80 }), lastName: input({ value: user.lastName, maxlength: 80 }),
    title: input({ value: user.title, maxlength: 120 }), employeeId: input({ value: user.employeeId, maxlength: 64 }), phone: input({ value: user.phone, maxlength: 40, type: "tel" }),
  };
  const type = select(userTypes(ctx).map(value => [value, userTypeLabel(value)]), user.userType);
  const unit = look.unitOptions.length ? select(look.unitOptions, user.ouId) : null;
  const department = select([["", t("none")], ...look.departments.map(d => [d.id, d.name])], user.departmentId || "");
  const grade = ctx.isEducation ? select([["", t("none")], ...look.grades.map(g => [g.id, g.name])], user.gradeLevelId || "") : null;
  const canEdit = ctx.can("users.update");
  for (const control of [...Object.values(f), type, unit, department, grade].filter(Boolean)) control.disabled = !canEdit;
  const saveProfile = button(t("save"), { kind: "primary", icon: "save", onclick: async () => {
    saveProfile.disabled = true;
    try {
      await orgApi(ctx.org.id, `/users/${user.id}`, { method: "PATCH", body: {
        ...Object.fromEntries(Object.entries(f).map(([key, control]) => [key, control.value.trim()])),
        userType: type.value, ...(unit ? { ouId: unit.value } : {}), departmentId: department.value || null, ...(grade ? { gradeLevelId: grade.value || null } : {}),
      } });
      toastSuccess(t("userSaved"));
      reload();
    } catch (error) { toastError(error, "err_updateUser"); saveProfile.disabled = false; }
  } });
  parts.push(section(t("profile"),
    h("div.ad-form-grid",
      field(t("firstName"), f.firstName), field(t("lastName"), f.lastName), field(t("jobTitle"), f.title),
      field(t(ctx.isEducation ? "studentOrStaffId" : "employeeId"), f.employeeId), field(t("phone"), f.phone), field(t("userType"), type),
      unit ? field(t("orgUnit"), unit) : null, field(t("department"), department), grade ? field(t("gradeLevel"), grade) : null),
    canEdit ? h("div.ad-inline-actions", saveProfile) : null,
    definitionList([[t("joined"), formatDate(user.joinedAt, { year: true })], [t("col_lastActive"), user.lastActiveAt ? formatDateTime(user.lastActiveAt) : t("never")]])));

  // Account actions.
  const actions = [];
  const post = (path, body = {}) => orgApi(ctx.org.id, `/users/${user.id}/${path}`, { method: "POST", body });
  if (ctx.can("users.suspend") && !isSelf) {
    if (user.status === "suspended") actions.push(button(t("reactivate"), { icon: "check_circle", onclick: () => post("reactivate").then(() => { toastSuccess(t("userReactivated")); reload(); }).catch(error => toastError(error, "err_updateUser")) }));
    else if (user.status === "active") actions.push(button(t("suspend"), { icon: "block", kind: "danger-outline", onclick: () => confirmAction({
      title: t("suspendTitle", { email: user.email }), message: t(managed ? "suspendManagedBody" : "suspendPersonalBody"), confirmLabel: t("suspend"),
      run: async () => { await post("suspend"); toastSuccess(t("userSuspended")); reload(); },
    }).catch(error => toastError(error, "err_updateUser")) }));
  }
  if (managed && ctx.can("users.password") && user.status !== "suspended") actions.push(button(t(user.status === "pending" ? "newSetupLink" : "resetPassword"), { icon: "lock_reset", onclick: () => confirmAction({
    title: t(user.status === "pending" ? "newSetupLink" : "resetPasswordTitle"), message: t(user.status === "pending" ? "newSetupLinkBody" : "resetPasswordBody"), confirmLabel: t("continue"), iconName: "lock_reset",
    run: async () => { const result = await post("reset-password"); setupLinkDialog(t(user.status === "pending" ? "newSetupLink" : "resetPassword"), user.email, result, user.status === "pending" ? "setup" : "reset"); reload(); },
  }).catch(error => toastError(error, "err_resetPassword")) }));
  if (managed && ctx.can("users.sessions") && user.sessions?.length) actions.push(button(t("signOutEverywhere"), { icon: "logout", onclick: () => confirmAction({
    title: t("signOutEverywhere"), message: t("revokeUserBody", { email: user.email }), confirmLabel: t("signOutEverywhere"),
    run: async () => { const { revoked } = await post("revoke-sessions"); toastSuccess(t("sessionsRevoked", { count: revoked })); reload(); },
  }).catch(error => toastError(error, "err_revokeSessions")) }));
  if (managed && ctx.can("users.delete")) actions.push(button(t("transferFiles"), { icon: "drive_file_move", onclick: () => transferDialog(ctx, user) }));
  if (!managed && ctx.can("users.delete") && !isSelf) actions.push(button(t("removeFromOrg"), { icon: "person_remove", kind: "danger-outline", onclick: () => confirmAction({
    title: t("removeTitle", { email: user.email }), message: t("removePersonalBody"), confirmLabel: t("removeFromOrg"),
    run: async () => { await orgApi(ctx.org.id, `/users/${user.id}/membership`, { method: "DELETE" }); toastSuccess(t("userRemoved")); ctx.navigate("directory/users"); },
  }).catch(error => toastError(error, "err_removeUser")) }));
  if (managed && ctx.can("users.delete") && !isSelf) actions.push(button(t("deleteAccount"), { icon: "delete_forever", kind: "danger", onclick: () => deleteDialog(ctx, look, user) }));
  if (managed && ctx.can("apps.read")) actions.push(h("a.mu-btn", { href: `#/apps/access?scopeType=user&scopeId=${user.id}&label=${encodeURIComponent(user.email)}` }, icon("apps"), h("span", t("appAccessForUser"))));
  if (managed && ctx.can("apps.read")) actions.push(h("a.mu-btn", { href: `#/apps/policies?scopeType=user&scopeId=${user.id}&label=${encodeURIComponent(user.email)}` }, icon("policy"), h("span", t("policiesForUser"))));
  // Managed @munetios.com accounts added before mailboxes were created automatically can get one here.
  if (managed && ctx.can("users.update") && user.hasMailbox === false && user.email.endsWith("@munetios.com")) actions.push(button(t("createMailbox"), { icon: "forward_to_inbox", kind: "primary", onclick: () => confirmAction({
    title: t("createMailbox"), message: t("createMailboxBody", { email: user.email }), confirmLabel: t("createMailbox"), danger: false, iconName: "forward_to_inbox",
    run: async () => { await post("mailbox"); toastSuccess(t("mailboxCreated", { email: user.email })); reload(); },
  }).catch(error => toastError(error, "err_createMailbox")) }));
  if (actions.length) parts.push(section(t("accountActions"), h("div.ad-inline-actions", actions)));

  // Roles.
  if (ctx.can("roles.read") && roles.length) {
    const current = new Set(user.roles.map(role => role.id));
    const editable = ctx.can("roles.assign") && user.status === "active";
    const boxes = roles.map(role => {
      const box = checkbox(roleName(role), current.has(role.id), { value: role.id, disabled: !editable || (role.key === "super_admin" && !ctx.access.isSuper) });
      return h("div.ad-policy-text", box, role.description ? h("span", role.description) : role.key ? h("span", t("roleDesc_" + role.key)) : null);
    });
    const saveRoles = button(t("saveRoles"), { kind: "primary", icon: "admin_panel_settings", onclick: async () => {
      const roleIds = boxes.map(b => b.querySelector("input")).filter(box => box.checked).map(box => box.value);
      try {
        await orgApi(ctx.org.id, `/users/${user.id}/roles`, { method: "PUT", body: { roleIds } });
        toastSuccess(t("rolesSaved"));
        reload();
      } catch (error) { toastError(error, "err_updateRoles"); }
    } });
    parts.push(section(t("adminRoles"), h("p.mu-muted.ad-dialog-text", t(user.status === "active" ? "rolesIntro" : "rolesNeedActive")), h("div.ad-permissions", boxes), editable ? h("div.ad-inline-actions", saveRoles) : null));
  }

  // Groups.
  parts.push(section(t("nav_groups"), user.groups.length
    ? h("div.ad-tags", user.groups.map(group => h("a.mu-chip", { href: `#/directory/groups/${group.id}` }, icon("group"), h("span", group.name))))
    : h("p.mu-muted", t("noGroupsForUser"))));

  // Sessions (managed accounts; the person's personal sessions stay private).
  if (user.sessions) {
    parts.push(section(t("activeSessions"), !managed ? h("p.mu-muted", t("personalSessionsPrivate")) : user.sessions.length
      ? h("ul.ad-plain-list", user.sessions.map(session => h("li.ad-row", icon("devices"),
        h("span.ad-row-main", h("span", deviceText(session.device)), h("span", t("signedInAt", { time: formatDateTime(session.createdAt) }))),
        ctx.can("users.sessions") ? button(t("signOut"), { icon: "logout", onclick: () => post("revoke-sessions", { sessionId: session.id }).then(() => { toastSuccess(t("sessionsRevoked", { count: 1 })); reload(); }).catch(error => toastError(error, "err_revokeSessions")) }) : null)))
      : h("p.mu-muted", t("noSessions"))));
  }
  return parts;
}

async function memberOptions(ctx, excludeId) {
  const { users } = await orgApi(ctx.org.id, "/users" + query({ status: "active", pageSize: 100, sort: "email" }));
  return users.filter(user => user.id !== excludeId).map(user => [user.id, `${user.displayName || user.email} (${user.email})`]);
}

async function transferDialog(ctx, user) {
  let options = [];
  try { options = await memberOptions(ctx, user.id); } catch (error) { toastError(error, "err_loadUsers"); return; }
  const recipient = select([["", t("chooseRecipient")], ...options], "");
  dialog({
    title: t("transferFiles"), iconName: "drive_file_move", submitLabel: t("transfer"),
    body: [h("p.ad-dialog-text", t("transferBody", { email: user.email })), notice(t("transferLockedNote"), { tone: "lock" }), field(t("recipient"), recipient)],
    async submit() {
      if (!recipient.value) throw t("chooseRecipient");
      try {
        const result = await orgApi(ctx.org.id, `/users/${user.id}/transfer-files`, { method: "POST", body: { toAccountId: recipient.value } });
        toastSuccess(t("transferDone", { count: result.transferred, locked: result.skippedLocked }));
        return true;
      } catch (error) { throw errorText(error, "err_transfer"); }
    },
  });
}

async function deleteDialog(ctx, look, user) {
  let transferRequired = false, options = [];
  try {
    const policy = await orgApi(ctx.org.id, "/policies/drive" + query({ scopeType: "user", scopeId: user.id }));
    transferRequired = Boolean(policy.effective.transferOnRemoval);
    if (transferRequired) options = await memberOptions(ctx, user.id);
  } catch { /* the server still checks */ }
  const recipient = transferRequired ? select([["", t("chooseRecipient")], ...options], "") : null;
  const typed = input({ autocomplete: "off", spellcheck: "false", dir: "ltr" });
  dialog({
    title: t("deleteAccountTitle", { email: user.email }), iconName: "delete_forever", submitLabel: t("deleteAccount"), submitKind: "danger",
    body: [h("p.ad-dialog-text", t("deleteAccountBody")),
      transferRequired ? h("div", notice(t("deleteTransferPolicy")), field(t("recipient"), recipient)) : null,
      field(t("typeToConfirm", { text: user.email }), typed)],
    async submit() {
      if (typed.value.trim().toLowerCase() !== user.email) throw t("err_confirmationRequired");
      if (recipient && !recipient.value) throw t("chooseRecipient");
      try {
        await orgApi(ctx.org.id, `/users/${user.id}/delete`, { method: "POST", body: { confirm: user.email, ...(recipient ? { transferTo: recipient.value } : {}) } });
      } catch (error) { throw errorText(error, "err_deleteUser"); }
      toastSuccess(t("userDeleted"));
      ctx.navigate("directory/users");
      return true;
    },
  });
}

/* ------------------------------------------------------------------ groups */

async function renderGroups(page, ctx) {
  ctx.title(t("nav_groups"));
  const body = h("div.ad-page");
  let q = hashParams().get("q") || "";
  const add = () => groupDialog(ctx, null, load);
  page.append(pageHeader(t("nav_groups"), { subtitle: t("groupsSubtitle"), actions: [
    ctx.can("groups.manage") ? button(t("createGroup"), { icon: "group_add", kind: "primary", onclick: add }) : null,
    ctx.can("data.export") ? button(t("exportCsv"), { icon: "download", onclick: () => download(ctx.org.id, "groups.csv").catch(error => toastError(error, "err_export")) }) : null,
  ].filter(Boolean) }));
  const card = h("section.mu-card.ad-section", searchBox(q, value => { q = value; setHashParams({ q }); load(); }, t("searchGroups")), body);
  page.append(card);
  function load() {
    return loadInto(body, () => orgApi(ctx.org.id, "/groups" + query({ q })), ({ groups }) => groups.length ? table([
      { label: t("col_name"), render: group => h("a.ad-link", { href: `#/directory/groups/${group.id}` }, group.name) },
      { label: t("col_groupEmail"), render: group => group.email || "" },
      { label: t("col_members"), render: group => String(group.members) },
      { label: t("col_description"), render: group => group.description },
    ], groups, { caption: t("nav_groups") }) : empty("group", q ? t("noGroupsMatch") : t("noGroupsYet"), ctx.can("groups.manage") && !q ? button(t("createGroup"), { icon: "group_add", kind: "primary", onclick: add }) : null), "err_loadGroups");
  }
  await load();
  if (page.isConnected && hashParams().get("add") && ctx.can("groups.manage")) { setHashParams({ add: "" }); add(); }
}

function groupDialog(ctx, group, done) {
  const name = input({ value: group?.name || "", maxlength: 120, required: true });
  const email = input({ value: group?.email || "", type: "email", maxlength: 254, dir: "ltr", spellcheck: "false" });
  const description = textarea({ rows: 3, maxlength: 500 });
  description.value = group?.description || "";
  dialog({
    title: t(group ? "editGroup" : "createGroup"), iconName: "group", submitLabel: t(group ? "save" : "create"),
    body: [field(t("groupName"), name), field(t("groupEmail"), email, { help: t("groupEmailHelp") }), field(t("description"), description)],
    async submit() {
      const body = { name: name.value.trim(), email: email.value.trim() || null, description: description.value.trim() };
      if (!body.name) throw t("err_invalidRequest");
      try {
        if (group) await orgApi(ctx.org.id, `/groups/${group.id}`, { method: "PATCH", body });
        else await orgApi(ctx.org.id, "/groups", { method: "POST", body });
      } catch (error) { throw errorText(error, group ? "err_updateGroup" : "err_createGroup"); }
      toastSuccess(t(group ? "groupSaved" : "groupCreated"));
      done?.();
      return true;
    },
  });
}

async function renderGroup(page, ctx, groupId) {
  const body = h("div.ad-page");
  page.append(h("a.ad-back", { href: "#/directory/groups" }, icon("arrow_back"), h("span", t("allGroups"))), body);
  const load = () => loadInto(body, () => orgApi(ctx.org.id, `/groups/${encodeURIComponent(groupId)}/members`), ({ group, members }) => {
    ctx.title(group.name);
    const manage = ctx.can("groups.manage");
    const header = pageHeader(group.name, { subtitle: group.email || t("noGroupEmail"), actions: manage ? [
      button(t("addMembers"), { icon: "person_add", kind: "primary", onclick: () => addMembersDialog(ctx, group, load) }),
      button(t("edit"), { icon: "edit", onclick: () => groupDialog(ctx, group, load) }),
      button(t("delete"), { icon: "delete", kind: "danger-outline", onclick: () => confirmAction({
        title: t("deleteGroupTitle", { name: group.name }), message: t("deleteGroupBody"), confirmLabel: t("delete"),
        run: async () => { await orgApi(ctx.org.id, `/groups/${group.id}`, { method: "DELETE" }); toastSuccess(t("groupDeleted")); ctx.navigate("directory/groups"); },
      }).catch(error => toastError(error, "err_deleteGroup")) }),
    ] : [] });
    const parts = [header];
    if (group.description) parts.push(h("p.mu-muted", group.description));
    if (group.email) parts.push(notice(t("groupEmailDelivery")));
    parts.push(section(t("membersCount", { count: members.length }), members.length ? table([
      { label: t("col_name"), render: m => h("a.ad-person.ad-link", { href: `#/directory/users/${m.id}` }, avatar(m.name, m.email), h("span.ad-person-text", h("span", m.name || m.email), h("span", m.email))) },
      { label: t("col_groupRole"), render: m => {
        if (!manage) return t("groupRole_" + m.role);
        const role = select(["member", "manager"].map(r => [r, t("groupRole_" + r)]), m.role, { "aria-label": t("col_groupRole") });
        role.addEventListener("change", () => orgApi(ctx.org.id, `/groups/${group.id}/members/${m.id}`, { method: "PATCH", body: { role: role.value } }).then(() => toastSuccess(t("memberUpdated"))).catch(error => toastError(error, "err_updateGroup")));
        return role;
      } },
      { label: t("col_status"), render: m => statusBadge(m.status) },
      { label: "", render: m => manage ? iconButton("person_remove", t("removeMember"), () => orgApi(ctx.org.id, `/groups/${group.id}/members/${m.id}`, { method: "DELETE" }).then(() => { toastSuccess(t("memberRemoved")); load(); }).catch(error => toastError(error, "err_updateGroup"))) : "" },
    ], members, { caption: group.name }) : empty("group", t("noMembers"))));
    if (ctx.can("apps.read")) parts.push(h("div.ad-inline-actions", h("a.mu-btn", { href: `#/apps/access?scopeType=group&scopeId=${group.id}` }, icon("apps"), h("span", t("appAccessForGroup"))),
      h("a.mu-btn", { href: `#/apps/policies?scopeType=group&scopeId=${group.id}&label=${encodeURIComponent(group.name)}` }, icon("policy"), h("span", t("policiesForGroup")))));
    return parts;
  }, "err_loadGroups");
  await load();
}

function addMembersDialog(ctx, group, done) {
  const emails = textarea({ rows: 4, spellcheck: "false", dir: "ltr", placeholder: "name@example.com" });
  const role = select(["member", "manager"].map(r => [r, t("groupRole_" + r)]), "member");
  dialog({
    title: t("addMembers"), iconName: "person_add", submitLabel: t("add"),
    body: [field(t("emailAddresses"), emails, { help: t("membersHelp") }), field(t("col_groupRole"), role)],
    async submit() {
      const list = [...new Set(emails.value.split(/[\s,;]+/).map(v => v.trim().toLowerCase()).filter(Boolean))];
      if (!list.length) throw t("err_invalidRequest");
      let data;
      try { data = await orgApi(ctx.org.id, `/groups/${group.id}/members`, { method: "POST", body: { emails: list, role: role.value } }); }
      catch (error) { throw errorText(error, "err_updateGroup"); }
      const failed = data.results.filter(row => row.error);
      if (failed.length) toast(t("membersPartial", { failed: failed.map(row => row.email).join(", ") }), "error");
      else toastSuccess(t("membersAdded", { count: data.results.length }));
      done?.();
      return true;
    },
  });
}

/* ------------------------------------------------------------------ organizational units */

async function renderUnits(page, ctx) {
  ctx.title(t("nav_units"));
  const body = h("div");
  page.append(pageHeader(t("nav_units"), { subtitle: t("unitsSubtitle") }), h("section.mu-card.ad-section", body));
  const manage = ctx.can("ous.manage");
  const load = () => loadInto(body, () => orgApi(ctx.org.id, "/ous"), ({ units }) => {
    const children = parentId => units.filter(unit => (unit.parentId || null) === parentId).sort((a, b) => a.name.localeCompare(b.name));
    const byId = new Map(units.map(unit => [unit.id, unit]));
    const path = id => { const names = []; let at = byId.get(id); while (at) { names.unshift(at.name); at = at.parentId ? byId.get(at.parentId) : null; } return names.join(" / "); };
    const node = unit => h("li",
      h("div.ad-row",
        icon(unit.parentId ? "account_tree" : "domain"),
        h("span.ad-row-main", h("span", unit.name), h("span", [t("membersCount", { count: unit.members }), unit.description].filter(Boolean).join(" · "))),
        h("a.mu-icon-btn", { href: `#/directory/users?ouId=${unit.id}`, "aria-label": t("viewMembers"), title: t("viewMembers") }, icon("group")),
        unit.parentId && ctx.can("apps.read") ? h("a.mu-icon-btn", { href: `#/apps/policies?scopeType=ou&scopeId=${unit.id}&label=${encodeURIComponent(path(unit.id))}`, "aria-label": t("policiesForUnit"), title: t("policiesForUnit") }, icon("policy")) : null,
        manage ? iconButton("add", t("addChildUnit"), () => unitDialog(ctx, null, unit, units, path, load)) : null,
        manage && unit.parentId ? iconButton("edit", t("editUnit"), () => unitDialog(ctx, unit, byId.get(unit.parentId), units, path, load)) : null,
        manage && unit.parentId ? iconButton("delete", t("deleteUnit"), () => confirmAction({
          title: t("deleteUnitTitle", { name: unit.name }), message: t("deleteUnitBody"), confirmLabel: t("delete"),
          run: async () => { await orgApi(ctx.org.id, `/ous/${unit.id}`, { method: "DELETE" }); toastSuccess(t("unitDeleted")); load(); },
        }).catch(error => toastError(error, "err_deleteUnit"))) : null),
      children(unit.id).length ? h("ul.ad-tree", children(unit.id).map(node)) : null);
    return [h("p.mu-muted.ad-dialog-text", t("unitsInheritance")), h("ul.ad-tree", children(null).map(node))];
  }, "err_loadUnits");
  await load();
}

function unitDialog(ctx, unit, parent, units, path, done) {
  const name = input({ value: unit?.name || "", maxlength: 120, required: true });
  const description = textarea({ rows: 2, maxlength: 500 });
  description.value = unit?.description || "";
  // A unit can't move under itself or its own sub-units.
  const blocked = new Set();
  if (unit) { const walk = id => { blocked.add(id); units.filter(u => u.parentId === id).forEach(u => walk(u.id)); }; walk(unit.id); }
  const parentPicker = unit ? select(units.filter(u => !blocked.has(u.id)).map(u => [u.id, path(u.id)]).sort((a, b) => a[1].localeCompare(b[1])), parent.id) : null;
  dialog({
    title: t(unit ? "editUnit" : "addChildUnit"), iconName: "account_tree", submitLabel: t(unit ? "save" : "create"),
    body: [unit ? null : h("p.ad-dialog-text.mu-muted", t("childOf", { name: path(parent.id) })), field(t("unitName"), name, { help: t("unitNameHelp") }), field(t("description"), description), parentPicker ? field(t("parentUnit"), parentPicker) : null],
    async submit() {
      const body = { name: name.value.trim(), description: description.value.trim() };
      if (!body.name || body.name.includes("/")) throw t("unitNameHelp");
      try {
        if (unit) await orgApi(ctx.org.id, `/ous/${unit.id}`, { method: "PATCH", body: { ...body, parentId: parentPicker.value } });
        else await orgApi(ctx.org.id, "/ous", { method: "POST", body: { ...body, parentId: parent.id } });
      } catch (error) { throw errorText(error, "err_saveUnit"); }
      toastSuccess(t("unitSaved"));
      done?.();
      return true;
    },
  });
}

/* ------------------------------------------------------------------ departments (and grade levels) */

export async function renderCollection(page, ctx, { path, titleKey, subtitleKey, permission, iconName, filterKey, positions = false }) {
  ctx.title(t(titleKey));
  const body = h("div");
  const manage = ctx.can(permission);
  const add = () => itemDialog(null);
  page.append(pageHeader(t(titleKey), { subtitle: t(subtitleKey), actions: manage ? [button(t("add"), { icon: "add", kind: "primary", onclick: add })] : [] }), h("section.mu-card.ad-section", body));
  function itemDialog(item) {
    const name = input({ value: item?.name || "", maxlength: positions ? 80 : 120, required: true });
    const description = positions ? null : textarea({ rows: 2, maxlength: 500 });
    if (description) description.value = item?.description || "";
    dialog({
      title: t(item ? "edit" : "add"), iconName, submitLabel: t(item ? "save" : "create"),
      body: [field(t("col_name"), name), description ? field(t("description"), description) : null],
      async submit() {
        const body = { name: name.value.trim(), ...(description ? { description: description.value.trim() } : {}) };
        if (!body.name) throw t("err_invalidRequest");
        try {
          if (item) await orgApi(ctx.org.id, `/${path}/${item.id}`, { method: "PATCH", body });
          else await orgApi(ctx.org.id, `/${path}`, { method: "POST", body });
        } catch (error) { throw errorText(error, "err_save"); }
        toastSuccess(t("saved"));
        load();
        return true;
      },
    });
  }
  const move = (item, items, delta) => {
    const index = items.indexOf(item);
    const other = items[index + delta];
    if (!other) return;
    Promise.all([
      orgApi(ctx.org.id, `/${path}/${item.id}`, { method: "PATCH", body: { position: index + delta } }),
      orgApi(ctx.org.id, `/${path}/${other.id}`, { method: "PATCH", body: { position: index } }),
    ]).then(load).catch(error => toastError(error, "err_save"));
  };
  const load = () => loadInto(body, () => orgApi(ctx.org.id, `/${path}`), ({ items }) => items.length ? h("ul.ad-plain-list", items.map((item, index) => h("li.ad-row",
    icon(iconName),
    h("span.ad-row-main", h("span", item.name), h("span", [t("membersCount", { count: item.members }), item.description].filter(Boolean).join(" · "))),
    h("a.mu-icon-btn", { href: `#/directory/users?${filterKey}=${item.id}`, "aria-label": t("viewMembers"), title: t("viewMembers") }, icon("group")),
    manage && positions ? iconButton("arrow_upward", t("moveUp"), () => move(item, items, -1), { disabled: index === 0 }) : null,
    manage && positions ? iconButton("arrow_downward", t("moveDown"), () => move(item, items, 1), { disabled: index === items.length - 1 }) : null,
    manage ? iconButton("edit", t("edit"), () => itemDialog(item)) : null,
    manage ? iconButton("delete", t("delete"), () => confirmAction({
      title: t("deleteItemTitle", { name: item.name }), message: t("deleteItemBody"), confirmLabel: t("delete"),
      run: async () => { await orgApi(ctx.org.id, `/${path}/${item.id}`, { method: "DELETE" }); toastSuccess(t("deleted")); load(); },
    }).catch(error => toastError(error, "err_delete"))) : null)))
    : empty(iconName, t("nothingYet"), manage ? button(t("add"), { icon: "add", kind: "primary", onclick: add }) : null), "err_loadPage");
  await load();
}

function renderDepartments(page, ctx) {
  return renderCollection(page, ctx, { path: "departments", titleKey: "nav_departments", subtitleKey: "departmentsSubtitle", permission: "departments.manage", iconName: "corporate_fare", filterKey: "departmentId" });
}
