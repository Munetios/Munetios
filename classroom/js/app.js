// Munetios Classroom: app shell, routing, dashboard, sidebar, notifications, to-do, review, calendar, settings, and schools.
import { setLanguage, t, translateDom, formatDate, formatTime, formatDateTime, dueText, relativeTime, languages, currentLocale, setHourCycle, currentHourCycle, formatMonth } from "./i18n.js";
import { api, setAccount, request } from "./api.js";
import { esc, icon, el, enhance, toast, errorText, dialog, confirmDialog, busy, loading, empty, errorState, menu, copy, avatar } from "./ui.js";
import { calendarSyncUrl, calendarFeedUrl, prepareDriveKeys, syncClassAccess } from "./integrations.js";
import { renderClass } from "./class.js";

export const BANNERS = ["waves", "aurora", "grid", "peaks", "bloom", "orbit", "paper", "circuit"];
export const COLORS = ["#8f5cff", "#6d4aff", "#c04cff", "#e0559c", "#ef6a4c", "#e09a1f", "#2fa36b", "#1f9bb4", "#3b7bea", "#5b6478"];
export const KIND_ICONS = { assignment: "assignment", quiz: "quiz", question: "help", material: "book_2", project: "folder_special", ungraded: "assignment_turned_in", announcement: "campaign" };
export const STATUS_BADGES = { assigned: "", missing: "mu-badge-danger", turned_in: "mu-badge-success", late: "mu-badge-warning", returned: "", graded: "mu-badge-success", draft: "mu-badge-warning", scheduled: "" };
const STATUS_ICONS = { assigned: "pending", missing: "error", turned_in: "check_circle", late: "schedule", returned: "assignment_return", graded: "grading", draft: "edit_note", scheduled: "schedule_send" };
export const statusBadge = status => `<span class="mu-badge ${STATUS_BADGES[status] || ""}">${icon(STATUS_ICONS[status] || "circle")}${esc(t("status_" + status))}</span>`;

export const state = { account: null, profile: null, schools: [], invites: [], canCreate: false, dashboard: null, unread: 0, view: localStorage.getItem("munetios-classroom-view") === "list" ? "list" : "grid" };
const main = () => document.getElementById("crMain");

/* ------------------------------------------------------------ start */
async function start() {
  await setLanguage();
  translateDom(document);
  try {
    const boot = await api.get("/bootstrap");
    Object.assign(state, { account: boot.account, profile: boot.profile, schools: boot.schools, invites: boot.invites, canCreate: boot.canCreate, unread: boot.unreadNotifications });
    setAccount(boot.account.id);
  } catch (error) {
    if (error.code === "signedOut") return signedOut();
    return fatal(error);
  }
  document.getElementById("crActions").hidden = false;
  // Teachers can only share encrypted Drive files with people who have a Drive encryption key; make sure this account has one.
  prepareDriveKeys();
  updateBell();
  bindShell();
  addEventListener("hashchange", route);
  addEventListener("online", () => toast.success(t("backOnline"), { icon: "wifi" }));
  addEventListener("offline", () => toast.warning(t("errOffline"), { icon: "wifi_off" }));
  if (!state.profile) return chooseRole();
  await refreshDashboard(false);
  route();
  setInterval(pollNotifications, 60000);
}

// Signed out: visitors who never signed in see the public overview; people whose session ended can sign in again here.
async function signedOut() {
  const session = await request("GET", "/api/auth/session").catch(() => null);
  if (!session?.sessionRevoked) { location.replace("/classroom/overview" + (location.hash ? "?continue=" + encodeURIComponent("/classroom/" + location.hash) : "")); return; }
  setRoleScreen(true);
  main().innerHTML = `<section class="mu-panel mu-glass cr-signed-out">${empty("account_circle", t("signedOutTitle"), t("signedOutText"),
    `<a class="mu-btn mu-btn-primary" href="/signin?continue=${encodeURIComponent("/classroom/" + location.hash)}">${icon("login")}${esc(t("signIn"))}</a>`)}</section>`;
}
function fatal(error) {
  main().innerHTML = "";
  errorState(main(), error.code === "offline" ? t("errOffline") : t("errLoadClassrooms"), () => location.reload());
}

function setRoleScreen(on) {
  document.getElementById("crSidebar").hidden = on;
  document.getElementById("crMenu").hidden = on;
  document.body.classList.toggle("cr-no-sidebar", on);
}
function chooseRole() {
  setRoleScreen(true);
  main().innerHTML = `<section class="cr-role mu-panel mu-glass" aria-labelledby="roleTitle">
    <h1 id="roleTitle" class="mu-h-display">${esc(t("roleTitle"))}</h1><p class="mu-muted">${esc(t("roleText"))}</p>
    <div class="cr-role-options">
      <button type="button" class="mu-action-card is-primary" data-role="teacher"><span class="mu-icon-circle">${icon("co_present")}</span><span><span class="mu-action-card-title">${esc(t("roleTeacher"))}</span><span class="mu-action-card-desc">${esc(t("roleTeacherText"))}</span></span></button>
      <button type="button" class="mu-action-card" data-role="student"><span class="mu-icon-circle">${icon("backpack")}</span><span><span class="mu-action-card-title">${esc(t("roleStudent"))}</span><span class="mu-action-card-desc">${esc(t("roleStudentText"))}</span></span></button>
    </div></section>`;
  main().querySelectorAll("[data-role]").forEach(button => button.addEventListener("click", () => busy(button, async () => {
    try {
      const result = await api.put("/profile", { role: button.dataset.role });
      state.profile = result.profile; state.canCreate = result.canCreate;
      setRoleScreen(false);
      toast.success(t("changesSaved"));
      await refreshDashboard(false);
      route();
    } catch (error) { toast.error(errorText(error, t("errSettings"))); }
  })));
}

/* ------------------------------------------------------------ shell */
function bindShell() {
  const sidebar = document.getElementById("crSidebar");
  const menuButton = document.getElementById("crMenu");
  menuButton.addEventListener("click", () => {
    const open = !sidebar.classList.contains("is-open");
    sidebar.classList.toggle("is-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    if (open) sidebar.querySelector("a")?.focus();
  });
  sidebar.addEventListener("click", event => { if (event.target.closest("a")) { sidebar.classList.remove("is-open"); menuButton.setAttribute("aria-expanded", "false"); } });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && sidebar.classList.contains("is-open")) { sidebar.classList.remove("is-open"); menuButton.setAttribute("aria-expanded", "false"); menuButton.focus(); } });
  document.getElementById("crAdd").addEventListener("click", event => menu(event.currentTarget, [
    { org: "classroom.classCodes", icon: "group_add", label: t("joinClass"), run: () => joinDialog() },
    ...(state.canCreate ? [{ org: "classroom.createClasses", icon: "add_circle", label: t("createClass"), run: () => createDialog() }] : []),
  ]));
  document.getElementById("crBell").addEventListener("click", () => toggleNotifications());
}
function updateBell() {
  const count = document.getElementById("crBellCount");
  count.hidden = !state.unread;
  count.textContent = state.unread > 99 ? "99+" : String(state.unread);
  document.getElementById("crBell").setAttribute("aria-label", state.unread ? t("notificationsUnread", { count: state.unread }) : t("notifications"));
}
async function pollNotifications() {
  if (document.hidden || navigator.onLine === false) return;
  try {
    const data = await api.get("/notifications"); state.unread = data.unread; updateBell();
    syncRequestedAccess(data.notifications || []);
  } catch { /* next poll */ }
}
// When a student asks for access to a document, the teacher's open Classroom shares it (or makes their copy) right away.
const handledRequests = new Set();
async function syncRequestedAccess(notifications) {
  for (const item of notifications) {
    if (item.kind !== "accessRequest" || item.read || !item.postId || handledRequests.has(item.id)) continue;
    handledRequests.add(item.id);
    try {
      const cls = (await api.get(`/classes/${item.classId}`)).class;
      await syncClassAccess(cls, { postId: item.postId });
    } catch { handledRequests.delete(item.id); }
  }
}

export async function refreshDashboard(rerender = true) {
  try {
    state.dashboard = await api.get("/dashboard");
  } catch (error) {
    if (!state.dashboard) state.dashboard = null;
    if (error.code === "signedOut") return signedOut();
    toast.error(errorText(error, t("errLoadClassrooms")), { retry: () => refreshDashboard(true) });
  }
  renderSidebar();
  if (rerender) route();
}

function renderSidebar() {
  const nav = document.getElementById("crSidebar");
  const classes = state.dashboard?.classes || [];
  const teaching = classes.filter(cls => !cls.archived && cls.role !== "student");
  const enrolled = classes.filter(cls => !cls.archived && cls.role === "student");
  const link = (href, iconName, label, extra = "") => `<a class="mu-nav-item" href="${href}" data-href="${href}">${icon(iconName)}<span>${esc(label)}</span>${extra}</a>`;
  const classLink = cls => `<a class="mu-nav-item cr-nav-class" href="#/c/${esc(cls.id)}" data-href="#/c/${esc(cls.id)}"><span class="cr-dot" style="background:${esc(cls.color)}"></span><span>${esc(cls.name)}</span></a>`;
  nav.innerHTML = `<div class="mu-nav">
    ${link("#/", "home", t("home"))}${link("#/calendar", "calendar_month", t("calendar"))}
    ${enrolled.length || state.profile?.role === "student" ? link("#/todo", "checklist", t("todo")) : ""}
    ${teaching.length ? link("#/review", "rate_review", t("toReview"), state.dashboard?.review?.length ? `<span class="mu-badge">${state.dashboard.review.reduce((n, r) => n + r.count, 0)}</span>` : "") : ""}
  </div>
  ${teaching.length ? `<div class="mu-section-label">${esc(t("teaching"))}</div><div class="mu-nav">${teaching.map(classLink).join("")}</div>` : ""}
  ${enrolled.length ? `<div class="mu-section-label">${esc(t("enrolled"))}</div><div class="mu-nav">${enrolled.map(classLink).join("")}</div>` : ""}
  <div class="mu-nav cr-nav-foot">
    ${link("#/archived", "inventory_2", t("archivedClasses"))}
    ${state.schools.filter(school => school.role === "admin").map(school => link(`#/schools/${esc(school.id)}`, "apartment", school.name)).join("")}
    ${link("#/settings", "settings", t("settings"))}
  </div>`;
  highlightNav();
}
function highlightNav() {
  const hash = location.hash || "#/";
  document.querySelectorAll("#crSidebar .mu-nav-item").forEach(item => {
    const href = item.dataset.href;
    const current = href === "#/" ? hash === "#/" || hash === "" : hash === href || hash.startsWith(href + "/");
    if (current) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
  });
}

/* ------------------------------------------------------------ routing */
function route() {
  const hash = location.hash.replace(/^#\/?/, "");
  const parts = hash.split("/").filter(Boolean).map(decodeURIComponent);
  highlightNav();
  document.getElementById("crBrandClass").textContent = "";
  window.scrollTo(0, 0);
  const view = parts[0] || "";
  if (view === "c" && parts[1]) return renderClass(main(), parts.slice(1));
  document.title = "Munetios Classroom";
  if (view === "join") return renderDashboard().then(() => joinDialog(parts[1] || ""));
  if (view === "archived") return renderArchived();
  if (view === "todo") return renderTodo(parts[1] || "assigned");
  if (view === "review") return renderReview();
  if (view === "calendar") return renderCalendar();
  if (view === "settings") return renderSettings();
  if (view === "schools" && parts[1]) return renderSchool(parts[1]);
  return renderDashboard();
}
export const navigate = hash => { if (location.hash === hash) route(); else location.hash = hash; };

/* ------------------------------------------------------------ dashboard */
function classCard(cls) {
  const actions = cls.role === "student" ? "" : `<button type="button" class="mu-icon-btn cr-card-more" data-more="${esc(cls.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t("classOptions", { name: cls.name }))}">${icon("more_vert")}</button>`;
  return `<article class="cr-class-card mu-glass" style="--cr-color:${esc(cls.color)}">
    <a class="cr-class-banner cr-banner-${esc(cls.banner)}" href="#/c/${esc(cls.id)}">
      <span class="cr-class-name">${esc(cls.name)}</span><span class="cr-class-section">${esc([cls.section, cls.subject].filter(Boolean).join(" · "))}</span>
      <span class="cr-class-owner">${esc(cls.owner)}</span>
    </a>
    <div class="cr-class-meta"><span class="mu-badge">${icon(cls.role === "student" ? "backpack" : cls.role === "admin" ? "apartment" : "co_present")}${esc(t("role_" + cls.role))}</span>
      ${cls.role !== "student" ? `<span class="mu-muted">${esc(t("studentCount", { count: cls.students }))}</span>` : ""}
      <span class="cr-class-actions">${cls.meetLink ? `<a class="mu-icon-btn" href="${esc(cls.meetLink)}" target="_blank" rel="noopener" aria-label="${esc(t("joinMeeting"))}" data-tooltip="${esc(t("joinMeeting"))}">${icon("videocam")}</a>` : ""}
      <a class="mu-icon-btn" href="#/c/${esc(cls.id)}/classwork" aria-label="${esc(t("classworkOf", { name: cls.name }))}" data-tooltip="${esc(t("classwork"))}">${icon("assignment")}</a>${actions}</span></div>
  </article>`;
}
function classRow(cls) {
  return `<a class="mu-row cr-class-row" href="#/c/${esc(cls.id)}"><span class="cr-dot cr-dot-lg" style="background:${esc(cls.color)}"></span><span class="mu-row-info"><span class="mu-row-title">${esc(cls.name)}</span><span class="mu-row-subtitle">${esc([cls.section, cls.subject, cls.owner].filter(Boolean).join(" · "))}</span></span><span class="mu-badge">${esc(t("role_" + cls.role))}</span></a>`;
}
const workRow = (item, extra = "") => `<a class="mu-row cr-work-row" href="#/c/${esc(item.classId)}/p/${esc(item.id)}"><span class="mu-icon-circle" style="color:${esc(item.color)}">${icon(KIND_ICONS[item.kind] || "assignment")}</span><span class="mu-row-info"><span class="mu-row-title">${esc(item.title)}</span><span class="mu-row-subtitle">${esc(item.className)} · ${esc(dueText(item.dueAt))}</span></span>${extra}</a>`;

async function renderDashboard() {
  const node = main();
  if (!state.dashboard) {
    node.innerHTML = loading(4);
    await refreshDashboard(false);
    if (!state.dashboard) { node.innerHTML = ""; errorState(node, t("errLoadClassrooms"), () => renderDashboard()); return; }
  }
  const d = state.dashboard;
  const filter = sessionStorage.getItem("cr-filter") || "all";
  const query = sessionStorage.getItem("cr-query") || "";
  const active = d.classes.filter(cls => !cls.archived);
  node.innerHTML = `
    ${state.invites.length ? `<section class="cr-invites" aria-label="${esc(t("invitations"))}">${state.invites.map(invite => `<div class="mu-alert" role="status">${icon("mail")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t(invite.role === "coteacher" ? "inviteCoteacher" : "inviteStudent", { name: invite.invitedBy, className: invite.className }))}</span></div><button type="button" class="mu-btn" data-decline="${esc(invite.id)}">${esc(t("decline"))}</button><button type="button" class="mu-btn mu-btn-primary" data-accept="${esc(invite.id)}">${esc(t("accept"))}</button></div>`).join("")}</section>` : ""}
    <div class="cr-page-head">
      <h1 class="mu-h-display">${esc(t("classes"))}</h1>
      <div class="cr-page-actions">
        <button type="button" class="mu-btn" data-join>${icon("group_add")}${esc(t("joinClass"))}</button>
        ${state.canCreate ? `<button type="button" class="mu-btn mu-btn-primary" data-create>${icon("add")}${esc(t("createClass"))}</button>` : ""}
      </div>
    </div>
    <div class="cr-toolbar">
      <label class="mu-search cr-search"><span class="mu-icon" aria-hidden="true">search</span><input type="search" id="crSearch" value="${esc(query)}" placeholder="${esc(t("searchClasses"))}" aria-label="${esc(t("searchClasses"))}"></label>
      <div class="mu-segmented" role="group" aria-label="${esc(t("filterClasses"))}">${["all", "teaching", "enrolled"].map(value => `<button type="button" data-filter="${value}" aria-pressed="${filter === value}">${esc(t("filter_" + value))}</button>`).join("")}</div>
      <div class="mu-segmented" role="group" aria-label="${esc(t("layout"))}"><button type="button" data-view="grid" aria-pressed="${state.view === "grid"}" aria-label="${esc(t("gridView"))}">${icon("grid_view")}</button><button type="button" data-view="list" aria-pressed="${state.view === "list"}" aria-label="${esc(t("listView"))}">${icon("view_list")}</button></div>
    </div>
    <div class="cr-dashboard">
      <section class="cr-classes" aria-label="${esc(t("classes"))}" id="crClassList"></section>
      <aside class="cr-dash-side">
        ${panel("upcoming", "event_upcoming", t("upcomingWork"), d.upcoming.map(item => workRow(item, statusBadge("assigned"))), t("noUpcoming"), d.classes.some(cls => cls.role === "student"))}
        ${panel("missing", "error", t("missingWork"), d.missing.map(item => workRow(item, statusBadge("missing"))), t("noMissing"), d.classes.some(cls => cls.role === "student"))}
        ${panel("review", "rate_review", t("toReview"), d.review.map(item => workRow(item, `<span class="mu-badge mu-badge-warning">${esc(t("turnedInCount", { count: item.count }))}</span>`)), t("noReview"), d.classes.some(cls => cls.role !== "student"))}
        ${panel("events", "event", t("upcomingClasses"), upcomingOccurrences(d.events, 14).map(eventRow), t("noEvents"), true)}
        ${panel("announcements", "campaign", t("recentAnnouncements"), d.announcements.map(item => `<a class="mu-row" href="#/c/${esc(item.classId)}"><span class="mu-icon-circle" style="color:${esc(item.color)}">${icon("campaign")}</span><span class="mu-row-info"><span class="mu-row-title">${esc(item.className)}</span><span class="mu-row-subtitle">${esc(item.author)} · ${esc(relativeTime(item.publishedAt))}</span><span class="cr-clamp">${esc(item.text)}</span></span></a>`), t("noAnnouncements"), true)}
      </aside>
    </div>`;
  const list = node.querySelector("#crClassList");
  const draw = () => {
    const q = node.querySelector("#crSearch").value.trim().toLowerCase();
    const f = node.querySelector("[data-filter][aria-pressed='true']").dataset.filter;
    sessionStorage.setItem("cr-query", q); sessionStorage.setItem("cr-filter", f);
    const shown = active.filter(cls => (f === "all" || (f === "teaching" ? cls.role !== "student" : cls.role === "student")) && (!q || [cls.name, cls.section, cls.subject, cls.room, cls.owner].join(" ").toLowerCase().includes(q)));
    if (!active.length) list.innerHTML = empty("school", t("noClasses"), t(state.canCreate ? "noClassesTeacher" : "noClassesStudent"), `<button type="button" class="mu-btn mu-btn-primary" data-join>${icon("group_add")}${esc(t("joinClass"))}</button>`);
    else if (!shown.length) list.innerHTML = empty("search_off", t("noMatches"));
    else list.innerHTML = state.view === "grid" ? `<div class="cr-class-grid">${shown.map(classCard).join("")}</div>` : `<div class="mu-glass cr-list">${shown.map(classRow).join("")}</div>`;
    list.querySelectorAll("[data-join]").forEach(button => button.addEventListener("click", () => joinDialog()));
    list.querySelectorAll("[data-more]").forEach(button => button.addEventListener("click", () => classMenu(button, d.classes.find(cls => cls.id === button.dataset.more))));
  };
  node.querySelector("#crSearch").addEventListener("input", draw);
  node.querySelectorAll("[data-filter]").forEach(button => button.addEventListener("click", () => { node.querySelectorAll("[data-filter]").forEach(b => b.setAttribute("aria-pressed", String(b === button))); draw(); }));
  node.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => {
    state.view = button.dataset.view;
    try { localStorage.setItem("munetios-classroom-view", state.view); } catch { /* this session only */ }
    node.querySelectorAll("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    draw();
  }));
  node.querySelectorAll("[data-join]").forEach(button => button.addEventListener("click", () => joinDialog()));
  node.querySelector("[data-create]")?.addEventListener("click", () => createDialog());
  node.querySelectorAll("[data-accept]").forEach(button => button.addEventListener("click", () => busy(button, async () => {
    try {
      const result = await api.post(`/invites/${button.dataset.accept}/accept`);
      state.invites = state.invites.filter(invite => invite.id !== button.dataset.accept);
      toast.success(t("classroomJoined"), { icon: "group_add" });
      await refreshDashboard(false);
      navigate(`#/c/${result.classId}`);
    } catch (error) { toast.error(errorText(error, t("errJoin"))); }
  })));
  node.querySelectorAll("[data-decline]").forEach(button => button.addEventListener("click", () => busy(button, async () => {
    try { await api.post(`/invites/${button.dataset.decline}/decline`); state.invites = state.invites.filter(invite => invite.id !== button.dataset.decline); renderDashboard(); }
    catch (error) { toast.error(errorText(error)); }
  })));
  draw();
}
function panel(id, iconName, title, rows, emptyText, show) {
  if (!show) return "";
  return `<section class="mu-glass cr-panel" aria-labelledby="panel-${id}"><h2 class="mu-h-title" id="panel-${id}">${icon(iconName)}${esc(title)}</h2>
    ${rows.length ? `<div class="cr-panel-list">${rows.join("")}</div>` : `<p class="mu-muted cr-panel-empty">${esc(emptyText)}</p>`}</section>`;
}

// Expands class events (with simple weekly/daily/monthly repeats) into the next `days` days.
export function upcomingOccurrences(events, days = 14, from = Date.now()) {
  const end = from + days * 86400000;
  const out = [];
  for (const event of events) {
    const duration = event.endsAt - event.startsAt;
    let start = event.startsAt;
    const step = { daily: 1, weekdays: 1, weekly: 7, biweekly: 14 }[event.recurrence];
    let guard = 0;
    while (start <= end && guard++ < 800) {
      const date = new Date(start);
      const weekday = date.getDay();
      if (start + duration >= from && (!event.repeatUntil || start <= event.repeatUntil) && !(event.recurrence === "weekdays" && (weekday === 0 || weekday === 6))) out.push({ ...event, startsAt: start, endsAt: start + duration });
      if (!event.recurrence || event.recurrence === "none") break;
      if (event.recurrence === "monthly") { date.setMonth(date.getMonth() + 1); start = date.getTime(); }
      else start += step * 86400000;
    }
  }
  return out.sort((a, b) => a.startsAt - b.startsAt);
}
export const eventRow = event => `<div class="mu-row"><span class="mu-icon-circle" style="color:${esc(event.color || "")}">${icon(event.meetLink ? "videocam" : "event")}</span><span class="mu-row-info"><span class="mu-row-title">${esc(event.title)}</span><span class="mu-row-subtitle">${esc(event.className ? event.className + " · " : "")}${esc(formatDateTime(event.startsAt))}</span></span>${event.meetLink ? `<a class="mu-btn" href="${esc(event.meetLink)}" target="_blank" rel="noopener">${icon("videocam")}${esc(t("join"))}</a>` : ""}</div>`;

function classMenu(button, cls) {
  menu(button, [
    { icon: "content_copy", label: t("copyInviteLink"), run: () => copyInvite(cls.id) },
    { icon: "settings", label: t("settings"), run: () => navigate(`#/c/${cls.id}/settings`) },
    { icon: "inventory_2", label: t("archive"), run: () => archiveClass(cls, true) },
  ]);
}
export async function copyInvite(classId) {
  try {
    const data = await api.get(`/classes/${classId}`);
    if (!data.class.joinCode) { toast.error(t("errForbidden")); return; }
    copy(location.origin + location.pathname + "#/join/" + data.class.joinCode);
  } catch (error) { toast.error(errorText(error)); }
}
export async function archiveClass(cls, archived) {
  const ok = await confirmDialog(archived
    ? { title: t("archiveTitle", { name: cls.name }), message: t("archiveText"), confirm: t("archive"), iconName: "inventory_2" }
    : { title: t("restoreTitle", { name: cls.name }), message: t("restoreText"), confirm: t("restore"), iconName: "unarchive" });
  if (!ok) return false;
  try {
    await api.post(`/classes/${cls.id}/archive`, { archived });
    toast.success(t(archived ? "classroomArchived" : "classroomRestored"), { icon: archived ? "inventory_2" : "unarchive" });
    await refreshDashboard(false);
    route();
    return true;
  } catch (error) { toast.error(errorText(error, t("errSettings"))); return false; }
}

/* ------------------------------------------------------------ join and create */
export function joinDialog(code = "") {
  const d = dialog({ title: t("joinClass"), iconName: "group_add",
    body: `<p class="cr-dialog-text">${esc(t("joinText"))}</p><label class="mu-field"><span class="mu-field-label">${esc(t("classCode"))}</span><input class="mu-input cr-code-input" data-code value="${esc(code)}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="12"><span class="mu-field-help">${esc(t("classCodeHelp"))}</span></label><p class="mu-muted">${esc(t("signedInAs", { email: state.account.email }))}</p>`,
    actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("join"))}</button>` });
  const input = d.q("[data-code]");
  const join = () => busy(d.q("[data-ok]"), async () => {
    const value = input.value.trim();
    if (!/^[A-Za-z0-9\s-]{5,12}$/.test(value)) { input.setAttribute("aria-invalid", "true"); toast.error(t("errJoin")); input.focus(); return; }
    try {
      const result = await api.post("/join", { code: value });
      d.close();
      toast.success(t("classroomJoined"), { icon: "group_add" });
      await refreshDashboard(false);
      navigate(`#/c/${result.class.id}`);
    } catch (error) { toast.error(error.code === "invalidCode" ? t("errJoin") : errorText(error, t("errJoin"))); }
  });
  d.q("[data-ok]").addEventListener("click", join);
  input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); join(); } });
}

export function createDialog() {
  const schools = state.schools.filter(school => school.role !== "student");
  const d = dialog({ title: t("createClass"), iconName: "add_circle",
    body: `<form class="cr-form" novalidate>
      <label class="mu-field"><span class="mu-field-label">${esc(t("className"))}</span><input class="mu-input" name="name" required maxlength="200"></label>
      <div class="cr-form-row"><label class="mu-field"><span class="mu-field-label">${esc(t("section"))}</span><input class="mu-input" name="section" maxlength="200"></label>
      <label class="mu-field"><span class="mu-field-label">${esc(t("subject"))}</span><input class="mu-input" name="subject" maxlength="200"></label></div>
      <label class="mu-field"><span class="mu-field-label">${esc(t("room"))}</span><input class="mu-input" name="room" maxlength="200"></label>
      ${schools.length ? `<div class="mu-field"><label class="mu-field-label" for="crSchool">${esc(t("school"))}</label><select class="mu-select" id="crSchool" name="schoolId"><option value="">${esc(t("noSchool"))}</option>${schools.map(school => `<option value="${esc(school.id)}">${esc(school.name)}</option>`).join("")}</select></div>` : ""}
    </form>`,
    actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("create"))}</button>` });
  const form = d.q("form");
  d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
    if (!form.name.value.trim()) { form.name.setAttribute("aria-invalid", "true"); form.name.focus(); toast.error(t("errNameRequired")); return; }
    try {
      const color = COLORS[Math.floor(Math.random() * COLORS.length)], banner = BANNERS[Math.floor(Math.random() * BANNERS.length)];
      const result = await api.post("/classes", { name: form.name.value, section: form.section.value, subject: form.subject.value, room: form.room.value, color, banner, schoolId: form.schoolId?.value || undefined });
      d.close();
      toast.success(t("classroomCreated"), { icon: "school" });
      await refreshDashboard(false);
      navigate(`#/c/${result.class.id}`);
    } catch (error) { toast.error(errorText(error, t("errCreate"))); }
  }));
}

/* ------------------------------------------------------------ archived */
function renderArchived() {
  const node = main();
  const archived = (state.dashboard?.classes || []).filter(cls => cls.archived);
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("archivedClasses"))}</h1></div><p class="mu-muted">${esc(t("archivedText"))}</p>
    ${archived.length ? `<div class="cr-class-grid">${archived.map(cls => `<article class="cr-class-card mu-glass is-archived" style="--cr-color:${esc(cls.color)}"><a class="cr-class-banner cr-banner-${esc(cls.banner)}" href="#/c/${esc(cls.id)}"><span class="cr-class-name">${esc(cls.name)}</span><span class="cr-class-section">${esc(cls.section)}</span></a>
      <div class="cr-class-meta"><span class="mu-badge">${icon("inventory_2")}${esc(t("archived"))}</span><span class="cr-class-actions">${cls.role !== "student" ? `<button type="button" class="mu-btn" data-restore="${esc(cls.id)}">${icon("unarchive")}${esc(t("restore"))}</button>` : ""}</span></div></article>`).join("")}</div>` : empty("inventory_2", t("noArchived"))}`;
  node.querySelectorAll("[data-restore]").forEach(button => button.addEventListener("click", () => archiveClass(archived.find(cls => cls.id === button.dataset.restore), false)));
}

/* ------------------------------------------------------------ to-do (students) */
async function renderTodo(tab) {
  const node = main();
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("todo"))}</h1></div>${loading(4)}`;
  let data;
  try { data = await api.get("/todo"); }
  catch (error) { node.innerHTML = ""; errorState(node, errorText(error, t("errLoadWork")), () => renderTodo(tab)); return; }
  const groups = { assigned: item => item.status === "assigned", missing: item => item.status === "missing", done: item => ["turned_in", "late", "returned", "graded"].includes(item.status) };
  const classFilter = sessionStorage.getItem("cr-todo-class") || "";
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("todo"))}</h1>
    <div class="mu-field cr-inline-field"><label class="mu-field-label" for="crTodoClass">${esc(t("class"))}</label><select class="mu-select" id="crTodoClass"><option value="">${esc(t("allClasses"))}</option>${data.classes.map(cls => `<option value="${esc(cls.id)}"${cls.id === classFilter ? " selected" : ""}>${esc(cls.name)}</option>`).join("")}</select></div></div>
    <div class="mu-tabs" role="tablist">${Object.keys(groups).map(key => `<a role="tab" class="cr-tab" href="#/todo/${key}" aria-selected="${tab === key}">${esc(t("todo_" + key))} <span class="mu-badge">${data.items.filter(groups[key]).length}</span></a>`).join("")}</div>
    <div class="mu-glass cr-list" id="crTodoList"></div>`;
  enhance(node);
  const draw = () => {
    const cls = node.querySelector("#crTodoClass").value;
    sessionStorage.setItem("cr-todo-class", cls);
    const items = data.items.filter(groups[tab] || groups.assigned).filter(item => !cls || item.classId === cls)
      .sort((a, b) => tab === "done" ? (b.dueAt || 0) - (a.dueAt || 0) : (a.dueAt || Infinity) - (b.dueAt || Infinity));
    node.querySelector("#crTodoList").innerHTML = items.length ? items.map(item => workRow(item, `${item.grade !== null && item.grade !== undefined ? `<span class="mu-badge mu-badge-success">${esc(t("gradeOf", { grade: item.grade, points: item.points ?? "" }))}</span>` : ""}${statusBadge(item.status)}`)).join("")
      : empty(tab === "missing" ? "task_alt" : "checklist", t(tab === "missing" ? "noMissing" : tab === "done" ? "noDone" : "noUpcoming"));
  };
  node.querySelector("#crTodoClass").addEventListener("change", draw);
  draw();
}

/* ------------------------------------------------------------ to review (teachers) */
async function renderReview() {
  await refreshDashboard(false);
  const node = main();
  const items = state.dashboard?.review || [];
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("toReview"))}</h1></div>
    <div class="mu-glass cr-list">${items.length ? items.map(item => workRow({ ...item }, `<span class="mu-badge mu-badge-warning">${esc(t("turnedInCount", { count: item.count }))}</span>`).replace(`/p/${esc(item.id)}"`, `/p/${esc(item.id)}/work"`)).join("") : empty("task_alt", t("noReview"))}</div>`;
}

/* ------------------------------------------------------------ calendar (all classes) */
async function renderCalendar() {
  await refreshDashboard(false);
  const node = main();
  const d = state.dashboard;
  if (!d) return;
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const offset = Number(sessionStorage.getItem("cr-cal-offset") || 0);
  month.setMonth(month.getMonth() + offset);
  const end = new Date(month); end.setMonth(end.getMonth() + 1);
  const classes = new Map(d.classes.map(cls => [cls.id, cls]));
  const due = [...d.upcoming, ...d.missing, ...d.completed, ...d.review].filter(item => item.dueAt && item.dueAt >= month.getTime() && item.dueAt < end.getTime());
  const seen = new Set();
  const dueItems = due.filter(item => !seen.has(item.id) && seen.add(item.id));
  const events = upcomingOccurrences(d.events, Math.ceil((end - month) / 86400000) + 1, month.getTime()).filter(event => event.startsAt < end.getTime());
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("calendar"))}</h1>
    <div class="cr-page-actions"><a class="mu-btn" href="${esc(calendarSyncUrl())}" target="_blank" rel="noopener">${icon("calendar_add_on")}${esc(t("addToCalendar"))}</a><a class="mu-btn" href="${esc(calendarFeedUrl)}" download>${icon("download")}${esc(t("downloadIcs"))}</a></div></div>
    ${monthCalendar(month, dueItems.map(item => ({ at: item.dueAt, title: item.title, href: `#/c/${item.classId}/p/${item.id}`, color: classes.get(item.classId)?.color, iconName: KIND_ICONS[item.kind] })), events.map(event => ({ at: event.startsAt, title: event.title, href: `#/c/${event.classId}/calendar`, color: event.color, iconName: "event" })), offset, "cr-cal-offset")}`;
  bindMonth(node, "cr-cal-offset", renderCalendar);
}
export function monthCalendar(month, dueItems, events, offset) {
  const first = new Date(month);
  const startDay = (first.getDay() + 7) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(currentLocale(), { weekday: "short" }).format(new Date(2026, 10, 1 + i)));
  const all = [...dueItems.map(item => ({ ...item, due: true })), ...events];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let cells = "";
  for (let i = 0; i < startDay; i++) cells += '<div class="cr-cal-cell is-blank" aria-hidden="true"></div>';
  for (let day = 1; day <= days; day++) {
    const date = new Date(first.getFullYear(), first.getMonth(), day);
    const items = all.filter(item => new Date(item.at).toDateString() === date.toDateString()).sort((a, b) => a.at - b.at);
    cells += `<div class="cr-cal-cell${date.getTime() === today.getTime() ? " is-today" : ""}" role="gridcell" aria-label="${esc(formatDate(date, { weekday: true, year: true }))}"><span class="cr-cal-day">${day}</span>${items.map(item => `<a class="cr-cal-item" href="${esc(item.href)}" style="--cr-color:${esc(item.color || "var(--mu-accent)")}">${icon(item.iconName || "event")}<span>${esc(item.due ? t("dueShort", { title: item.title }) : `${formatTime(item.at)} ${item.title}`)}</span></a>`).join("")}</div>`;
  }
  const agenda = all.sort((a, b) => a.at - b.at);
  return `<div class="mu-glass cr-month">
    <div class="cr-month-head"><button type="button" class="mu-icon-btn" data-month="-1" aria-label="${esc(t("previousMonth"))}">${icon("chevron_left")}</button><h2 class="mu-h-title">${esc(formatMonth(month))}</h2><button type="button" class="mu-icon-btn" data-month="1" aria-label="${esc(t("nextMonth"))}">${icon("chevron_right")}</button>${offset ? `<button type="button" class="mu-btn" data-month="0">${esc(t("today"))}</button>` : ""}</div>
    <div class="cr-cal-grid" role="grid">${weekdays.map(day => `<div class="cr-cal-dow" role="columnheader">${esc(day)}</div>`).join("")}${cells}</div>
    <div class="cr-agenda"><h3 class="mu-h-title">${esc(t("agenda"))}</h3>${agenda.length ? agenda.map(item => `<a class="mu-row" href="${esc(item.href)}"><span class="mu-icon-circle" style="color:${esc(item.color || "")}">${icon(item.iconName || "event")}</span><span class="mu-row-info"><span class="mu-row-title">${esc(item.title)}</span><span class="mu-row-subtitle">${esc(item.due ? dueText(item.at) : formatDateTime(item.at))}</span></span></a>`).join("") : `<p class="mu-muted">${esc(t("nothingThisMonth"))}</p>`}</div>
  </div>`;
}
export function bindMonth(node, key, rerender) {
  node.querySelectorAll("[data-month]").forEach(button => button.addEventListener("click", () => {
    const value = Number(button.dataset.month);
    sessionStorage.setItem(key, String(value === 0 ? 0 : Number(sessionStorage.getItem(key) || 0) + value));
    rerender();
  }));
}

/* ------------------------------------------------------------ notifications */
async function toggleNotifications() {
  const panel = document.getElementById("crNotifications");
  const bell = document.getElementById("crBell");
  if (!panel.hidden) { panel.hidden = true; bell.setAttribute("aria-expanded", "false"); bell.focus(); return; }
  panel.hidden = false;
  bell.setAttribute("aria-expanded", "true");
  panel.innerHTML = `<div class="mu-side-panel-header"><h2 class="mu-h-title">${esc(t("notifications"))}</h2><button type="button" class="mu-icon-btn" data-close aria-label="${esc(t("close"))}">${icon("close")}</button></div>${loading(3)}`;
  panel.querySelector("[data-close]").addEventListener("click", () => toggleNotifications());
  let data;
  try { data = await api.get("/notifications"); }
  catch (error) { panel.querySelector(".cr-loading")?.remove(); const box = el("div"); panel.append(box); errorState(box, errorText(error, t("errNotifications")), () => { panel.hidden = true; toggleNotifications(); }); return; }
  state.unread = data.unread; updateBell();
  const text = item => {
    const vars = { title: item.data.title || "", className: item.data.className || "", student: item.data.student || "", role: t("role_" + (item.data.role || "student")) };
    return t("notify_" + item.kind, vars);
  };
  const href = item => item.kind === "invited" ? "#/" : item.postId ? `#/c/${item.classId}/p/${item.postId}${item.kind === "turnedIn" ? "/work" : item.kind === "privateComment" && item.data.studentId ? `/work/${item.data.studentId}` : ""}` : `#/c/${item.classId}`;
  const list = el("div", { class: "cr-notification-list" });
  list.innerHTML = data.notifications.length ? data.notifications.map(item => `<a class="mu-notification${item.read ? "" : " is-unread"}" href="${esc(href(item))}" data-id="${esc(item.id)}">${icon({ posted: "assignment", announcement: "campaign", returned: "assignment_return", gradeUpdated: "grading", privateComment: "chat", turnedIn: "assignment_turned_in", invited: "mail", accessRequest: "front_hand" }[item.kind] || "notifications")}<span><span>${esc(text(item))}</span><span class="mu-notification-time">${esc(relativeTime(item.createdAt))}</span></span></a>`).join("")
    : empty("notifications_off", t("noNotifications"));
  panel.querySelector(".cr-loading")?.remove();
  if (data.unread) {
    const all = el("button", { type: "button", class: "mu-btn", html: icon("done_all") + esc(t("markAllRead")) });
    all.addEventListener("click", () => busy(all, async () => { try { const r = await api.post("/notifications/read", { ids: "all" }); state.unread = r.unread; updateBell(); list.querySelectorAll(".is-unread").forEach(n => n.classList.remove("is-unread")); all.remove(); } catch (error) { toast.error(errorText(error)); } }));
    panel.append(all);
  }
  panel.append(list);
  list.addEventListener("click", event => {
    const link = event.target.closest("[data-id]");
    if (!link) return;
    api.post("/notifications/read", { ids: [link.dataset.id] }).then(r => { state.unread = r.unread; updateBell(); }).catch(() => {});
    panel.hidden = true; bell.setAttribute("aria-expanded", "false");
  });
}

/* ------------------------------------------------------------ app settings */
function renderSettings() {
  const node = main();
  const theme = window.MunetiosUI.theme.get();
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(t("settings"))}</h1></div>
    <section class="mu-glass cr-settings-group" aria-labelledby="setProfile"><h2 class="mu-h-title" id="setProfile">${esc(t("profile"))}</h2>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(state.account.name)}</span><span class="mu-row-subtitle">${esc(state.account.email)}</span></div><a class="mu-btn" href="${esc(window.MunetiosAppLinks.url("accounts"))}">${icon("manage_accounts")}${esc(t("manageAccount"))}</a></div>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("iAmA"))}</span><span class="mu-row-subtitle">${esc(t("iAmAText"))}</span></div><div class="cr-row-control"><select class="mu-select" id="setRole" aria-label="${esc(t("iAmA"))}"><option value="teacher"${state.profile?.role === "teacher" ? " selected" : ""}>${esc(t("roleTeacher"))}</option><option value="student"${state.profile?.role === "student" ? " selected" : ""}>${esc(t("roleStudent"))}</option></select></div></div>
    </section>
    <section class="mu-glass cr-settings-group" aria-labelledby="setDisplay"><h2 class="mu-h-title" id="setDisplay">${esc(t("display"))}</h2>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("language"))}</span></div><div class="cr-row-control"><select class="mu-select" id="setLanguage" aria-label="${esc(t("language"))}">${languages().map(l => `<option value="${esc(l.code)}"${l.code === currentLocale() ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select></div></div>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("theme"))}</span></div><div class="mu-segmented" role="group" aria-label="${esc(t("theme"))}">${["system", "light", "dark"].map(value => `<button type="button" data-theme="${value}" aria-pressed="${theme === value}">${esc(t("theme_" + value))}</button>`).join("")}</div></div>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("timeFormat"))}</span><span class="mu-row-subtitle">${esc(t("timeFormatText"))}</span></div><div class="mu-segmented" role="group" aria-label="${esc(t("timeFormat"))}">${[["auto", t("automatic")], ["12", t("hours12")], ["24", t("hours24")]].map(([value, label]) => `<button type="button" data-hours="${value}" aria-pressed="${currentHourCycle() === value}">${esc(label)}</button>`).join("")}</div></div>
    </section>
    <section class="mu-glass cr-settings-group" aria-labelledby="setCalendar"><h2 class="mu-h-title" id="setCalendar">${esc(t("calendarSync"))}</h2>
      <p class="mu-muted">${esc(t("calendarSyncText"))}</p>
      <div class="cr-page-actions"><a class="mu-btn mu-btn-primary" href="${esc(calendarSyncUrl())}" target="_blank" rel="noopener">${icon("calendar_add_on")}${esc(t("addToCalendar"))}</a><a class="mu-btn" href="${esc(calendarFeedUrl)}" download>${icon("download")}${esc(t("downloadIcs"))}</a></div>
    </section>
    <section class="mu-glass cr-settings-group" aria-labelledby="setSchools"><h2 class="mu-h-title" id="setSchools">${esc(t("schools"))}</h2>
      ${state.schools.length ? state.schools.map(school => `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(school.name)}</span><span class="mu-row-subtitle">${esc(t("schoolRole_" + school.role))}</span></div>${school.role === "admin" ? `<a class="mu-btn" href="#/schools/${esc(school.id)}">${esc(t("manage"))}</a>` : ""}</div>`).join("") : `<p class="mu-muted">${esc(t("noSchools"))}</p>`}
      ${state.profile?.role === "teacher" ? `<button type="button" class="mu-btn" data-new-school>${icon("domain_add")}${esc(t("createSchool"))}</button>` : ""}
    </section>
    <section class="mu-glass cr-settings-group" aria-labelledby="setPrivacy"><h2 class="mu-h-title" id="setPrivacy">${esc(t("privacy"))}</h2><p class="mu-muted">${esc(t("privacyText"))}</p>
      <a class="mu-btn" href="${esc(window.MunetiosAppLinks.url("help", "#/a/classroom-privacy"))}" target="_blank" rel="noopener">${icon("shield")}${esc(t("learnMore"))}</a></section>`;
  enhance(node);
  node.querySelector("#setRole").addEventListener("change", async event => {
    try { const r = await api.put("/profile", { role: event.target.value }); state.profile = r.profile; state.canCreate = r.canCreate; toast.success(t("changesSaved")); }
    catch (error) { toast.error(errorText(error, t("errSettings"))); event.target.value = state.profile.role; window.MunetiosUI.refreshSelect(event.target); }
  });
  node.querySelector("#setLanguage").addEventListener("change", async event => {
    try { localStorage.setItem("munetiosLanguage", event.target.value); } catch { /* this session only */ }
    await setLanguage(event.target.value);
    translateDom(document); renderSidebar(); window.MunetiosAccountMenu?.render(); updateBell(); renderSettings();
    toast.success(t("changesSaved"));
  });
  node.querySelectorAll("[data-theme]").forEach(button => button.addEventListener("click", () => { window.MunetiosUI.theme.set(button.dataset.theme); node.querySelectorAll("[data-theme]").forEach(b => b.setAttribute("aria-pressed", String(b === button))); }));
  node.querySelectorAll("[data-hours]").forEach(button => button.addEventListener("click", () => { setHourCycle(button.dataset.hours); renderSettings(); }));
  node.querySelector("[data-new-school]")?.addEventListener("click", async () => {
    const d = dialog({ title: t("createSchool"), iconName: "domain_add", body: `<label class="mu-field"><span class="mu-field-label">${esc(t("schoolName"))}</span><input class="mu-input" data-name maxlength="200"></label>`,
      actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("create"))}</button>` });
    d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
      const name = d.q("[data-name]").value.trim();
      if (!name) { d.q("[data-name]").focus(); return; }
      try { const r = await api.post("/schools", { name }); state.schools.push(r.school); d.close(); toast.success(t("schoolCreated")); renderSidebar(); navigate(`#/schools/${r.school.id}`); }
      catch (error) { toast.error(errorText(error, t("errSettings"))); }
    }));
  });
}

/* ------------------------------------------------------------ schools (administrators) */
async function renderSchool(id) {
  const node = main();
  node.innerHTML = loading(4);
  let data;
  try { data = await api.get(`/schools/${encodeURIComponent(id)}`); }
  catch (error) { node.innerHTML = ""; errorState(node, errorText(error, t("errLoadSchool")), () => renderSchool(id)); return; }
  node.innerHTML = `<div class="cr-page-head"><h1 class="mu-h-display">${esc(data.school.name)}</h1></div>
    <section class="mu-glass cr-settings-group"><h2 class="mu-h-title">${esc(t("schoolSettings"))}</h2>
      <label class="mu-field"><span class="mu-field-label">${esc(t("schoolName"))}</span><input class="mu-input" id="schoolName" value="${esc(data.school.name)}" maxlength="200"></label>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("teachersOnly"))}</span><span class="mu-row-subtitle">${esc(t("teachersOnlyText"))}</span></div><label class="mu-switch"><input type="checkbox" id="schoolTeachersOnly"${data.school.teachersOnly ? " checked" : ""} aria-label="${esc(t("teachersOnly"))}"><span class="mu-switch-track"></span></label></div>
      <button type="button" class="mu-btn mu-btn-primary" id="schoolSave">${esc(t("save"))}</button></section>
    <section class="mu-glass cr-settings-group"><h2 class="mu-h-title">${esc(t("members"))}</h2>
      <form class="cr-form-row cr-add-member" novalidate><label class="mu-field"><span class="mu-field-label">${esc(t("email"))}</span><input class="mu-input" type="email" name="email" autocomplete="off"></label>
      <div class="mu-field"><label class="mu-field-label" for="schoolRole">${esc(t("role"))}</label><select class="mu-select" id="schoolRole" name="role"><option value="teacher">${esc(t("schoolRole_teacher"))}</option><option value="student">${esc(t("schoolRole_student"))}</option><option value="admin">${esc(t("schoolRole_admin"))}</option></select></div>
      <button type="submit" class="mu-btn">${icon("person_add")}${esc(t("add"))}</button></form>
      <div class="cr-list">${data.members.map(member => `<div class="mu-row">${avatar(member.name)}<div class="mu-row-info"><span class="mu-row-title">${esc(member.name)}</span><span class="mu-row-subtitle">${esc(member.email)} · ${esc(t("schoolRole_" + member.role))}</span></div>${member.id !== state.account.id ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-danger data-remove="${esc(member.id)}" aria-label="${esc(t("removeName", { name: member.name }))}">${icon("person_remove")}</button>` : ""}</div>`).join("")}</div></section>
    <section class="mu-glass cr-settings-group"><h2 class="mu-h-title">${esc(t("schoolClasses"))}</h2>
      <div class="cr-list">${data.classes.length ? data.classes.map(cls => `<a class="mu-row" href="#/c/${esc(cls.id)}"><span class="cr-dot cr-dot-lg" style="background:${esc(cls.color)}"></span><span class="mu-row-info"><span class="mu-row-title">${esc(cls.name)}</span><span class="mu-row-subtitle">${esc([cls.section, cls.owner, t("studentCount", { count: cls.students })].filter(Boolean).join(" · "))}</span></span>${cls.archived ? `<span class="mu-badge">${esc(t("archived"))}</span>` : ""}</a>`).join("") : empty("school", t("noSchoolClasses"))}</div></section>`;
  enhance(node);
  node.querySelector("#schoolSave").addEventListener("click", event => busy(event.currentTarget, async () => {
    try { await api.patch(`/schools/${id}`, { name: node.querySelector("#schoolName").value, teachersOnly: node.querySelector("#schoolTeachersOnly").checked }); toast.success(t("changesSaved")); }
    catch (error) { toast.error(errorText(error, t("errSettings"))); }
  }));
  node.querySelector(".cr-add-member").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    busy(form.querySelector("[type=submit]"), async () => {
      try { await api.post(`/schools/${id}/members`, { email: form.email.value.trim(), role: form.role.value }); toast.success(t("memberAdded")); renderSchool(id); }
      catch (error) { toast.error(errorText(error, t("errSettings"))); }
    });
  });
  node.querySelectorAll("[data-remove]").forEach(button => button.addEventListener("click", async () => {
    const member = data.members.find(m => m.id === button.dataset.remove);
    if (!(await confirmDialog({ title: t("removeName", { name: member.name }), message: t("removeSchoolMemberText"), confirm: t("remove"), danger: true }))) return;
    try { await api.del(`/schools/${id}/members/${member.id}`); toast.success(t("memberRemoved")); renderSchool(id); }
    catch (error) { toast.error(errorText(error, t("errSettings"))); }
  }));
}

export { route };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
