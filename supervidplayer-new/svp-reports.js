/*!
 * New SuperVidPlayer Report history (/report-history): the reports someone sent, and what happened to them.
 * bootstrap.js loads it with components/reports.html.
 *
 *   /report-history                  all of them, newest first
 *   /report-history?status=pending   one status (their names are in STATES)
 *   /report-history?type=comment     only videos, channels, posts, or comments
 *   /report-history?q=               only what matches
 *
 * GET /library/reports has them, and POST takes one back or asks for another review. Reports belong to an account.
 */
import { link, note, shape } from "./svp-explore.js";
import { openDialog, request, whatFailed } from "./svp-search.js";
import { avatar, bone, channelAddress, choiceChips, clock, confirm, el, field, goes, own, picture, safeMedia, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const some = (key, n) => t(`${key}${new Intl.PluralRules(ui.locale).select(n) === "one" ? "One" : "Other"}`, { n: number(n) });
const day = (value) => { const date = new Date(value || ""); return Number.isFinite(+date) ? new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(date) : ""; };
const moment = (value) => new Intl.DateTimeFormat(ui.locale, { dateStyle: "long", timeStyle: "short", hour12: true }).format(new Date(value));
const timeOf = (report) => Date.parse(report.createdAt) || 0;
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);

const STATES = { all: "inbox", pending: "clock", reviewed: "eye", action_taken: "shield-check", no_violation: "circle-minus", withdrawn: "undo-2" };
const TYPES = { all: "flag", video: "clapperboard", channel: "square-user", post: "message-square", comment: "message-circle" };
const SORTS = { newest: (a, b) => timeOf(b) - timeOf(a), oldest: (a, b) => timeOf(a) - timeOf(b) };
const PAGE = 48; // cards drawn at a time; more come while scrolling

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "reports";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const one = (name, all) => (Object.hasOwn(all, params.get(name) || "") ? params.get(name) : "all");
  return { status: one("status", STATES), type: one("type", TYPES), q: (params.get("q") || "").trim() };
}
const addressOf = ({ status = "all", type = "all", q = "" }) => pages.reports({ ...(status !== "all" && { status }), ...(type !== "all" && { type }), ...(q && { q }) });
/** Changes the address without a step for Back. */
function choose(values) {
  history.replaceState(history.state, "", addressOf({ ...readAddress(), ...values }));
  drawnTo = PAGE;
  if (reports) draw();
  else drawChoices();
}

/* ------------------------------------------------------------- the page */
let parts;
let search;
let reports = null;
let loading = null;
let here = false; // is this page the one that shows?
let sort = "newest";
let drawnTo = PAGE;
const cards = new Map(); // id -> { node, sign }
const opened = new Set(); // the ones with their details open

// Reports keep the reason's name from the dialog (reportSpam); older ones have what was written
const reasonOf = ({ reason }) => { const words = t(reason); return words && words !== reason ? words : reason; };
/** What the status is called. An appeal about someone's own channel is accepted or declined. */
const stateName = ({ appeal, status }) => t(appeal && status === "action_taken" ? "svpRepAppealAccepted" : appeal && status === "no_violation" ? "svpRepAppealDeclined" : `svpRepHistStatus_${status}`);
const typeName = ({ appeal, type }) => t(appeal ? "svpRepHistChannelAppeal" : `svpRepHistKind_${type}`);
/** What was reported: { address, title, by, art, quote }. */
function subject({ target, targetKind, targetId, type }) {
  if (!target || target.unavailable) return { title: t("svpRepHistTargetUnavailable"), art: ui.icon("eye-off") };
  if (type === "video") return { address: pages.watch({ v: target.id }), title: target.title, by: target.channelName, video: true, art: picture(safeMedia(target.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))), length: target.durationSeconds };
  if (type === "channel") return { address: channelAddress(target.id, target.username), title: target.name, by: target.username ? `@${target.username}` : "", face: true, art: avatar(target.name, target.profilePictureUrl, "mx-avatar-lg") };
  const post = (channel, id, more) => channelAddress(channel?.id, channel?.username, { tab: "posts", post: id, ...more });
  if (type === "post") return { address: target.channel ? post(target.channel, target.id) : "", title: target.text, quote: true, by: target.channel?.name ? t("svpRepHistPostBy", { name: target.channel.name }) : "", art: ui.icon(TYPES.post) };
  return {
    address: target.parentKind === "video" ? pages.watch({ v: target.parentId, lc: targetId }) : target.parentChannel ? post(target.parentChannel, target.parentId, { comments: "1", lc: targetId }) : "",
    title: target.text, quote: true, by: target.authorName ? t("svpRepHistCommentBy", { name: target.authorName }) : "", art: ui.icon(targetKind === "post-comment" ? TYPES.post : TYPES.comment),
  };
}
const ofType = (type) => reports.filter((report) => type === "all" || report.type === type);
/** What the address asks for. */
function found() {
  const { status, type, q } = readAddress();
  const words = plain(q);
  return ofType(type).filter((report) => (status === "all" || report.status === status)
    && (!words || plain([subject(report).title, subject(report).by, reasonOf(report), report.explanation].join(" ")).includes(words))).sort(SORTS[sort]);
}

/* ------------------------------------------------------------- one report */
/** How far it is: [text, date, "done", "now" or "next"]. */
function stepsOf(report) {
  const { status, createdAt, reviewedAt, withdrawnAt, reviewAppeal } = report;
  const steps = [[t("svpRepHistSent"), createdAt, "done"]];
  const decided = ["action_taken", "no_violation"].includes(status);
  if (status === "withdrawn") return [...steps, [stateName(report), withdrawnAt, "done"]];
  const again = String(reviewAppeal?.status || "").toLowerCase();
  if (reviewAppeal && !decided) steps.push([t("svpRepHistAppealRequested"), reviewAppeal.submittedAt, "done"], [t("svpRepAgainNow"), "", "now"]);
  else steps.push([t(status === "pending" ? "svpRepHistStatus_pending" : "svpRepHistStatus_reviewed"), status === "pending" ? "" : reviewedAt, decided ? "done" : "now"]);
  steps.push(decided ? [stateName(report), "", "done"] : [t("svpRepHistDecision"), "", "next"]);
  if (reviewAppeal && decided) steps.push(["rejected", "declined"].includes(again) ? [t("svpRepAgainKept"), "", "done"] : [t("svpRepHistAppealRequested"), reviewAppeal.submittedAt, "now"]);
  return steps;
}
function makeCard(report) {
  const { address, title, by, art, quote, video, face, length } = subject(report);
  const media = el(address ? "a" : "span", `svp-rep-art${video ? " is-video" : face ? " is-face" : ""}`, [art, length ? el("span", "svp-result-time", clock(length)) : null]);
  if (address) { media.tabIndex = -1; media.setAttribute("aria-hidden", "true"); goes(media, address); }
  const name = own(title || "—");
  const heading = el("h3", quote ? "is-quote" : "", address ? goes(el("a", "svp-rep-link", name), address) : name);
  const state = el("span", `svp-rep-state is-${report.status}`, [ui.icon(STATES[report.status] || STATES.pending), el("span", "", stateName(report))]);
  const steps = el("ol", "svp-rep-steps", stepsOf(report).map(([words, date, how]) => {
    const step = el("li", `is-${how}`, [el("span", "svp-rep-dot", how === "done" ? ui.icon("check") : null), el("span", "svp-rep-step", [el("span", "", words), date ? el("span", "svp-result-facts", day(date)) : null])]);
    if (how === "now") step.setAttribute("aria-current", "step");
    return step;
  }));

  const row = (key, value) => (value ? [el("dt", "", t(key)), el("dd", "", value)] : []);
  const said = report.decision && !/^[a-z_]+$/.test(report.decision) ? own(report.decision) : null; // some are only the action's code name
  const facts = el("dl", "svp-rep-facts", [
    ...row("svpRepHistReason", own(reasonOf(report))),
    ...row("svpRepHistDetails", report.explanation ? own(report.explanation) : t("svpRepHistNoDetails")),
    ...row("svpRepHistSent", report.createdAt && moment(report.createdAt)),
    ...row("svpRepHistReviewedOn", report.reviewedAt && moment(report.reviewedAt)),
    ...row("svpRepHistDecision", said),
    ...row("svpRepHistWithdrawnOn", report.withdrawnAt && moment(report.withdrawnAt)),
    ...row("svpRepHistAppealLabel", report.reviewAppeal?.submittedAt && t("svpRepHistAppealPending", { date: moment(report.reviewAppeal.submittedAt) })),
    ...row("svpRepHistAppealReasonLabel", report.reviewAppeal?.reason && own(report.reviewAppeal.reason)),
  ]);
  facts.id = `svpReport-${report.id}`;
  facts.hidden = !opened.has(report.id);
  const more = textButton("mx-btn svp-rep-more", "chevron-down", t("svpRepHistShowDetails"));
  more.setAttribute("aria-controls", facts.id);
  more.setAttribute("aria-expanded", String(!facts.hidden));
  more.addEventListener("click", () => {
    facts.hidden = !facts.hidden;
    more.setAttribute("aria-expanded", String(!facts.hidden));
    opened[facts.hidden ? "delete" : "add"](report.id);
  });
  const act = (icon, key, run, className = "mx-btn") => {
    const button = textButton(className, icon, t(key));
    button.addEventListener("click", () => run(report, button));
    return button;
  };
  const node = el("li", "svp-rep-card liquid-glass", [
    el("div", "svp-rep-top", [media, el("div", "svp-rep-words", [
      el("div", "svp-rep-marks", [el("span", "svp-rep-kind", [ui.icon(TYPES[report.type] || "flag"), el("span", "", typeName(report))]), state]),
      heading,
      by ? el("p", "svp-result-facts", own(by)) : null,
      el("p", "svp-rep-reason", [own(reasonOf(report)), " · ", t("svpRepHistReported", { date: day(report.createdAt) })]),
    ])]),
    steps,
    facts,
    el("div", "svp-rep-acts", [
      more,
      report.canAppeal ? act("message-square-reply", "svpRepHistAppeal", askAgain, "mx-btn mx-btn-filled") : null,
      report.canWithdraw ? act("undo-2", "svpRepHistWithdraw", takeBack) : null,
    ]),
  ]);
  node.dataset.report = report.id;
  return node;
}
function cardOf(report) {
  const sign = JSON.stringify([ui.locale, report]);
  const known = cards.get(report.id);
  if (known?.sign === sign) return known.node;
  const node = makeCard(report);
  ui.enhance(node);
  cards.set(report.id, { node, sign });
  return node;
}

/* ------------------------------------------------------------- taking one back, and another review */
async function send(report, body) {
  try {
    const { report: next } = await request("/library/reports", { method: "POST", body: { id: report.id, ...body } });
    reports = reports?.map((one) => (one.id === next.id ? next : one)) || null;
    if (isOpen() && reports) draw();
    cards.get(report.id)?.node.querySelector(".svp-rep-more")?.focus({ preventScroll: true });
  } catch (error) {
    if (error.status === 409) void load(true, false); // it was reviewed or taken back meanwhile
    throw error;
  }
}
const takeBack = (report, button) => confirm({
  id: "svpReportWithdraw", icon: "undo-2", title: t("svpRepHistWithdrawTitle"), body: t("svpRepHistWithdrawBody"), action: t("svpRepHistWithdraw"), returnTo: button, fail: "svpRepHistSaveFailed",
  async act() {
    await send(report, { action: "withdraw" });
    ui.toast(t("svpRepHistWithdrawn"), { icon: "undo-2" });
  },
});
function askAgain(report, button) {
  const why = field("textarea", t("svpRepHistAppealReason"));
  why.input.rows = 4;
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const go = textButton("mx-btn mx-btn-filled", "send", t("svpRepHistAppealSend"));
  // What was written stays if the dialog closes
  const modal = openDialog("svpReportAgain", "message-square-reply", t("svpRepHistAppealTitle"), [el("p", "svp-search-explain", t("svpRepHistAppealBody")), why.box, error], [go], button, { keep: report.id });
  why.input.addEventListener("input", () => { error.textContent = ""; });
  go.addEventListener("click", async () => {
    const reason = why.input.value.trim();
    if (!reason) { error.textContent = t("svpRepHistAppealEmpty"); return why.input.focus(); }
    go.disabled = true;
    error.textContent = "";
    try {
      await send(report, { action: "appeal", reason });
      window.MunetiosUI.closeModal(modal);
      ui.toast(t("svpRepHistAppealSent"), { icon: "check" });
    } catch (problem) {
      console.error("SuperVidPlayer could not ask for another review", problem);
      error.textContent = t("svpRepHistSaveFailed");
    }
    go.disabled = false;
  });
}

/* ------------------------------------------------------------- drawing */
/** Puts these in a box, without touching the ones that are there already. */
function fill(box, nodes) {
  for (const node of [...box.children]) if (!nodes.includes(node)) node.remove();
  nodes.forEach((node, index) => { if (box.children[index] !== node) box.insertBefore(node, box.children[index] || null); });
}
const groups = new Map(); // month -> its section
function grouped(list) {
  const months = new Map();
  for (const report of list) {
    const name = timeOf(report) ? new Intl.DateTimeFormat(ui.locale, { month: "long", year: "numeric" }).format(timeOf(report)) : "";
    if (!months.has(name)) months.set(name, []);
    months.get(name).push(report);
  }
  return [...months];
}
/** The status, the type, and the search that are chosen. Without reports there are no numbers. */
function drawChoices() {
  const { status, type, q } = readAddress();
  const those = reports && ofType(type);
  for (const tile of parts.states.children) {
    tile.setAttribute("aria-pressed", String(tile.value === status));
    const words = those ? number(those.filter((report) => tile.value === "all" || report.status === tile.value).length) : "–";
    if (tile.many.textContent !== words) tile.many.textContent = words;
  }
  for (const chip of parts.types.children) chip.setAttribute("aria-pressed", String(chip.value === type));
  if (search.value.trim() !== q) search.value = q;
}
let empty = { sign: "", node: null };
function emptyNote() {
  const sign = JSON.stringify([ui.locale, reports.length > 0]);
  if (empty.sign === sign) return empty.node;
  let node;
  if (reports.length) {
    const button = textButton("mx-btn mx-btn-filled", "filter-x", t("svpRepHistClearFilters"));
    button.addEventListener("click", () => { choose({ status: "all", type: "all", q: "" }); parts.title.focus({ preventScroll: true }); });
    node = note("search-x", t("svpRepHistNoMatch"), "", button);
  } else node = note("flag", t("svpRepHistEmpty"), t("svpRepHistEmptyBody"), link("mx-btn mx-btn-filled", "house", t("home"), pages.home()));
  ui.enhance(node);
  empty = { sign, node };
  return node;
}
function draw() {
  const list = found();
  const focused = document.activeElement;
  const nodes = grouped(list.slice(0, drawnTo)).map(([name, those]) => {
    let group = groups.get(name);
    if (!group) {
      const heading = el("h2", "", name);
      heading.hidden = !name;
      group = el("section", "svp-rep-month", [heading, el("ul", "svp-rep-list")]);
      groups.set(name, group);
    }
    fill(group.lastChild, those.map(cardOf));
    return group;
  });
  fill(parts.view, nodes.length ? nodes : [emptyNote()]);
  if (focused !== document.body && !focused?.isConnected) parts.title.focus({ preventScroll: true });
  parts.end.hidden = list.length <= drawnTo;
  parts.states.hidden = parts.tools.hidden = !reports.length;
  drawChoices();
  const { status, type, q } = readAddress();
  const said = reports.length && (status !== "all" || type !== "all" || q) ? some("svpRepHistCount", list.length) : "";
  if (parts.status.textContent !== said) parts.status.textContent = said;
}

/* ------------------------------------------------------------- loading */
function drawBones() {
  parts.states.hidden = parts.tools.hidden = false;
  parts.end.hidden = true;
  parts.view.replaceChildren(el("ul", "svp-rep-list", Array.from({ length: 4 }, () => {
    const item = el("li", "svp-rep-card liquid-glass", [el("div", "svp-rep-top", [bone("svp-rep-art is-video"), el("div", "svp-rep-words", [bone("svp-bone is-name"), bone("svp-bone is-title"), bone("svp-bone is-short")])]), bone("svp-bone svp-rep-bone")]);
    item.setAttribute("aria-hidden", "true");
    return item;
  })));
  parts.status.textContent = t("loading");
  drawChoices();
}
/** `silent` keeps what's on screen until it's here. */
async function load(silent = false, say = true) {
  loading?.abort();
  const mine = loading = new AbortController();
  silent &&= Boolean(reports);
  parts.message.hidden = true;
  parts.message.replaceChildren();
  if (!silent) { reports = null; cards.clear(); groups.clear(); drawBones(); }
  try {
    await settings.sure();
    if (!settings.signedIn()) return loading === mine && drawGuest();
    const { reports: all = [] } = await request("/library/reports", { signal: AbortSignal.any([mine.signal, AbortSignal.timeout(60000)]) });
    if (loading !== mine) return;
    reports = all;
    parts.status.textContent = "";
    if (isOpen()) draw();
  } catch (error) {
    if (loading !== mine) return;
    console.error("SuperVidPlayer could not load the reports", error);
    if (silent) return say && ui.toast(t("svpRepHistLoadFailed"), { type: "error" });
    parts.view.replaceChildren(); // the statuses, the types and the search stay
    parts.status.textContent = "";
    parts.message.hidden = false;
    pages.failed(parts.message, () => void load());
  }
}
/** Reports need an account. Returns whether to sign in first. */
function drawGuest() {
  const guest = !settings.remembered();
  parts.guest.hidden = !guest;
  parts.body.hidden = parts.refresh.hidden = guest;
  if (!guest || parts.guest.childElementCount) return guest;
  const signIn = el("a", "mx-btn mx-btn-filled", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  parts.guest.append(note("flag", t("svpRepHistGuestTitle"), t("svpRepHistGuestBody"), el("div", "svp-rep-acts", [signIn, link("mx-btn", "house", t("home"), pages.home())])));
  ui.enhance(parts.guest);
  return guest;
}
async function show() {
  if (!isOpen()) { here = false; return; }
  document.title = `${t("reportHistory")} - SuperVidPlayer`;
  const came = !here;
  here = true;
  await settings.ready;
  if (!isOpen()) return;
  if (drawGuest()) { parts.status.textContent = ""; return; }
  if (reports) draw();
  if (came || !reports) await load(true, false); // some may have been sent or reviewed since
}
function restart() {
  loading?.abort();
  loading = reports = null;
  here = false;
  opened.clear();
  document.getElementById("svpReportAgain")?.remove(); // it's about the other account's report
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("flag"));
  for (const [value, icon] of Object.entries(STATES)) {
    const many = el("span", "svp-rep-many", "–");
    const tile = el("button", `svp-rep-tile is-${value} liquid-glass`, [el("span", "svp-rep-mark", ui.icon(icon)), el("span", "svp-rep-tile-words", [many, el("span", "", t(`svpRepHistStatus_${value}`))])]);
    Object.assign(tile, { type: "button", value, many });
    tile.addEventListener("click", () => choose({ status: value }));
    parts.states.append(tile);
  }
  const box = field("input", t("svpRepSearch"));
  box.box.classList.add("svp-ch-find");
  box.box.setAttribute("role", "search");
  box.input.autocomplete = "off";
  box.input.enterKeyHint = "search";
  box.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  box.input.addEventListener("input", () => choose({ q: box.input.value.trim() }));
  search = box.input;
  parts.find.append(box.box);
  const choice = (icon, chips) => { const mark = ui.icon(icon); mark.setAttribute("aria-hidden", "true"); return el("div", "svp-ltr-choice", [mark, chips]); };
  parts.types = choiceChips(t("svpRepHistType"), Object.keys(TYPES).map((id) => [id, t(`svpRepHistType_${id}`)]), "all", (type) => choose({ type }));
  parts.choices.append(choice("shapes", parts.types), choice("arrow-up-down", choiceChips(t("svpSortBy"), Object.keys(SORTS).map((id) => [id, t(`commentsSort_${id}`)]), sort, (id) => { sort = id; drawnTo = PAGE; if (reports) draw(); })));
  parts.end = el("div", "svp-rep-end");
  new IntersectionObserver(([entry]) => { if (entry.isIntersecting && reports && !parts.end.hidden) { drawnTo += PAGE; draw(); } }, { rootMargin: "900px" }).observe(parts.end);
  parts.body.append(parts.end);
  parts.refresh.addEventListener("click", () => void pages.refresh(() => void load(true), Boolean(reports)));
  ui.enhance(host);

  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  const who = () => `${settings.remembered()} ${settings.accountId()}`;
  let account = who();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (who() === account) return;
    account = who();
    restart();
  });
  void show();
}
