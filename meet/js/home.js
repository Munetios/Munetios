// Munetios Meet home: start or join meetings, upcoming and recent meetings, invitations, saved links.
import { app, normalize, openSettings } from "./app.js";
import { t, formatTime, formatDate, formatDateTime, relativeTime, currentLocale } from "./i18n.js";
import { el, icon, iconButton, button, dialog, confirmDialog, promptDialog, menu, toast, copyText, emptyState, field, select, downloadBlob, safeFileName, announce } from "./ui.js";
import { api, ApiError } from "./api.js";
import { preferences, local } from "./prefs.js";
import { sounds } from "./sounds.js";

let refreshTimer = null;
let dashboard = null;
let homeRendered = false;

export async function showHome() {
  app.showView("home");
  document.title = "Munetios Meet";
  render();
  await refresh();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => { if (app.view === "home" && document.visibilityState === "visible") void refresh(); }, 60000);
  if (!homeRendered) {
    homeRendered = true;
    app.on(type => { if (type === "account" && app.view === "home") { dashboard = null; render(); void refresh(); } if (type === "prefs" && app.view === "home") renderSections(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && app.view === "home") void refresh(); });
  }
}

function greeting() {
  const h = new Date().getHours();
  const name = app.account?.displayName?.split(" ")[0];
  const key = h < 12 ? "greetingMorning" : h < 18 ? "greetingAfternoon" : "greetingEvening";
  return name ? t(key + "Name", { name }) : t(key);
}

let weekAnchor = Date.now();

function render() {
  const view = document.getElementById("homeView");
  const codeInput = el("input", { class: "meet-code-input", id: "joinCode", type: "text", inputmode: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go", placeholder: t("codePlaceholder"), maxlength: "300", required: true });
  const joinButton = el("button", { type: "submit", class: "meet-join-submit", "aria-label": t("join"), "data-tooltip": t("join"), disabled: true }, icon("arrow_forward"));
  codeInput.addEventListener("input", () => { joinButton.disabled = !parseCode(codeInput.value); codeInput.removeAttribute("aria-invalid"); });
  const joinForm = el("form", { class: "meet-join-meeting mu-glass liquid-glass", novalidate: true, onsubmit: event => { event.preventDefault(); joinFromInput(codeInput); } },
    el("label", { for: "joinCode", text: t("codeOrLink") }),
    el("div", { class: "meet-join-field" }, icon("link"), codeInput, joinButton));
  const newButton = el("button", { type: "button", class: "meet-new-meeting mu-glass liquid-glass", "aria-haspopup": "menu", "aria-expanded": "false", onclick: event => openNewMenu(event.currentTarget) }, icon("video_call"), el("span", { text: t("newMeeting") }));
  const hero = el("div", { class: "meet-home-hero" },
    el("div", { class: "meet-home-intro" },
      el("p", { class: "meet-home-eyebrow" }, icon("videocam"), el("span", { text: greeting() })),
      el("h1", { id: "homeHeading", translate: "no", text: "Munetios Meet" }),
      el("p", { class: "meet-home-description", text: t("heroSubtitle") }),
      el("div", { class: "meet-home-actions" }, newButton, joinForm),
      el("p", { class: "meet-home-note" }, icon("lock"), el("span", { text: t("privacyNote") }))),
    el("div", { class: "meet-home-visual", "aria-hidden": "true" },
      el("span", { class: "meet-home-orbit meet-home-orbit-one" }),
      el("span", { class: "meet-home-orbit meet-home-orbit-two" }),
      el("span", { class: "meet-home-video-symbol mu-glass liquid-glass" }, el("img", { src: "/meet/icons/meet-icon-192.png", alt: "", width: "96", height: "96" })),
      el("span", { class: "meet-home-person meet-home-person-one mu-glass liquid-glass" }, icon("person")),
      el("span", { class: "meet-home-person meet-home-person-two mu-glass liquid-glass" }, icon("person"))));
  const calendar = el("section", { class: "meet-week-calendar mu-glass liquid-glass", id: "homeCalendar", "aria-labelledby": "weekCalendarTitle" });
  const sections = el("div", { class: "meet-sections", id: "homeSections" });
  view.replaceChildren(hero, calendar, sections, siteFooter());
  renderSections();
}

function siteFooter() {
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener noreferrer", text });
  return el("footer", { class: "meet-site-footer" },
    el("a", { class: "meet-site-footer-brand", href: "/meet/" }, el("img", { src: "/meet/icons/meet-icon-64.png", alt: "", width: "32", height: "32" }), el("span", { translate: "no", text: "Munetios Meet" })),
    el("nav", { "aria-label": t("footerLinks") }, link("/help", t("help")), link("/privacy", t("privacyPolicy")), link("/terms", t("termsOfService")), link("/cookies", t("cookiePolicy"))),
    el("small", { text: `© ${new Date().getFullYear()} Munetios` }));
}

/* ---------------------------------------------------------------- week calendar */
function weekStartsOn() {
  try {
    const info = new Intl.Locale(currentLocale()).weekInfo || new Intl.Locale(currentLocale()).getWeekInfo?.();
    if (info?.firstDay) return info.firstDay % 7;
  } catch { /* older browsers */ }
  return /-(US|CA|MX|BR|JP|KR|IN|IL|PH)$/i.test(currentLocale()) ? 0 : 1;
}
function startOfWeek(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() - weekStartsOn() + 7) % 7));
  return date;
}
const dayKey = value => { const d = new Date(value); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

function calendarEvents() {
  if (!dashboard || dashboard.error) return [];
  const events = new Map();
  for (const m of [...(dashboard.upcoming || []), ...(dashboard.scheduled || [])]) {
    const at = m.nextStart || m.startsAt;
    if (at) events.set(`${m.code}:${at}`, { at, meeting: m, kind: "scheduled" });
  }
  for (const m of dashboard.recent || []) if (m.joinedAt) events.set(`${m.code}:joined:${m.joinedAt}`, { at: m.joinedAt, meeting: m, kind: "joined" });
  return [...events.values()].sort((a, b) => a.at - b.at);
}

function renderCalendar() {
  const host = document.getElementById("homeCalendar");
  if (!host) return;
  const start = startOfWeek(weekAnchor);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
  const end = new Date(days[6]); end.setHours(23, 59, 59, 999);
  const byDay = new Map();
  for (const event of calendarEvents()) {
    if (event.at < start.getTime() || event.at > end.getTime()) continue;
    const key = dayKey(event.at);
    byDay.set(key, [...(byDay.get(key) || []), event]);
  }
  const total = [...byDay.values()].reduce((sum, list) => sum + list.length, 0);
  const loading = app.signedIn && !dashboard;
  const today = dayKey(Date.now());
  const weekday = new Intl.DateTimeFormat(currentLocale(), { weekday: "short" });
  const move = days => { const d = new Date(start); d.setDate(d.getDate() + days); weekAnchor = d.getTime(); renderCalendar(); };
  host.setAttribute("aria-busy", String(loading));
  host.replaceChildren(
    el("header", { class: "meet-calendar-header" },
      el("div", {},
        el("p", { translate: "no", text: "Munetios Meet" }),
        el("h2", { id: "weekCalendarTitle", text: t("weekCalendar") }),
        el("span", { "aria-live": "polite", text: `${formatDate(days[0])} – ${formatDate(days[6], { year: true })}` })),
      el("div", { class: "meet-calendar-actions" },
        iconButton("chevron_left", t("previousWeek"), () => move(-7)),
        button(t("today"), () => { weekAnchor = Date.now(); renderCalendar(); }),
        iconButton("chevron_right", t("nextWeek"), () => move(7)))),
    el("div", { class: "meet-calendar-scroll" },
      el("div", { class: "meet-calendar-grid", role: "list" }, days.map(day => {
        const events = byDay.get(dayKey(day)) || [];
        return el("article", { class: dayKey(day) === today ? "is-today" : "", role: "listitem", "aria-label": formatDate(day, { weekday: true }) },
          el("header", {}, el("span", { text: weekday.format(day) }), el("span", { class: "meet-calendar-day-number", text: String(day.getDate()) })),
          el("div", { class: "meet-calendar-day-content" },
            events.map(event => el("button", { type: "button", class: "meet-calendar-event" + (event.kind === "joined" ? " is-past" : ""), onclick: () => app.navigate(`/meet/${event.meeting.code}`) },
              icon(event.kind === "joined" ? "history" : event.meeting.live ? "radio_button_checked" : "videocam"),
              el("span", {}, el("span", { class: "meet-calendar-event-title", text: event.meeting.title || t("untitledMeeting") }), el("span", { class: "meet-calendar-event-time", text: formatTime(event.at) })))),
            !loading && !events.length ? el("div", { class: "meet-calendar-day-empty" }, icon("event_available"), el("span", { text: t("noMeetings") })) : null));
      }))),
    el("footer", { class: "meet-calendar-footer" },
      el("div", {}, icon(total ? "event_note" : "event_available"), el("span", {}, el("span", { class: "meet-calendar-summary-title", text: total ? t("meetingsThisWeek", { count: total }) : t("noMeetings") }), el("span", { class: "meet-calendar-summary-text", text: total ? t("openCallHistory") : app.signedIn ? t("noMeetingsDetail") : t("signedOutText") }))),
      el("a", { href: "/meet/history", class: "mu-btn", onclick: event => { event.preventDefault(); app.navigate("/meet/history"); } }, icon("history"), el("span", { text: t("callHistory") }))));
}

/* ---------------------------------------------------------------- call history page */
export async function showHistory() {
  app.showView("history");
  document.title = `${t("callHistory")} · Munetios Meet`;
  const view = document.getElementById("historyView");
  const body = el("div", { class: "meet-history-body" });
  view.replaceChildren(
    el("button", { type: "button", class: "meet-history-back mu-glass liquid-glass", onclick: () => app.navigate("/meet/") }, icon("arrow_back"), el("span", { text: t("back") })),
    el("div", { class: "meet-history-heading" }, el("p", { translate: "no", text: "Munetios Meet" }), el("h1", { id: "historyHeading", text: t("callHistory") })),
    body);
  const empty = (iconName, title, detail, action) => el("div", { class: "meet-history-empty mu-glass liquid-glass" }, emptyState(iconName, title, detail, action, "h2"));
  if (!app.signedIn) { body.replaceChildren(empty("account_circle", t("signedOutTitle"), t("signedOutText"), el("a", { class: "mu-btn mu-btn-primary", href: `/signin?continue=${encodeURIComponent("/meet/history")}` }, icon("login"), el("span", { text: t("signIn") })))); return; }
  body.replaceChildren(el("div", { class: "meet-history-empty mu-glass liquid-glass", "aria-busy": "true" }, el("span", { class: "meet-spinner", "aria-hidden": "true" }), el("span", { class: "mu-visually-hidden", text: t("loading") })));
  try { dashboard = await api.dashboard(); }
  catch { body.replaceChildren(empty("error", t("errDashboard"), t("errDashboardDetail"), button(t("tryAgain"), () => void showHistory(), { iconName: "refresh" }))); return; }
  const recent = dashboard.recent || [];
  if (!recent.length) { body.replaceChildren(empty("history", t("noRecent"), preferences.get().privacy.keepHistory ? t("noRecentDetail") : t("historyOff"))); return; }
  body.replaceChildren(el("ul", { class: "meet-history-list", role: "list" }, recent.map(m => {
    const minutes = m.leftAt && m.joinedAt ? Math.max(0, Math.round((m.leftAt - m.joinedAt) / 60000)) : null;
    return el("li", { class: "mu-glass liquid-glass" },
      el("span", { class: "meet-history-icon", "aria-hidden": "true" }, icon("videocam")),
      el("div", {}, el("h2", { text: m.title || t("untitledMeeting") }), el("p", { text: [formatDateTime(m.joinedAt), minutes === null ? null : t("durationMinutes", { count: minutes })].filter(Boolean).join(" · ") })),
      el("div", { class: "meet-history-actions" },
        button(t("rejoin"), () => app.navigate(`/meet/${m.code}`), { iconName: "replay", class: "meet-history-rejoin" }),
        iconButton("more_vert", t("moreOptionsFor", { title: m.title || t("untitledMeeting") }), event => meetingMenu(event.currentTarget, m), { "aria-haspopup": "menu" })));
  })));
}

export function parseCode(input) {
  const value = String(input || "").trim();
  if (!value) return null;
  let text = value;
  const link = value.match(/\/meet\/([A-Za-z-]{10,14})(?:[/?#]|$)/);
  let invite = null;
  if (link) {
    text = link[1];
    try { invite = new URL(value, location.origin).searchParams.get("invite"); } catch { invite = null; }
  }
  const letters = text.toLowerCase().replace(/[^a-z]/g, "");
  if (letters.length !== 10 || /[^a-z\s-]/i.test(text)) return null;
  return { code: normalize(letters), invite: invite && /^[A-Za-z0-9_-]{43}$/.test(invite) ? invite : null };
}
function joinFromInput(input) {
  const parsed = parseCode(input.value);
  if (!parsed) {
    input.setAttribute("aria-invalid", "true");
    toast(t("errInvalidCode"), "error");
    announce(t("errInvalidCode"), true);
    return;
  }
  local.set("recentCode", parsed.code);
  app.navigate(`/meet/${parsed.code}${parsed.invite ? `?invite=${parsed.invite}` : ""}`);
}

function openNewMenu(anchor) {
  menu(anchor, [
    { icon: "bolt", label: t("startInstant"), action: () => void createAndOpen("instant") },
    { icon: "link", label: t("createForLater"), action: () => void createLater() },
    { icon: "calendar_add_on", label: t("scheduleInCalendar"), action: () => scheduleDialog({ recurring: false }) },
    { icon: "event_repeat", label: t("createRecurring"), action: () => scheduleDialog({ recurring: true }) },
    { icon: "meeting_room", label: t("createPersonalRoom"), action: () => void createPersonal() },
  ], { label: t("newMeeting"), placement: "below" });
}

function errorMessage(error, fallback) {
  const map = { signedOut: "errSignedOut", rateLimited: "errRateLimited", offline: "errOffline", network: "errServer", unavailable: "errServer", notFound: "errMeetingNotFound", expired: "errMeetingExpired", invalidRequest: fallback, notAllowed: "errNotAllowed" };
  return t(map[error?.code] || fallback);
}

function defaultSettings() {
  const g = preferences.get().general;
  return { admission: g.admission, guests: g.guests };
}

async function createAndOpen(kind) {
  try {
    const meeting = await api.createMeeting({ kind, settings: defaultSettings() });
    app.navigate(`/meet/${meeting.code}`);
  } catch (error) {
    toast(errorMessage(error, "errCreateMeeting"), "error", { actions: [{ label: t("tryAgain"), onClick: () => void createAndOpen(kind) }] });
  }
}
async function createLater() {
  try {
    const meeting = await api.createMeeting({ kind: "later", title: "", settings: defaultSettings() });
    linkDialog(meeting, t("meetingReady"));
    void refresh();
  } catch (error) { toast(errorMessage(error, "errCreateMeeting"), "error"); }
}
// "{name}'s room" needs a name: the display name, else the email's local part, else the generic title.
function personalRoomName() {
  const name = (app.account?.displayName || String(app.account?.email || "").split("@")[0] || "").trim();
  return name ? t("personalRoomTitle", { name }) : t("personalRoom");
}
async function createPersonal() {
  try {
    const meeting = await api.createMeeting({ kind: "personal", title: personalRoomName(), settings: defaultSettings() });
    linkDialog(meeting, t("personalRoom"));
    void refresh();
  } catch (error) { toast(errorMessage(error, "errCreateMeeting"), "error"); }
}

export function shareText(meeting) {
  const lines = [meeting.title || t("untitledMeeting"), ""];
  if (meeting.nextStart || meeting.startsAt) lines.push(formatDateTime(meeting.nextStart || meeting.startsAt));
  lines.push(t("joinWithLink", { link: absoluteLink(meeting) }), t("joinWithCode", { code: meeting.code }));
  return lines.join("\n");
}
export function absoluteLink(meeting) { return meeting.link?.startsWith("http") ? meeting.link : location.origin + (meeting.link || `/meet/${meeting.code}`); }
function linkByPreference(meeting) {
  const format = preferences.get().general.linkFormat;
  return format === "code" ? meeting.code : format === "details" ? shareText(meeting) : absoluteLink(meeting);
}

export function linkDialog(meeting, title) {
  const link = absoluteLink(meeting);
  const d = dialog({
    title, iconName: "link", size: "md",
    content: [
      el("p", { class: "meet-dialog-text", text: t("shareLinkHelp") }),
      el("div", { class: "mu-copy-field meet-copy-field" }, el("input", { class: "mu-input", value: link, readonly: true, "aria-label": t("meetingLink") }), iconButton("content_copy", t("copyLink"), () => void copyText(linkByPreference(meeting)))),
      el("p", { class: "mu-muted", text: t("meetingCodeIs", { code: meeting.code }) }),
    ],
    actions: [
      navigator.share ? button(t("share"), () => navigator.share({ title: meeting.title || "Munetios Meet", text: shareText(meeting) }).catch(() => {}), { iconName: "share" }) : null,
      app.signedIn ? button(t("invitePeople"), () => { d.close(); inviteDialog(meeting); }, { iconName: "person_add" }) : null,
      button(t("joinNow"), () => { d.close(); app.navigate(`/meet/${meeting.code}`); }, { primary: true, iconName: "videocam" }),
    ].filter(Boolean),
  });
}

/* ---------------------------------------------------------------- invitations */
export function inviteDialog(meeting) {
  if (!app.signedIn) return linkDialog(meeting, t("invitePeople"));
  const emails = el("textarea", { class: "mu-textarea", rows: "3", placeholder: t("inviteEmailsPlaceholder"), "aria-describedby": "inviteHelp", autocomplete: "email" });
  let hours = 168;
  const expiry = select(t("invitationExpires"), [
    { value: 24, label: t("expiresDay") }, { value: 168, label: t("expiresWeek") }, { value: 720, label: t("expiresMonth") }, { value: 2160, label: t("expires90") },
  ], hours, value => { hours = Number(value); });
  const results = el("div", { class: "meet-invite-results", "aria-live": "polite" });
  const sendButton = button(t("createInvitations"), async () => {
    const list = emails.value.split(/[\s,;]+/).map(e => e.trim()).filter(Boolean);
    if (!list.length || list.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) { emails.setAttribute("aria-invalid", "true"); toast(t("errInvalidEmails"), "error"); return; }
    sendButton.disabled = true;
    try {
      const { invitations } = await api.invite(meeting.code, list, hours);
      results.replaceChildren(...invitations.map(inv => inv.status === "unavailable"
        ? el("div", { class: "mu-row" }, el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: inv.email }), el("span", { class: "mu-row-subtitle", text: t("inviteUnavailable") })))
        : el("div", { class: "mu-row" },
          el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: inv.email }), el("span", { class: "mu-row-subtitle", text: inv.hasAccount ? t("inviteInApp", { date: formatDate(inv.expiresAt) }) : t("inviteLinkOnly", { date: formatDate(inv.expiresAt) }) })),
          iconButton("content_copy", t("copyInvitationLink"), () => void copyText(location.origin + inv.link.replace(/^https?:\/\/[^/]+/, ""))),
          iconButton("mail", t("sendWithMail"), () => openMailCompose(inv.email, meeting, location.origin + inv.link.replace(/^https?:\/\/[^/]+/, ""))))));
      emails.value = "";
      toast(t("invitationsCreated", { count: invitations.length }), "success");
    } catch (error) {
      toast(errorMessage(error, "errInvite"), "error");
    } finally { sendButton.disabled = false; }
  }, { primary: true, iconName: "send" });
  dialog({
    title: t("invitePeople"), iconName: "person_add", size: "md",
    content: [field(t("inviteEmails"), emails), el("p", { class: "mu-muted", id: "inviteHelp", text: t("inviteHelp") }), field(t("invitationExpires"), expiry), results],
    actions: [button(t("copyLink"), () => void copyText(linkByPreference(meeting)), { iconName: "link" }), sendButton],
  });
}
// Munetios Mail reads the compose request from the URL fragment, which never reaches a server.
export function openMailCompose(to, meeting, link) {
  const body = `${t("mailInviteBody", { title: meeting.title || t("untitledMeeting") })}\n\n${meeting.nextStart || meeting.startsAt ? formatDateTime(meeting.nextStart || meeting.startsAt) + "\n" : ""}${link}\n\n${t("joinWithCode", { code: meeting.code })}`;
  const fragment = new URLSearchParams({ to, subject: t("mailInviteSubject", { title: meeting.title || t("untitledMeeting") }), body });
  window.open(`/mail/#compose&${fragment.toString()}`, "_blank", "noopener,noreferrer");
}

/* ---------------------------------------------------------------- scheduling */
const RECURRENCE = ["daily", "weekdays", "weekly", "biweekly", "monthly"];
function pad(n) { return String(n).padStart(2, "0"); }
export function scheduleDialog({ recurring = false, existing = null } = {}) {
  const start = existing?.startsAt ? new Date(existing.startsAt) : new Date(Math.ceil((Date.now() + 15 * 60000) / (30 * 60000)) * 30 * 60000);
  let date = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  let time = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  let duration = existing?.durationMin || 60;
  let recurrence = existing?.recurrence || (recurring ? "weekly" : "");
  const title = el("input", { class: "mu-input", type: "text", maxlength: "200", value: existing?.title || "", placeholder: t("titlePlaceholder"), autocomplete: "off" });
  const description = el("textarea", { class: "mu-textarea", rows: "3", maxlength: "4000", placeholder: t("descriptionPlaceholder") });
  description.value = existing?.description || "";
  const dateField = el("button", { type: "button", class: "mu-picker-field", "data-mu-picker": "date", "data-value": date, "aria-label": t("date") });
  dateField.addEventListener("mu-pick", event => { if (event.detail.value) date = event.detail.value; });
  const timeField = el("button", { type: "button", class: "mu-picker-field", "data-mu-picker": "time", "data-value": time, "aria-label": t("time") });
  timeField.addEventListener("mu-pick", event => { if (event.detail.value) time = event.detail.value; });
  const durationSelect = select(t("duration"), [15, 30, 45, 60, 90, 120, 180, 240].map(m => ({ value: m, label: t("minutesCount", { count: m }) })), duration, v => { duration = Number(v); });
  const recurrenceSelect = select(t("repeats"), [{ value: "", label: t("doesNotRepeat") }, ...RECURRENCE.map(r => ({ value: r, label: t("repeat_" + r) }))], recurrence, v => { recurrence = v; });
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const d = dialog({
    title: existing ? t("editMeeting") : recurring ? t("createRecurring") : t("scheduleMeeting"), iconName: recurring ? "event_repeat" : "calendar_add_on", size: "md",
    content: [
      field(t("title"), title), field(t("description"), description),
      el("div", { class: "meet-field-row" }, el("div", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("date") }), dateField), el("div", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("time") }), timeField)),
      el("div", { class: "meet-field-row" }, field(t("duration"), durationSelect), field(t("repeats"), recurrenceSelect)),
      el("p", { class: "mu-muted", text: t("timeZoneIs", { zone: timeZone }) }),
    ],
    actions: [button(t("cancel"), () => d.close()), button(existing ? t("save") : t("schedule"), () => void submit(), { primary: true, iconName: "event_available" })],
  });
  setTimeout(() => title.focus(), 60);
  async function submit() {
    const [y, m, dd] = date.split("-").map(Number);
    const [hh, mm] = time.split(":").map(Number);
    const startsAt = new Date(y, m - 1, dd, hh, mm).getTime();
    const body = { title: title.value.trim(), description: description.value.trim(), startsAt, durationMin: duration, recurrence: recurrence || null, timeZone };
    try {
      const meeting = existing
        ? await api.updateMeeting(existing.code, body)
        : await api.createMeeting({ kind: recurrence ? "recurring" : "scheduled", ...body, settings: defaultSettings() });
      d.close();
      toast(existing ? t("meetingUpdated") : t("meetingScheduled"), "success");
      scheduledDialog(meeting);
      void refresh();
    } catch (error) { toast(errorMessage(error, "errSchedule"), "error"); }
  }
}
function scheduledDialog(meeting) {
  const d = dialog({
    title: t("meetingScheduled"), iconName: "event_available", size: "md",
    content: [
      el("p", { class: "meet-dialog-title-text", text: meeting.title || t("untitledMeeting") }),
      el("p", { class: "mu-muted", text: `${formatDateTime(meeting.nextStart || meeting.startsAt)}${meeting.recurrence ? " · " + t("repeat_" + meeting.recurrence) : ""}` }),
      el("div", { class: "mu-copy-field meet-copy-field" }, el("input", { class: "mu-input", value: absoluteLink(meeting), readonly: true, "aria-label": t("meetingLink") }), iconButton("content_copy", t("copyLink"), () => void copyText(linkByPreference(meeting)))),
    ],
    actions: [
      button(t("downloadIcs"), () => downloadIcs(meeting), { iconName: "download" }),
      button(t("invitePeople"), () => { d.close(); inviteDialog(meeting); }, { iconName: "person_add" }),
      button(t("addToCalendar"), () => { d.close(); openInCalendar(meeting); }, { primary: true, iconName: "calendar_month" }),
    ],
  });
}
// Munetios Calendar is local-first and end-to-end encrypted, so Meet can't write events on the server.
// It hands the meeting to Calendar, which opens its event editor prefilled; the person saves it there.
export function openInCalendar(meeting) {
  const start = new Date(meeting.nextStart || meeting.startsAt || Date.now());
  const end = new Date(start.getTime() + (meeting.durationMin || 60) * 60000);
  const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const params = new URLSearchParams({
    meetTitle: meeting.title || t("untitledMeeting"), meetDate: ymd(start), meetEndDate: ymd(end), meetStart: hm(start), meetEnd: hm(end),
    meetUrl: absoluteLink(meeting), meetCode: meeting.code, meetRepeat: meeting.recurrence || "",
  });
  window.open(`/calendar/#${params.toString()}`, "_blank", "noopener,noreferrer");
}
export function downloadIcs(meeting) {
  const start = new Date(meeting.nextStart || meeting.startsAt || Date.now());
  const end = new Date(start.getTime() + (meeting.durationMin || 60) * 60000);
  const stamp = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = s => String(s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, m => "\\" + m);
  const rrule = { daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY" }[meeting.recurrence];
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Munetios//Munetios Meet//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${meeting.code}@meet.munetios.com`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(meeting.title || t("untitledMeeting"))}`, `DESCRIPTION:${esc(shareText(meeting))}`, `URL:${absoluteLink(meeting)}`, `LOCATION:${esc(absoluteLink(meeting))}`,
    rrule ? `RRULE:${rrule}` : null, "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean);
  downloadBlob(new Blob([lines.join("\r\n")], { type: "text/calendar" }), `${safeFileName(meeting.title || "Munetios Meet")}.ics`);
}

/* ---------------------------------------------------------------- dashboard */
async function refresh() {
  try {
    const next = await api.dashboard();
    notifyChanges(dashboard, next);
    dashboard = next;
  } catch (error) {
    if (error instanceof ApiError && error.code === "signedOut") dashboard = null;
    else if (!dashboard) dashboard = { error: true };
  }
  renderSections();
}

// New invitations and reminders for meetings that start soon.
function notifyChanges(before, after) {
  const notes = preferences.get().notifications;
  const seen = new Set(local.get("seenInvitations", []));
  const fresh = (after.invitations || []).filter(inv => !seen.has(inv.invitationId));
  if (fresh.length) {
    if (before && notes.invitations) {
      void sounds.play("invitationIncoming");
      toast(t("newInvitation", { name: fresh[0].inviter || t("someone"), title: fresh[0].title || t("untitledMeeting") }), "info");
      desktopNotify(t("newInvitationTitle"), t("newInvitation", { name: fresh[0].inviter || t("someone"), title: fresh[0].title || t("untitledMeeting") }));
    }
    for (const inv of fresh) seen.add(inv.invitationId);
    local.set("seenInvitations", [...seen].slice(-500));
  }
  if (notes.reminders) {
    const reminded = new Set(local.get("reminded", []));
    for (const m of after.upcoming || []) {
      const key = `${m.code}:${m.nextStart}`;
      const minutes = (m.nextStart - Date.now()) / 60000;
      if (minutes <= notes.reminderMinutes && minutes > -5 && !reminded.has(key)) {
        reminded.add(key);
        toast(t("meetingStartsSoon", { title: m.title || t("untitledMeeting"), time: formatTime(m.nextStart) }), "info", { actions: [{ label: t("join"), onClick: () => app.navigate(`/meet/${m.code}`) }] });
        desktopNotify(t("reminderTitle"), t("meetingStartsSoon", { title: m.title || t("untitledMeeting"), time: formatTime(m.nextStart) }));
      }
    }
    local.set("reminded", [...reminded].slice(-200));
  }
}
export function desktopNotify(title, body) {
  if (!preferences.get().notifications.desktop || typeof Notification === "undefined" || Notification.permission !== "granted" || document.visibilityState === "visible") return;
  try { new Notification(title, { body, icon: "/meet/icons/meet-icon-192.png", silent: true }); } catch { /* notifications unavailable */ }
}

function renderSections() {
  renderCalendar();
  const host = document.getElementById("homeSections");
  if (!host) return;
  if (!app.signedIn) {
    host.replaceChildren(
      el("section", { class: "meet-card mu-glass liquid-glass meet-card-wide" },
        el("div", { class: "meet-card-head" }, el("span", { class: "mu-icon-circle" }, icon("account_circle")), el("h2", { text: t("signedOutTitle") })),
        el("p", { class: "mu-muted", text: t("guestHostingText") }),
        el("div", { class: "meet-card-actions" }, el("a", { class: "mu-btn mu-btn-primary", href: `/signin?continue=${encodeURIComponent("/meet/")}` }, icon("login"), el("span", { text: t("signIn") })), button(t("settings"), () => void openSettings(), { iconName: "settings" }))),
      dashboard?.upcoming?.length ? section("event_upcoming", t("upcoming"), dashboard.upcoming.map(m => meetingCard(m, { showTime: true })), null, "upcoming") : null,
      dashboard?.personal ? personalCard(dashboard.personal) : null,
      dashboard?.scheduled?.length ? section("calendar_month", t("scheduled"), dashboard.scheduled.map(m => meetingCard(m, { showTime: true })), null, "scheduled") : null,
      featureCards());
    return;
  }
  if (!dashboard) { host.replaceChildren(el("div", { class: "meet-card mu-glass liquid-glass meet-skeleton", "aria-busy": "true" }, el("span", { class: "mu-visually-hidden", text: t("loading") }))); return; }
  if (dashboard.error) {
    host.replaceChildren(el("section", { class: "meet-card mu-glass liquid-glass meet-card-wide" }, emptyState("cloud_off", t("errDashboard"), t("errDashboardDetail"), button(t("tryAgain"), () => void refresh(), { iconName: "refresh" }))));
    return;
  }
  const d = dashboard;
  host.replaceChildren(
    d.invitations.length ? section("mail", t("invitations"), d.invitations.map(invitationCard), null, "invitations") : null,
    section("event_upcoming", t("upcoming"), d.upcoming.slice(0).map(m => meetingCard(m, { showTime: true })), emptyState("event_available", t("noUpcoming"), t("noUpcomingDetail")), "upcoming"),
    personalCard(d.personal),
    section("calendar_month", t("scheduled"), d.scheduled.map(m => meetingCard(m, { showTime: true })), emptyState("calendar_today", t("noScheduled"), null, button(t("scheduleMeeting"), () => scheduleDialog({}), { iconName: "calendar_add_on" })), "scheduled"),
    section("bookmark", t("savedLinks"), d.saved.map(savedCard), emptyState("bookmark_add", t("noSaved"), t("noSavedDetail")), "saved", iconButton("bookmark_add", t("saveALink"), () => void saveLinkDialog())),
  );
}

function featureCards() {
  const items = [["lock", t("featurePrivate"), t("featurePrivateText")], ["groups", t("featureActivities"), t("featureActivitiesText")], ["closed_caption", t("featureAccessible"), t("featureAccessibleText")]];
  return el("div", { class: "meet-feature-grid" }, items.map(([iconName, title, text]) => el("article", { class: "meet-card mu-glass liquid-glass" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), el("h3", { text: title }), el("p", { class: "mu-muted", text }))));
}

function section(iconName, title, cards, empty, id, action = null) {
  const list = cards.filter(Boolean);
  return el("section", { class: "meet-card mu-glass liquid-glass", "aria-labelledby": "section-" + id },
    el("div", { class: "meet-card-head" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), el("h2", { id: "section-" + id, text: title }), list.length ? el("span", { class: "mu-badge", text: String(list.length) }) : null, action),
    list.length ? el("ul", { class: "meet-list", role: "list" }, list.map(card => el("li", {}, card))) : empty);
}

function whenText(m) {
  const start = m.nextStart || m.startsAt;
  if (!start) return m.kind === "personal" ? t("alwaysAvailable") : t("noFixedTime");
  const minutes = (start - Date.now()) / 60000;
  if (minutes < 0 && minutes > -(m.durationMin || 60)) return t("happeningNow");
  if (minutes >= 0 && minutes < 60) return t("startsIn", { time: relativeTime(start) });
  return formatDateTime(start);
}

function meetingCard(m, { showTime = false, recent = false } = {}) {
  const meta = [recent ? t("joinedAt", { time: formatDateTime(m.joinedAt) }) : showTime ? whenText(m) : null, m.recurrence ? t("repeat_" + m.recurrence) : null, !m.isHost && m.organizer ? t("organizedBy", { name: m.organizer }) : null].filter(Boolean).join(" · ");
  return el("div", { class: "meet-meeting-row" },
    el("div", { class: "meet-meeting-icon", "aria-hidden": "true" }, icon(m.live ? "radio_button_checked" : m.recurrence ? "event_repeat" : m.kind === "personal" ? "meeting_room" : "videocam")),
    el("div", { class: "meet-meeting-info" },
      el("span", { class: "meet-meeting-title" }, el("span", { text: m.title || t("untitledMeeting") }), m.live ? el("span", { class: "mu-badge mu-badge-success", text: t("live") }) : null),
      el("span", { class: "meet-meeting-meta mu-muted", text: meta || m.code })),
    el("div", { class: "meet-meeting-actions" },
      button(t("join"), () => app.navigate(`/meet/${m.code}`), { class: m.live ? "mu-btn-primary" : "", iconName: "login" }),
      iconButton("more_vert", t("moreOptionsFor", { title: m.title || t("untitledMeeting") }), event => meetingMenu(event.currentTarget, m), { "aria-haspopup": "menu" })));
}

function meetingMenu(anchor, m) {
  menu(anchor, [
    { icon: "content_copy", label: t("copyLink"), action: () => void copyText(linkByPreference(m)) },
    { icon: "person_add", label: t("invitePeople"), action: () => inviteDialog(m), disabled: !m.isHost },
    navigator.share ? { icon: "share", label: t("share"), action: () => navigator.share({ title: m.title || "Munetios Meet", text: shareText(m) }).catch(() => {}) } : null,
    m.startsAt ? { icon: "calendar_month", label: t("addToCalendar"), action: () => openInCalendar(m) } : null,
    m.startsAt ? { icon: "download", label: t("downloadIcs"), action: () => downloadIcs(m) } : null,
    app.signedIn ? { icon: "bookmark_add", label: t("saveLink"), action: () => void api.saveLink(m.code, m.title || "").then(() => { toast(t("linkSaved"), "success"); void refresh(); }, error => toast(errorMessage(error, "errSave"), "error")) } : null,
    m.isHost && !m.startsAt ? { icon: "edit", label: t("renameMeeting"), action: () => void renameMeeting(m) } : null,
    m.isHost && m.startsAt ? { icon: "edit", label: t("editMeeting"), action: () => scheduleDialog({ existing: m, recurring: Boolean(m.recurrence) }) } : null,
    m.isHost ? "sep" : null,
    m.isHost ? { icon: "delete", label: t("deleteMeeting"), danger: true, action: () => void deleteMeeting(m) } : null,
  ].filter(Boolean), { label: m.title || t("untitledMeeting") });
}
// Personal rooms and unscheduled meetings have no date or time to edit, only a name.
async function renameMeeting(m) {
  const value = await promptDialog({ title: t("renameMeeting"), label: t("meetingName"), value: m.title || "", iconName: "edit", confirm: t("save"), maxLength: 200 });
  if (value === null) return;
  const title = value.trim();
  if (!title || title === m.title) return;
  try { await api.updateMeeting(m.code, { title }); toast(t("meetingRenamed"), "success"); void refresh(); }
  catch (error) { toast(errorMessage(error, "errRename"), "error", { actions: [{ label: t("tryAgain"), onClick: () => void renameMeeting(m) }] }); }
}
async function deleteMeeting(m) {
  const ok = await confirmDialog({ title: t("deleteMeetingTitle"), message: t("deleteMeetingText"), confirm: t("delete"), danger: true, iconName: "delete" });
  if (!ok) return;
  try { await api.deleteMeeting(m.code); toast(t("meetingDeleted"), "success"); void refresh(); }
  catch (error) { toast(errorMessage(error, "errDelete"), "error"); }
}

function invitationCard(inv) {
  const row = el("div", { class: "meet-meeting-row meet-invitation" },
    el("div", { class: "meet-meeting-icon", "aria-hidden": "true" }, icon("mail")),
    el("div", { class: "meet-meeting-info" },
      el("span", { class: "meet-meeting-title", text: inv.title || t("untitledMeeting") }),
      el("span", { class: "meet-meeting-meta mu-muted", text: [t("invitedBy", { name: inv.inviter || t("someone") }), inv.nextStart ? formatDateTime(inv.nextStart) : null].filter(Boolean).join(" · ") })),
    el("div", { class: "meet-meeting-actions" },
      button(t("decline"), () => void respond("decline")),
      button(t("accept"), () => void respond("accept"), { primary: true })));
  async function respond(response) {
    try {
      const result = await api.respondInvitation(inv.invitationId, response);
      if (response === "accept") { toast(t("invitationAccepted"), "success"); if (inv.live) app.navigate(`/meet/${result.code || inv.code}`); }
      else toast(t("invitationDeclinedToast"), "info");
      void refresh();
    } catch (error) { toast(errorMessage(error, error?.code === "expired" ? "errInvitationExpired" : "errGeneric"), "error"); }
  }
  return row;
}

function personalCard(personal) {
  return el("section", { class: "meet-card mu-glass liquid-glass meet-personal", "aria-labelledby": "section-personal" },
    el("div", { class: "meet-card-head" }, el("span", { class: "mu-icon-circle" }, icon("meeting_room")), el("h2", { id: "section-personal", text: t("personalRoom") })),
    personal
      ? [el("div", { class: "meet-personal-name" }, el("span", { class: "meet-dialog-title-text", text: personal.title || t("personalRoom") }), iconButton("edit", t("renameMeeting"), () => void renameMeeting(personal))),
        el("p", { class: "mu-muted", text: t("personalRoomText") }),
        el("div", { class: "mu-copy-field meet-copy-field" }, el("input", { class: "mu-input", value: absoluteLink(personal), readonly: true, "aria-label": t("meetingLink") }), iconButton("content_copy", t("copyLink"), () => void copyText(linkByPreference(personal)))),
        el("div", { class: "meet-card-actions" }, button(t("invitePeople"), () => inviteDialog(personal), { iconName: "person_add" }), button(t("startMeeting"), () => app.navigate(`/meet/${personal.code}`), { primary: true, iconName: "videocam" }))]
      : [el("p", { class: "mu-muted", text: t("personalRoomEmpty") }), el("div", { class: "meet-card-actions" }, button(t("createPersonalRoom"), () => void createPersonal(), { primary: true, iconName: "add" }))]);
}

function savedCard(s) {
  return el("div", { class: "meet-meeting-row" },
    el("div", { class: "meet-meeting-icon", "aria-hidden": "true" }, icon("bookmark")),
    el("div", { class: "meet-meeting-info" },
      el("span", { class: "meet-meeting-title" }, el("span", { text: s.label || s.title || s.code }), s.live ? el("span", { class: "mu-badge mu-badge-success", text: t("live") }) : null),
      el("span", { class: "meet-meeting-meta mu-muted", text: s.available ? s.code : t("linkUnavailable") })),
    el("div", { class: "meet-meeting-actions" },
      button(t("join"), () => app.navigate(`/meet/${s.code}`), { iconName: "login", disabled: !s.available }),
      iconButton("delete", t("removeSaved"), () => void api.removeSaved(s.code).then(() => { toast(t("savedRemoved"), "success"); void refresh(); }, error => toast(errorMessage(error, "errSave"), "error")))));
}

async function saveLinkDialog() {
  const value = await promptDialog({ title: t("saveALink"), label: t("codeOrLink"), iconName: "bookmark_add", placeholder: t("codePlaceholder"), confirm: t("save") });
  if (value === null) return;
  const parsed = parseCode(value);
  if (!parsed) { toast(t("errInvalidCode"), "error"); return; }
  const label = await promptDialog({ title: t("saveALink"), label: t("label"), iconName: "label", confirm: t("save") });
  try { await api.saveLink(parsed.code, label || ""); toast(t("linkSaved"), "success"); void refresh(); }
  catch (error) { toast(errorMessage(error, "errSave"), "error"); }
}
