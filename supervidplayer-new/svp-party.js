/*!
 * New SuperVidPlayer watch parties: people watch a video together, in sync, with a chat. The watch page's Party tab.
 *   Start   Watch party in More: a name others see, then the link to share (&party=CODE)
 *   Sync    play, pause, seeking and speed are shared. The host decides whether everyone can control them, and
 *           everyone follows the newest state, corrected when they're more than a second away from it.
 *   Videos  opening another video while you control the party takes everyone there
 * Works signed in or not. The party is kept for this browser tab, so reloading joins it again. The server's side is
 * supervidplayer-server/svp-watch-party.js, the same as for the current SuperVidPlayer.
 */
import { openDialog, request } from "./svp-search.js";
import { el, field, own, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);
const SESSION = "svp-party";
const NAME = "svp-party-name";
const REACTIONS = ["❤️", "😂", "😮", "👏", "🔥", "😢"];
const DRIFT = 1;
const read = (area, key) => { try { return area().getItem(key); } catch { return null; } };
const write = (area, key, value) => { try { if (value === null) area().removeItem(key); else area().setItem(key, value); } catch { /* storage is blocked */ } };
const [tabStore, store] = [() => sessionStorage, () => localStorage];
let live = null; // the session, also when storage is blocked
const session = () => { if (!live) try { live = JSON.parse(read(tabStore, SESSION)); } catch { /* not one */ } return live; };
const saveSession = (value) => { live = value; write(tabStore, SESSION, value && JSON.stringify(value)); };
const ERRORS = {
  party_not_found: "svpPartyGone", party_video: "svpPartyVideoNotShareable", party_no_control: "svpPartyNoControl", party_host_only: "svpPartyHostOnly", party_member_unknown: "svpPartyRemoved",
  private: "svpPartyCantWatch", forbidden: "svpPartyCantWatch", followers_only: "svpPartyCantWatch", unsafe_video: "svpPartyCantWatch", not_found: "svpPartyCantWatch",
};
const why = (error) => t(ERRORS[error?.code] || "svpPartyFailed");
const ask = (path, body, signal) => request(`/parties${path}`, { ...(body && { method: "POST", body }), signal });
const face = (name) => { const node = el("span", "mx-avatar mx-avatar-sm", [...(name || "?").trim()][0]?.toUpperCase() || "?"); node.setAttribute("aria-hidden", "true"); return node; };
const round = (icon, key, act) => { const node = el("button", "mx-icon-btn", ui.icon(icon)); node.type = "button"; node.title = t(key); node.setAttribute("aria-label", t(key)); node.addEventListener("click", act); return node; };

/** go(videoId, code) opens a video, choose() shows the tab, and change() says that the party came or went. */
export function createParty({ player, panel, tab, go, choose, change }) {
  const { media } = player;
  let video = null; // the open one
  let party = null;
  let me = null;
  let events = null;
  let connected = false;
  let offset = 0; // the server's clock, less this one's
  let state = null; // the newest one
  let quietUntil = 0; // the player's own events answer a state that was just applied
  let settleUntil = 0;
  let held = false; // another page is open
  let sending = 0;
  const here = () => Boolean(party && video) && party.videoId === String(video.id) && String(player.video?.id) === party.videoId;
  const controls = () => Boolean(party?.you?.canControl);

  /* ----------------------------------------------------------- the tab */
  const status = el("p", "svp-result-facts");
  status.setAttribute("role", "status");
  const back = textButton("mx-btn mx-btn-filled", "party-popper", t("svpPartyReturn"));
  back.addEventListener("click", () => { if (party) go(party.videoId); });
  const link = el("input");
  Object.assign(link, { type: "text", readOnly: true, dir: "ltr" });
  link.setAttribute("aria-label", t("svpPartyLink"));
  link.addEventListener("click", () => link.select());
  const copy = textButton("mx-btn mx-btn-filled", "copy", t("svpPartyCopy"));
  copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(link.value); ui.toast(t("svpPartyCopied"), { icon: "link" }); } catch { link.focus(); link.select(); }
  });
  const share = round("share-2", "svpPartyShare", () => navigator.share({ title: video?.title || "SuperVidPlayer", url: link.value }).catch(() => {}));
  share.hidden = !navigator.share;
  const people = el("ul", "svp-party-people");
  const everyone = el("input");
  everyone.type = "checkbox";
  everyone.setAttribute("role", "switch");
  everyone.addEventListener("change", async () => { if (!await act({ action: "settings", everyoneControls: everyone.checked })) paint(); });
  const everyoneRow = el("label", "mx-list-item svp-party-switch", [el("span", "mx-list-text", [el("span", "mx-list-title", t("svpPartyEveryoneControls")), el("span", "mx-list-sub", t("svpPartyEveryoneControlsHelp"))]), el("span", "mx-switch", [everyone, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])]);
  const leave = textButton("mx-btn", "log-out", t("svpPartyLeave"));
  leave.addEventListener("click", async () => { await act({ action: "leave" }, true); finish("svpPartyLeft"); });
  const end = textButton("mx-btn", "circle-x", t("svpPartyEnd"));
  end.addEventListener("click", async () => { if (await act({ action: "end" })) finish("svpPartyEnded"); });
  const list = el("ul", "svp-chat-list");
  list.tabIndex = 0;
  list.setAttribute("role", "log");
  list.setAttribute("aria-label", t("svpPartyChat"));
  const sky = el("div", "svp-chat-sky");
  sky.setAttribute("aria-hidden", "true");
  const empty = el("p", "svp-result-facts", t("svpPartyChatEmpty"));
  const emojis = el("div", "svp-chat-emojis", REACTIONS.map((emoji) => {
    const button = el("button", "mx-icon-btn", emoji);
    button.type = "button";
    button.setAttribute("aria-label", t("svpPartyReactWith", { emoji }));
    button.addEventListener("click", () => void act({ action: "react", reaction: emoji }));
    return button;
  }));
  emojis.setAttribute("role", "group");
  emojis.setAttribute("aria-label", t("svpPartyReact"));
  const words = field("input", t("svpPartyMessage"));
  Object.assign(words.input, { maxLength: 500, autocomplete: "off", dir: "auto" });
  const send = round("send", "svpPartySend", () => {});
  send.type = "submit";
  send.classList.add("mx-icon-btn-filled");
  const form = el("form", "svp-party-form", [words.box, send]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = words.input.value.trim();
    if (!text) return;
    words.input.value = "";
    if (!await act({ action: "message", text }) && !words.input.value) words.input.value = text;
  });
  const body = el("div", "svp-party-body", [
    el("div", "svp-share-link", [link, copy, share]),
    el("section", "", [el("h3", "", t("svpPartyPeople")), people]), everyoneRow, el("div", "svp-filter-chips", [leave, end]),
    el("section", "", [el("h3", "", t("svpPartyChat")), empty, el("div", "svp-chat-window", [list, sky]), emojis, form]),
  ]);
  panel.replaceChildren(el("div", "svp-tab-head", [el("h2", "", t("svpParty")), status]), back, body);
  ui.enhance(panel);

  function showTab(on) {
    if (tab.hidden === !on) return;
    if (!on && tab.getAttribute("aria-selected") === "true") choose("Videos");
    tab.hidden = !on;
    change();
  }
  const address = () => new URL(window.SVPPages.watch({ v: party.videoId, party: party.code }), location.origin).href;
  function paint() {
    if (!party) return;
    const members = party.members || [];
    const watching = members.filter((one) => one.online).length;
    status.textContent = `${t(watching === 1 ? "svpPartyWatchingOne" : "svpPartyWatching", { count: new Intl.NumberFormat(ui.locale).format(watching) })} · ${t(party.everyoneControls ? "svpPartyEveryoneCan" : "svpPartyHostCan")}`;
    link.value = address();
    people.replaceChildren(...members.map((one) => {
      const mine = one.id === me?.id;
      const notes = [one.host && t("svpPartyHost"), mine && t("svpPartyYou"), !one.online && t("svpPartyAway")].filter(Boolean).join(" · ");
      return el("li", one.online ? "" : "is-away", [
        face(one.name), el("div", "svp-result-text", [own(one.name), notes ? el("span", "svp-result-facts", notes) : null]),
        ...(party.you?.host && !mine ? [round("crown", "svpPartyMakeHost", () => void act({ action: "host", memberId: one.id })), round("user-x", "svpPartyRemove", () => void act({ action: "remove", memberId: one.id }))] : []),
      ]);
    }));
    everyone.checked = Boolean(party.everyoneControls);
    everyoneRow.hidden = end.hidden = !party.you?.host;
    const away = Boolean(video) && party.videoId !== String(video.id);
    back.hidden = !away;
    body.hidden = away;
    ui.enhance(people);
    change();
  }
  function add(message) {
    const when = new Date(message.at);
    const time = el("time", "svp-comment-when", new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(when));
    time.title = new Intl.DateTimeFormat(ui.locale, { dateStyle: "full", timeStyle: "short", hour12: true }).format(when);
    const text = el("div", "svp-comment-text", message.text);
    text.dir = "auto";
    const low = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.append(el("li", "svp-chat-message", [face(message.name), el("div", "", [el("div", "svp-comment-head", [own(message.name), time]), text])]));
    empty.hidden = true;
    if (low) list.scrollTop = list.scrollHeight;
  }
  function float(emoji) {
    if (window.SVPSettings.calm() || !REACTIONS.includes(emoji)) return;
    for (const place of [sky, player.sky]) { // in the chat, and on the video
      if (place.childElementCount > 40) continue;
      const node = el("span", "", emoji);
      node.style.left = `${10 + Math.random() * 80}%`;
      node.addEventListener("animationend", () => node.remove());
      place.append(node);
    }
  }

  /* ----------------------------------------------------------- staying in sync */
  const placeNow = (one) => one.position + (one.playing ? Math.max(0, (Date.now() + offset - one.at) / 1000) * one.rate : 0);
  const astray = (one, by = DRIFT) => Math.abs(media.currentTime - Math.min(placeNow(one), player.duration || Infinity)) > by;
  function apply(next, { force = false, settle = false } = {}) {
    if (!next) return;
    state = next;
    if (Number.isFinite(next.serverNow)) offset = next.serverNow - Date.now();
    if (!here() || held) return;
    if (media.readyState < 1) { waiting = { settle: true }; return; }
    quietUntil = Date.now() + 800;
    if (settle) settleUntil = Date.now() + 3000; // the page's own autoplay and saved place don't move the party
    if (next.rate && Math.abs(player.rate - next.rate) > 0.001) player.setRate(next.rate);
    if (force || astray(next)) player.seekTo(placeNow(next));
    if (next.playing && media.paused && !media.ended) void player.play();
    else if (!next.playing && !media.paused) media.pause();
  }
  let waiting = null; // for the video to load
  media.addEventListener("loadedmetadata", () => { if (!waiting || !here()) return; waiting = null; apply(state, { force: true, settle: true }); });
  function report(reason) {
    if (!connected || held || !here() || !state || waiting || media.ended || player.box.classList.contains("is-fast")) return;
    // What the player does right after a state was applied isn't sent back, unless it's a seek to another place
    if (Date.now() < quietUntil && !(reason === "seek" && astray(state))) return;
    if (Date.now() < settleUntil) return apply(state);
    if (!controls()) {
      ui.toast(t("svpPartyNoControl"), { icon: "lock" });
      return apply(state, { force: true });
    }
    clearTimeout(sending);
    sending = setTimeout(() => { if (here() && !held) void act({ action: "state", playing: !media.paused, position: media.currentTime, rate: player.rate, reason }, true); }, 120);
  }
  for (const [type, reason] of [["play", "play"], ["pause", "pause"], ["seeked", "seek"], ["ratechange", "rate"]]) media.addEventListener(type, () => report(reason));
  setInterval(() => { // the host keeps everyone's clock honest
    if (!connected || held || !here() || waiting) return;
    if (party.you?.host) { if (!media.paused && Date.now() >= Math.max(quietUntil, settleUntil)) void act({ action: "state", playing: true, position: media.currentTime, rate: player.rate, reason: "sync" }, true); }
    else if (state && astray(state, DRIFT * 2)) apply(state);
  }, 10000);

  /* ----------------------------------------------------------- the connection */
  async function act(values, quiet = false) {
    const mine = session();
    if (!mine) return null;
    try { return await ask("/action", { ...mine, ...values }) || {}; } catch (error) {
      if (["party_not_found", "party_member_unknown"].includes(error.code)) finish(ERRORS[error.code]);
      else if (!quiet || error.code === "party_no_control") ui.toast(why(error), { type: "error" });
      return null;
    }
  }
  function finish(key) {
    if (!party && !session()) return;
    events?.close();
    events = null;
    connected = false;
    clearTimeout(sending);
    saveSession(null);
    party = me = state = waiting = null;
    list.replaceChildren();
    empty.hidden = false;
    showTab(false);
    change();
    if (key) ui.toast(t(key), { icon: "party-popper" });
  }
  function moved(videoId, name) { // the party is on another video
    if (videoId === String(video?.id)) return paint();
    if (name !== undefined) ui.toast(t("svpPartyMoved", { name }), { icon: "party-popper" });
    paint();
    if (!held) go(videoId);
  }
  function connect() {
    events?.close();
    const mine = events = new EventSource(`/api/supervidplayer/parties/events?${new URLSearchParams(session())}`);
    const on = (type, does) => mine.addEventListener(type, (event) => { if (mine === events) does(event.data ? JSON.parse(event.data) : {}); });
    on("snapshot", (data) => {
      connected = true;
      const left = party && video && party.videoId !== String(video.id); // they chose another video by themselves
      party = data;
      list.replaceChildren();
      empty.hidden = false;
      (data.messages || []).forEach(add);
      if (left || party.videoId === String(video?.id)) { paint(); apply(data.state, { force: true, settle: true }); } else moved(data.videoId);
    });
    on("members", (data) => { Object.assign(party, data); paint(); });
    on("state", (data) => { party.state = data; if (data.by !== me?.id) apply(data); else { state = data; if (Number.isFinite(data.serverNow)) offset = data.serverNow - Date.now(); } });
    on("video", (data) => { const was = party.videoId; party.videoId = data.videoId; party.state = state = data; if (video && was !== String(video.id) && data.videoId !== String(video.id)) paint(); // they’re watching something else
      else if (was !== data.videoId) moved(data.videoId, data.byName || ""); else apply(data, { force: true, settle: true }); });
    on("message", add);
    on("react", ({ reaction }) => float(reaction));
    on("ended", ({ reason }) => finish(reason === "host" ? "svpPartyEnded" : "svpPartyGone"));
    on("removed", () => finish("svpPartyRemoved"));
    mine.addEventListener("error", (event) => {
      if (mine !== events || event.data) return;
      connected = false; // EventSource tries again by itself, unless the party is gone
      if (!navigator.onLine) return;
      const { code } = session() || {};
      if (code) ask(`?${new URLSearchParams({ code })}`).then(() => { if (mine === events && mine.readyState === EventSource.CLOSED) setTimeout(() => { if (mine === events) connect(); }, 3000); }, (error) => { if (error.code === "party_not_found") finish("svpPartyGone"); });
    });
  }
  function entered(data) {
    me = data.member;
    saveSession({ code: data.party.code, member: data.member.id, token: data.member.token });
    party = data.party;
    state = party.state || null;
    showTab(true);
    paint();
    connect();
  }
  const join = async (mine, name) => entered(await ask("/join", { ...mine, name }));

  /** Asks for the name others see, and does `work` with it. */
  async function askName(joining, returnTo, work) {
    const saved = read(store, NAME);
    const name = field("input", t("svpPartyYourName"), saved || t("svpPartyGuestName"));
    Object.assign(name.input, { maxLength: 40, autocomplete: "nickname", dir: "auto" });
    const error = el("p", "svp-dialog-error");
    error.setAttribute("role", "alert");
    const yes = textButton("mx-btn mx-btn-filled", joining ? "door-open" : "party-popper", t(joining ? "svpPartyJoin" : "svpPartyStart"));
    const modal = openDialog("svpPartyModal", "party-popper", t(joining ? "svpPartyJoinTitle" : "svpPartyStartTitle"), [el("p", "svp-search-explain", t(joining ? "svpPartyJoinBody" : "svpPartyStartBody")), name.box, error], [yes], returnTo);
    let typed = false;
    name.input.addEventListener("input", () => { typed = true; error.textContent = ""; });
    const submit = async () => {
      const value = name.input.value.trim();
      if (!value) { error.textContent = t("svpPartyNameRequired"); return name.input.focus(); }
      if (yes.disabled) return;
      yes.disabled = true;
      try {
        await work(value);
        write(store, NAME, value);
        window.MunetiosUI.closeModal(modal);
      } catch (problem) {
        console.error("SuperVidPlayer could not open the watch party", problem);
        error.textContent = why(problem);
      }
      yes.disabled = false;
    };
    yes.addEventListener("click", submit);
    name.input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void submit(); } });
    name.input.focus({ preventScroll: true });
    name.input.select();
    if (saved || !window.SVPSettings.signedIn()) return;
    try { // signed in, the account's name is suggested
      const { account } = await (await fetch("/api/auth/session", { cache: "no-store" })).json();
      if (!typed && account?.displayName) { name.input.value = account.displayName; name.input.select(); }
    } catch { /* Guest stays */ }
  }

  async function start(returnTo) {
    if (!video) return;
    if (party) return choose("Party");
    await askName(false, returnTo, async (name) => {
      const data = await ask("", { videoId: String(video.id), name, position: media.currentTime });
      const { party: { code }, member: { id, token } } = data;
      // A new party is paused. If the video plays, the party does too, before its first state comes back.
      if (!media.paused) await ask("/action", { code, member: id, token, action: "state", playing: true, position: media.currentTime, rate: player.rate, reason: "play" }).catch((error) => console.warn("SuperVidPlayer could not start the party playing", error));
      entered(data);
      choose("Party");
      let copied = false;
      try { await navigator.clipboard.writeText(address()); copied = true; } catch { /* it's in the tab */ }
      ui.toast(t(copied ? "svpPartyStarted" : "svpPartyStartedNoCopy"), { icon: "party-popper" });
    });
  }
  /** The watch page opened a video. */
  async function mount(next, code) {
    video = next;
    waiting = null;
    const mine = session();
    try {
      if (code && code !== mine?.code) {
        if (mine) { await act({ action: "leave" }, true); finish(); }
        if (video !== next) return;
        return void await askName(true, null, async (name) => { await join({ code }, name); choose("Party"); });
      }
      if (!mine) return showTab(false);
      if (!party) { // the page was loaded again
        await join(mine, read(store, NAME) || t("svpPartyGuestName"));
        if (code) choose("Party");
        return;
      }
      if (party.videoId === String(next.id)) { paint(); return apply(state, { force: true, settle: true }); }
      if (controls()) {
        if (await act({ action: "video", videoId: String(next.id) }) && party && video === next) { party.videoId = String(next.id); settleUntil = 0; state = { videoId: party.videoId, playing: true, position: 0, rate: player.rate, at: Date.now() + offset }; paint(); if (media.readyState) { quietUntil = 0; report("seek"); } }
      } else {
        paint();
        ui.toast(t("svpPartySteppedOut"), { icon: "party-popper" });
      }
      paint();
    } catch (error) {
      console.error("SuperVidPlayer could not join the watch party", error);
      if (["party_not_found", "party_member_unknown"].includes(error.code)) finish(ERRORS[error.code]);
      else ui.toast(why(error), { type: "error" });
    }
  }
  return {
    start, mount,
    /** Another page is open: what happens to the video there isn't the party's. */
    hold(on) { if (held === on) return; held = on; if (on || !party) return; paint(); apply(state, { force: true, settle: true }); },
    /** Who doesn't lead the party waits for it to go to the next video. */
    get follows() { return Boolean(party) && here() && !party.you?.host; },
    get locked() { return Boolean(party) && here() && !controls(); },
  };
}
