/*!
 * New SuperVidPlayer clips: reading, making and changing them, and the dialog that makes one. The Clips page, the watch
 * page and the More menu of every video use it.
 *
 *   openClipEditor(video, { start, end }, returnTo)   picks a part of `video`; without a video, someone finds one first
 *
 * Signed in, a clip is a new video on one of someone's channels (GET and POST /clips). Signed out, a clip is kept in this
 * browser: which video, and from where to where. It plays that part of the original.
 */
import { createChannel, myChannel } from "./svp-comments.js";
import { ownChannels, openDialog, request, whatFailed } from "./svp-search.js";
import { onlineRenditions, SegmentStream, storyboard } from "./svp-stream.js";
import { choiceChips, clock, el, field, iconButton, own, picture, safeMedia, swapIcon, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* ------------------------------------------------------------- the clips */
const GUEST_CLIPS = "svp-guest-clips";
export const VISIBILITIES = ["public", "unlisted", "followers_only", "private"];
export const clipsAllowed = () => window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "clips") !== false;
/** Can someone make a clip of this? What a card doesn't know, the editor finds out. */
export const canClip = (video) => clipsAllowed() && video.kind !== "live" && !(video.premiereStartsInMs > 0) && (video.allowClips !== false || Boolean(video.isOwner || video.canManage));
const guestClips = () => { try { const saved = JSON.parse(localStorage.getItem(GUEST_CLIPS)); return Array.isArray(saved) ? saved.filter((item) => item?.id && item.clip?.sourceId) : []; } catch { return []; } };
const keepGuest = (clips) => localStorage.setItem(GUEST_CLIPS, JSON.stringify(clips));
const changed = () => document.dispatchEvent(new Event("svp-clips-change"));

export async function loadClips(signal) {
  await settings.sure();
  if (settings.signedIn()) return (await request("/clips", { signal: AbortSignal.any([signal, AbortSignal.timeout(60000)].filter(Boolean)) })).clips || [];
  return guestClips();
}
async function makeClip({ sourceId, start, end, title, channelId, visibility }) {
  await request("/clips", { method: "POST", body: { sourceId, start, end, title, channelId, visibility }, signal: AbortSignal.timeout(60000) });
  changed();
}
/** `values`: title, and visibility with an account. */
export async function changeClip(clip, values) {
  if (clip.guest) keepGuest(guestClips().map((item) => (item.id === clip.id ? { ...item, title: values.title } : item)));
  else await request("/videos", { method: "PATCH", body: { id: clip.id, ...values } });
  changed();
}
export async function deleteClips(clips) {
  const ids = clips.map((clip) => clip.id);
  try {
    if (clips.some((clip) => clip.guest)) keepGuest(guestClips().filter((item) => !ids.includes(item.id)));
    else for (const id of ids) await request(`/videos?${new URLSearchParams({ id })}`, { method: "DELETE" });
  } finally { changed(); } // some can be gone when one fails
}
/** Makes a clip that failed once more. */
export async function remakeClip(clip) {
  const { sourceId, start, end } = clip.clip;
  await makeClip({ sourceId, start, end, title: clip.title, channelId: clip.channelId, visibility: clip.visibilityChoice || clip.visibility });
  await deleteClips([clip]);
}
/** Where a clip is in the video it came from. */
export const momentOf = ({ sourceId, start, end }) => window.SVPPages.watch({ v: sourceId, t: String(start), end: String(end) });

/* ------------------------------------------------------------- times */
/** Such as "1:05", or "1:05.3" when it isn't a whole second. */
export function exact(seconds) {
  const tenths = Math.round(seconds * 10);
  return clock(Math.floor(tenths / 10)) + (tenths % 10 ? `.${tenths % 10}` : "");
}
function parse(text) {
  const value = text.trim().replace(",", ".");
  return /^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(value) ? value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) : NaN;
}
const round = (seconds) => Math.round(seconds * 10) / 10;
/** The video a link is about, or "" when it's just words. */
function videoIn(text) {
  try {
    const url = new URL(text.trim());
    if (!/^https?:$/.test(url.protocol)) return "";
    return url.searchParams.get("v") || (/\/shorts\/([\w-]+)/.exec(url.pathname) || [])[1] || "";
  } catch { return ""; }
}
const ERRORS = {
  clips_disabled: "svpClipsErrDisabled", processing: "svpClipsErrProcessing", invalid_range: "svpClipsErrRange", title_required: "svpClipsTitleRequired",
  not_found: "svpClipsErrSource", unavailable: "svpClipsErrSource", private: "svpClipsErrSource",
};
const why = (error, other) => t(ERRORS[error.code] || (error.status === 404 ? "svpClipsErrSource" : error.status === 429 ? "svpClipsErrBusy" : other));

/* ------------------------------------------------------------- the dialog */
export function openClipEditor(video = null, { start = 0, end = 0, title = "svpClipsCreateTitle" } = {}, returnTo) {
  if (!clipsAllowed()) return;
  const stage = el("div", "svp-clp-body");
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", "scissors", t("svpClipsCreate"));
  save.disabled = true;
  const modal = openDialog("svpClipEditor", "scissors", t(title), [stage, error], [save], returnTo);
  modal.querySelector(".mu-dialog").classList.add("svp-clp-editor");

  // Nothing else plays meanwhile
  const quiet = [...document.querySelectorAll("video, audio")].filter((media) => !media.paused);
  for (const media of quiet) media.pause();
  let part = new AbortController(); // what's in the dialog now
  const watcher = new MutationObserver(() => {
    if (modal.isConnected && !modal.hidden) return;
    watcher.disconnect();
    part.abort();
    for (const media of quiet) if (media.isConnected) void media.play().catch(() => {});
  });
  watcher.observe(modal, { attributes: true, attributeFilter: ["hidden"] });
  watcher.observe(modal.parentNode, { childList: true });
  const fresh = () => { part.abort(); part = new AbortController(); error.textContent = ""; save.disabled = true; save.onclick = null; return part.signal; };

  const waiting = () => { const node = el("p", "svp-search-explain", t("loading")); node.setAttribute("role", "status"); return node; };
  /** Finds out everything about the video, then shows it. */
  async function choose(id, from = 0, to = 0) {
    const signal = fresh();
    save.hidden = false;
    stage.replaceChildren(waiting());
    try {
      await settings.ready;
      const { video: found } = await request(`/watch?${settings.apply(new URLSearchParams({ video: id }))}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
      if (signal.aborted) return;
      if (!canClip(found)) throw Object.assign(new Error("no clips"), { code: "clips_disabled" });
      if (found.status && found.status !== "ready") throw Object.assign(new Error("not ready"), { code: "processing" });
      trim(found, from, to, signal);
    } catch (problem) {
      if (signal.aborted) return;
      console.error("SuperVidPlayer could not open the video for a clip", problem);
      find();
      error.textContent = ERRORS[problem.code] || [404, 429].includes(problem.status) ? why(problem, "svpClipsErrCreate") : whatFailed("svpErrVideo", problem);
    }
  }

  /* ------------------------------------------- finding a video */
  function find() {
    const signal = fresh();
    save.hidden = true;
    const words = field("input", t("svpClpFind"));
    words.box.classList.add("svp-ch-find");
    words.input.autocomplete = "off";
    words.input.enterKeyHint = "search";
    words.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
    const about = el("h3", "svp-clp-heading");
    const list = el("ul", "svp-clp-found");
    const status = el("p", "svp-search-explain");
    status.setAttribute("role", "status");
    stage.replaceChildren(words.box, about, list, status);
    ui.enhance(stage);
    words.input.focus({ preventScroll: true });
    let asked = null;
    async function load(ask, key) {
      asked?.abort();
      const mine = asked = new AbortController();
      status.textContent = t("loading");
      try {
        const videos = (await ask(AbortSignal.any([signal, mine.signal, AbortSignal.timeout(20000)]))).filter((item) => item?.id && canClip(item));
        if (mine.signal.aborted || signal.aborted) return;
        about.textContent = videos.length ? t(key) : "";
        status.textContent = videos.length ? "" : t("svpClpNothing");
        list.replaceChildren(...videos.map((item) => {
          const thumb = el("span", "svp-result-thumb", picture(safeMedia(item.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))));
          if (item.durationSeconds) thumb.append(el("span", "svp-result-time", clock(item.durationSeconds)));
          const button = el("button", "svp-clp-pick", [thumb, el("span", "svp-result-text", [el("span", "svp-clp-name", own(item.title)), el("span", "svp-result-facts", own(item.channelName))])]);
          button.type = "button";
          button.addEventListener("click", () => void choose(String(item.id)));
          return el("li", "", button);
        }));
        ui.enhance(list);
      } catch (problem) {
        if (mine.signal.aborted || signal.aborted) return;
        console.error("SuperVidPlayer could not look for videos", problem);
        list.replaceChildren();
        about.textContent = "";
        status.textContent = whatFailed("svpErrVideos", problem);
      }
    }
    const values = (more) => settings.apply(new URLSearchParams(more));
    /** What they watched, or else what Home has. */
    const suggest = () => load(async (abort) => {
      await settings.ready;
      const seen = settings.signedIn() ? ((await request(`/library/history?${values({ size: "12" })}`, { signal: abort }).catch(() => ({}))).videos || []) : [];
      return seen.length ? seen.map((item) => item.video || item) : (await request(`/home?${values({ limit: "12" })}`, { signal: abort })).videos || [];
    }, "svpClpSuggested");
    let timer = 0;
    const look = () => {
      clearTimeout(timer);
      const text = words.input.value.trim();
      const id = videoIn(text);
      if (id) {
        const at = new URL(text).searchParams;
        return void choose(id, Number(at.get("t")) || 0, Number(at.get("end")) || 0);
      }
      void (text ? load(async (abort) => (await request(`/search?${values({ q: text })}`, { signal: abort })).videos || [], "svpSearchResults") : suggest());
    };
    words.input.addEventListener("input", () => { error.textContent = ""; clearTimeout(timer); timer = setTimeout(look, 400); });
    words.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); look(); } });
    signal.addEventListener("abort", () => clearTimeout(timer));
    void suggest();
  }

  /* ------------------------------------------- picking the part */
  function trim(found, from, to, signal) {
    let length = Number(found.durationSeconds) || 0;
    if (length < 1) throw Object.assign(new Error("too short"), { code: "invalid_range" });
    length = Math.floor(length * 10) / 10;
    const range = {};
    range.start = round(clamp(from, 0, length - 1));
    range.end = round(to - range.start >= 1 ? Math.min(to, length) : Math.min(range.start + 30, length));
    if (!(to > from) && range.end - range.start < 30) range.start = round(Math.max(0, range.end - 30)); // near the end of the video
    let view = [0, length]; // the part of the video the strip shows
    let board = null;

    /* The video */
    const media = el("video", "svp-clp-video");
    Object.assign(media, { playsInline: true, preload: "auto", crossOrigin: "use-credentials", poster: safeMedia(found.thumbnail) });
    media.disablePictureInPicture = true;
    const play = iconButton("svp-clp-play", "play", t("playerPlay"));
    const now = el("span", "svp-clp-now");
    now.dir = "ltr";
    const screen = el("div", `svp-clp-screen${found.kind === "short" ? " is-short" : ""}`, [media, play, now]);
    const trouble = (problem) => {
      if (signal.aborted) return;
      console.error("SuperVidPlayer could not play the video for the clip", problem);
      error.textContent = t("svpClpNoPreview");
    };
    let stream = null;
    signal.addEventListener("abort", () => { stream?.destroy(); media.pause(); media.removeAttribute("src"); media.load(); });
    void (async () => {
      try {
        const all = window.MediaSource ? onlineRenditions(found).filter((item) => MediaSource.isTypeSupported(item.mime)) : [];
        if (all.length) { stream = new SegmentStream(media, all, { onError: trouble, onQuality() {} }); await stream.start("auto", range.start); }
        else if (found.previewSrc) { media.src = found.previewSrc; media.addEventListener("loadedmetadata", () => { media.currentTime = range.start; }, { once: true, signal }); }
        else throw new Error("no file");
      } catch (problem) { trouble(problem); }
    })();
    const toggle = () => { if (media.paused) { if (media.currentTime < range.start || media.currentTime >= range.end - 0.05) media.currentTime = range.start; void media.play().catch(() => {}); } else media.pause(); };
    play.addEventListener("click", toggle);
    media.addEventListener("click", toggle);
    for (const type of ["play", "pause"]) media.addEventListener(type, () => {
      swapIcon(play, media.paused ? "play" : "pause");
      play.setAttribute("aria-label", t(media.paused ? "playerPlay" : "playerPause"));
      screen.classList.toggle("is-playing", !media.paused);
      if (!media.paused) tick();
    });
    for (const type of ["seeked", "timeupdate", "loadeddata"]) media.addEventListener(type, () => drawNow());
    media.addEventListener("ended", () => { media.currentTime = range.start; void media.play().catch(() => {}); });
    function tick() { // it plays the clip over and over
      if (signal.aborted || media.paused) return;
      if (!media.seeking && (media.currentTime >= range.end || media.currentTime < range.start - 0.3)) media.currentTime = range.start;
      drawNow();
      requestAnimationFrame(tick);
    }

    /* The strip */
    const frames = el("div", "svp-clp-frames");
    frames.setAttribute("aria-hidden", "true");
    const handle = (side, key) => {
      const node = el("div", `svp-clp-handle is-${side}`);
      node.tabIndex = 0;
      node.setAttribute("role", "slider");
      node.setAttribute("aria-label", t(key));
      return node;
    };
    const handles = { start: handle("start", "svpClipsStart"), end: handle("end", "svpClipsEnd") };
    const head = el("span", "svp-clp-head");
    const chosen = el("div", "svp-clp-chosen", [handles.start, handles.end]);
    const strip = el("div", "svp-clp-strip", [frames, chosen, head]);
    strip.dir = "ltr"; // time goes left to right, as in the player
    const ends = [el("span", ""), el("span", "")];
    const rule = el("div", "svp-clp-rule", ends);
    rule.dir = "ltr";
    const spot = el("div", "svp-clp-spot");
    spot.tabIndex = 0;
    spot.setAttribute("role", "slider");
    spot.setAttribute("aria-label", t("svpClpMove"));
    const whole = el("div", "svp-clp-whole", spot);
    whole.dir = "ltr";
    whole.title = t("svpClpMove");

    const share = (time) => (time - view[0]) / (view[1] - view[0]) * 100;
    function drawNow() {
      const time = clamp(media.currentTime, range.start, range.end);
      head.style.left = `${clamp(share(time), 0, 100)}%`;
      now.textContent = `${clock(Math.max(0, time - range.start))} / ${exact(range.end - range.start)}`;
    }
    /** Around the clip when the video is long, so there's something to drag. */
    function look() {
      const wide = Math.min(length, Math.max(120, (range.end - range.start) * 2));
      const first = clamp((range.start + range.end - wide) / 2, 0, length - wide);
      view = [first, first + wide];
      drawFrames();
    }
    function drawFrames() {
      ends[0].textContent = clock(view[0]);
      ends[1].textContent = clock(view[1]);
      if (!board) return;
      const amount = Math.max(4, Math.ceil(frames.clientWidth / Math.max(48, frames.clientHeight * board.width / board.height)));
      const each = board.columns * board.rows;
      const at = (place, all) => (all > 1 ? place / (all - 1) * 100 : 0);
      frames.replaceChildren(...Array.from({ length: amount }, (_, place) => {
        const time = view[0] + (place + 0.5) / amount * (view[1] - view[0]);
        const index = clamp(Math.floor(time / board.interval), 0, board.count - 1);
        const [column, row] = [index % each % board.columns, Math.floor(index % each / board.columns)];
        const frame = el("span", "");
        frame.style.backgroundImage = `url("${board.sheets[Math.floor(index / each)]}")`;
        frame.style.backgroundSize = `${board.columns * 100}% ${board.rows * 100}%`;
        frame.style.backgroundPosition = `${at(column, board.columns)}% ${at(row, board.rows)}%`;
        return frame;
      }));
    }

    /* The times */
    const LENGTHS = [15, 30, 60].filter((seconds) => seconds <= length);
    const lengths = choiceChips(t("svpClpLength"), LENGTHS.map((seconds) => [String(seconds), new Intl.NumberFormat(ui.locale, { style: "unit", unit: "second", unitDisplay: "short" }).format(seconds)]), "", (value) => {
      const first = Math.min(range.start, length - Number(value));
      set({ start: first, end: first + Number(value) }, "start", true);
    });
    lengths.hidden = !LENGTHS.length;
    const boxes = {};
    const times = el("div", "svp-clp-times", ["start", "end"].map((side) => {
      const box = boxes[side] = field("input", t(side === "start" ? "svpClipsStart" : "svpClipsEnd"));
      box.input.dir = "ltr";
      box.input.autocomplete = "off";
      box.input.addEventListener("change", () => {
        const time = parse(box.input.value);
        if (!Number.isFinite(time)) { error.textContent = t("svpClipsErrTime"); box.input.setAttribute("aria-invalid", "true"); return; }
        move(side, time, true);
      });
      const here = iconButton("", "timer", `${t("svpPxClipUseCurrent")}: ${t(side === "start" ? "svpClipsStart" : "svpClipsEnd")}`);
      here.title = t("svpPxClipUseCurrent");
      here.addEventListener("click", () => move(side, media.currentTime, true));
      return el("div", "svp-clp-time", [box.box, here]);
    }));

    /** Changes the range. `done` is false while something is dragged. */
    function set(next, side, done) {
      range.start = round(next.start);
      range.end = round(next.end);
      error.textContent = "";
      if (done) look();
      chosen.style.left = `${share(range.start)}%`;
      chosen.style.width = `${share(range.end) - share(range.start)}%`;
      spot.style.left = `${range.start / length * 100}%`;
      spot.style.width = `${(range.end - range.start) / length * 100}%`;
      for (const which of ["start", "end"]) {
        const node = handles[which];
        node.setAttribute("aria-valuemin", String(which === "start" ? 0 : round(range.start + 1)));
        node.setAttribute("aria-valuemax", String(which === "start" ? round(range.end - 1) : length));
        node.setAttribute("aria-valuenow", String(range[which]));
        node.setAttribute("aria-valuetext", exact(range[which]));
        boxes[which].input.value = exact(range[which]);
        boxes[which].input.removeAttribute("aria-invalid");
      }
      spot.setAttribute("aria-valuemin", "0");
      spot.setAttribute("aria-valuemax", String(round(length - range.end + range.start)));
      spot.setAttribute("aria-valuenow", String(range.start));
      spot.setAttribute("aria-valuetext", `${exact(range.start)} – ${exact(range.end)}`);
      setTimeout(() => { for (const chip of lengths.children) chip.setAttribute("aria-pressed", String(Math.abs(range.end - range.start - Number(chip.value)) < 0.05)); });
      // The picture follows what moves
      if (side && !media.seeking) media.currentTime = side === "end" ? (media.paused || !done ? Math.max(range.start, range.end - 0.1) : Math.max(range.start, range.end - 2)) : range.start;
      drawNow();
    }
    function move(side, time, done) {
      if (side === "start") set({ start: clamp(time, 0, range.end - 1), end: range.end }, side, done);
      else set({ start: range.start, end: clamp(time, range.start + 1, length) }, side, done);
    }
    function shift(time, done) {
      const lasts = range.end - range.start;
      const first = clamp(time, 0, length - lasts);
      set({ start: first, end: first + lasts }, "start", done);
    }
    /** Dragging `node`: `go(seconds, done)` gets how far it went from where it was. */
    function drag(node, box, seconds, begin) {
      node.addEventListener("pointerdown", (event) => {
        if (event.button) return;
        event.preventDefault();
        event.stopPropagation();
        node.focus({ preventScroll: true });
        node.setPointerCapture(event.pointerId);
        node.classList.add("is-dragging");
        const go = begin();
        const far = (move_) => (move_.clientX - event.clientX) / box.clientWidth * seconds();
        const life = new AbortController();
        node.addEventListener("pointermove", (next) => go(far(next), false), { signal: life.signal });
        for (const type of ["pointerup", "pointercancel"]) node.addEventListener(type, (last) => {
          life.abort();
          node.classList.remove("is-dragging");
          if (type === "pointerup") go(far(last), true); else set(range, null, true);
        }, { signal: life.signal });
      });
    }
    const seen = () => view[1] - view[0];
    for (const side of ["start", "end"]) {
      drag(handles[side], strip, seen, () => { const at = range[side]; return (seconds, done) => move(side, at + seconds, done); });
      keys(handles[side], () => range[side], (time) => move(side, time, true), () => [0, length]);
    }
    drag(spot, whole, () => length, () => { const at = range.start; return (seconds, done) => shift(at + seconds, done); });
    keys(spot, () => range.start, (time) => shift(time, true), () => [0, length]);
    function keys(node, at, go, limits) {
      node.addEventListener("keydown", (event) => {
        const step = event.shiftKey ? 0.1 : 1;
        const time = { ArrowRight: at() + step, ArrowUp: at() + step, ArrowLeft: at() - step, ArrowDown: at() - step, PageUp: at() + 10, PageDown: at() - 10, Home: limits()[0], End: limits()[1] }[event.key];
        if (time === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        go(time);
      });
    }
    whole.addEventListener("pointerdown", (event) => { // moves the clip there
      if (event.target === spot || event.button) return;
      const box = whole.getBoundingClientRect();
      shift((event.clientX - box.left) / box.width * length - (range.end - range.start) / 2, true);
    });
    strip.addEventListener("pointerdown", (event) => { // shows that moment, inside the clip
      if (event.target.closest(".svp-clp-handle") || event.button) return;
      const box = strip.getBoundingClientRect();
      const time = view[0] + (event.clientX - box.left) / box.width * seen();
      if (time >= range.start && time < range.end) media.currentTime = time;
    });

    /* What it's called, and who sees it */
    const title = field("input", t("svpClipsTitle"), String(found.title || "").slice(0, 100));
    title.input.maxLength = 100; // the server's own limit
    const signedIn = settings.signedIn();
    let visibility = "public";
    let channelId = "";
    const group = (key, ...content) => el("section", "svp-dialog-group", [el("h3", "", t(key)), ...content]);
    const help = el("p", "svp-result-facts", t("visibilityHelp_public"));
    const who = signedIn ? group("svpClipsVisibility", choiceChips(t("svpClipsVisibility"), VISIBILITIES.map((value) => [value, t(`visibility_${value}`)]), visibility, (value) => { visibility = value; help.textContent = t(`visibilityHelp_${value}`); }), help) : null;
    const where = el("div", "svp-clp-where");
    async function channels() {
      where.replaceChildren(waiting());
      try {
        const [all, active] = await Promise.all([ownChannels({ signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }), myChannel()]);
        if (signal.aborted) return;
        channelId = String(active?.id || all[0]?.id || "");
        if (!channelId) {
          const make = textButton("mx-btn", "user-plus", t("svpChCreate"));
          make.addEventListener("click", () => createChannel(make));
          where.replaceChildren(el("p", "svp-result-facts", t("svpClipsNeedChannel")), make);
        } else if (all.length > 1) where.replaceChildren(group("svpClipsChannel", choiceChips(t("svpClipsChannel"), all.map((item) => [String(item.id), item.name || item.username]), channelId, (value) => { channelId = value; })));
        else where.replaceChildren();
        save.disabled = !channelId;
        ui.enhance(where);
      } catch (problem) {
        if (signal.aborted) return;
        console.error("SuperVidPlayer could not load the channels", problem);
        const again = textButton("mx-btn", "refresh-cw", t("svpRetry"));
        again.addEventListener("click", () => void channels());
        where.replaceChildren(el("p", "svp-dialog-error", t("svpClipsErrChannels")), again);
        ui.enhance(where);
      }
    }
    if (signedIn) {
      void channels();
      document.addEventListener("svp-channel-change", () => void channels(), { signal });
    } else {
      where.append(el("p", "svp-result-facts", t(window.SVPStorage.say("svpClpGuestNote"))));
      save.disabled = false;
    }

    const other = textButton("mx-btn mx-btn-text", "search", t("svpClpOther"));
    other.addEventListener("click", find);
    stage.replaceChildren(
      el("div", "svp-clp-source-line", [el("p", "svp-result-facts", [`${t("svpClipsFrom")} `, own(found.title)]), other]),
      el("div", "svp-clp-columns", [
        el("div", "svp-clp-column", [screen, el("div", "svp-clp-track", [strip, rule, length > 120 ? whole : null])]),
        el("div", "svp-clp-column", [el("div", "svp-clp-setting", [times, lengths]), title.box, where, who]),
      ]),
    );
    ui.enhance(stage);
    set(range, null, true);
    void storyboard(found, signal).then((value) => { if (value && !signal.aborted) { board = value; drawFrames(); } });
    const resize = new ResizeObserver(drawFrames);
    resize.observe(frames);
    signal.addEventListener("abort", () => resize.disconnect());

    save.onclick = async () => {
      for (const side of ["start", "end"]) if (boxes[side].input.hasAttribute("aria-invalid")) { error.textContent = t("svpClipsErrTime"); return boxes[side].input.focus(); }
      const name = title.input.value.trim();
      if (!name) { error.textContent = t("svpClipsTitleRequired"); return title.input.focus(); }
      save.disabled = true;
      error.textContent = "";
      try {
        if (signedIn) await makeClip({ sourceId: String(found.id), start: range.start, end: range.end, title: name, channelId, visibility });
        else {
          keepGuest([{
            id: `clip-${crypto.randomUUID()}`, guest: true, title: name, kind: found.kind === "short" ? "short" : "video", thumbnail: frame(media) || safeMedia(found.thumbnail), durationSeconds: round(range.end - range.start), createdAt: new Date().toISOString(),
            clip: { sourceId: String(found.id), sourceTitle: found.title, sourceChannelId: found.channelId, sourceChannelName: found.channelName, sourceChannelHandle: found.channelHandle, start: range.start, end: range.end },
          }, ...guestClips()]);
          changed();
        }
        window.MunetiosUI.closeModal(modal);
        ui.toast(t(signedIn || window.SVPStorage.blocked ? "svpClipsCreated" : "svpClpSaved"), { icon: "scissors", ...(window.SVPPages.page() !== "clips" && { actions: [{ label: t("svpPlsOpen"), onClick: () => { window.SVPPages.go(window.SVPPages.clips()); scrollTo({ top: 0, behavior: "instant" }); } }] }) });
      } catch (problem) {
        console.error("SuperVidPlayer could not create the clip", problem);
        error.textContent = why(problem, "svpClipsErrCreate");
        save.disabled = false;
      }
    };
  }

  if (video?.id) void choose(String(video.id), start, end);
  else find();
  return modal;
}
/** The picture that shows now, small enough to keep. */
function frame(media) {
  if (media.readyState < 2 || !media.videoWidth) return "";
  try {
    const canvas = el("canvas");
    canvas.width = 480;
    canvas.height = Math.round(480 * media.videoHeight / media.videoWidth);
    canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.75);
  } catch { return ""; }
}
