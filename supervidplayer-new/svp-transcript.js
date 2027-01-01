/*!
 * New SuperVidPlayer transcript and moments. svp-watch.js opens each one in its tab.
 * The transcript follows the video until someone scrolls it. Moments are places in a video to come back to: on the
 * account when signed in, or in this browser under "svp-moments:<video id>", like in the current SuperVidPlayer.
 */
import { languageName, trackName } from "./svp-player.js";
import { menuButton, note } from "./svp-comments.js";
import { request } from "./svp-search.js";
import { bone, choiceChips, clock, el, field, own, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
const timeButton = (seconds) => { const node = el("time", "svp-line-time", clock(seconds)); node.dir = "ltr"; node.dateTime = `PT${Math.floor(seconds)}S`; return node; };

/** Returns { setTracks(tracks), time(seconds), shown() }. */
export function openTranscript(panel, { seek }) {
  let tracks = null; // null until they're known
  let track = null;
  let rows = [];
  let current = -1;
  let following = true;
  let stamps = true;
  const wait = () => panel.replaceChildren(el("h2", "", t("svpTrTitle")), ...Array.from({ length: 6 }, () => bone("svp-bone svp-line-bone")));
  wait();
  let list;
  let sync;
  let status;
  function draw() {
    if (!tracks?.length) return panel.replaceChildren(note("captions-off", t("svpWtNoTranscript")));
    const find = el("input");
    Object.assign(find, { type: "search", placeholder: t("svpTrSearch"), autocomplete: "off" });
    find.dir = "auto";
    find.setAttribute("aria-label", t("svpTrSearch"));
    find.addEventListener("input", () => filter(find.value));
    status = el("p", "svp-results-status");
    status.setAttribute("role", "status");
    const input = el("input");
    input.type = "checkbox";
    input.checked = stamps;
    input.addEventListener("change", () => { stamps = input.checked; list.classList.toggle("is-plain", !stamps); });
    const copy = el("button", "mx-icon-btn", ui.icon("copy"));
    copy.type = "button";
    copy.title = t("svpTrCopy");
    copy.setAttribute("aria-label", t("svpTrCopy"));
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(track.cues.map((cue) => (stamps ? `${clock(cue.start)} ` : "") + cue.text).join("\n"));
        ui.toast(t("svpTrCopied"), { icon: "check" });
      } catch (error) {
        console.error("SuperVidPlayer could not copy the transcript", error);
        ui.toast(t("svpTrCopyFailed"), { type: "error" });
      }
    });
    list = el("ol", `svp-lines${stamps ? "" : " is-plain"}`);
    list.setAttribute("aria-label", t("svpTrTitle"));
    const away = () => { following = false; sync.hidden = current < 0; };
    for (const type of ["wheel", "touchmove", "pointerdown"]) list.addEventListener(type, (event) => { if (type !== "pointerdown" || event.target === list) away(); }, { passive: true });
    list.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const next = event.key === "ArrowDown" ? "nextElementSibling" : "previousElementSibling";
      let item = event.target.closest("li")?.[next];
      while (item?.hidden) item = item[next];
      if (!item) return;
      event.preventDefault();
      event.stopPropagation();
      away();
      item.firstChild.focus();
    });
    sync = textButton("mx-btn mx-btn-filled svp-chat-jump", "locate-fixed", t("svpTrSync"));
    sync.hidden = true;
    sync.addEventListener("click", () => { following = true; sync.hidden = true; find.value = ""; filter(""); reveal(true); });
    const languages = tracks.length > 1 ? choiceChips(t("svpTrLanguage"), tracks.map((item, index) => [String(index), trackName(item)]), String(tracks.indexOf(track)), (value) => { track = tracks[value]; fill(); }) : null;
    panel.replaceChildren(
      el("div", "svp-tab-head", [el("h2", "", t("svpTrTitle")), copy]),
      el("label", "svp-find", [ui.icon("search"), find]),
      ...(languages ? [languages] : [el("p", "svp-result-facts", languageName(track.language))]),
      el("label", "mx-check", [input, el("span", "", t("svpTrTimestamps"))]), status,
      el("div", "svp-chat-window", [list, sync]),
    );
    ui.enhance(panel);
    fill();
  }
  function fill() {
    current = -1;
    rows = track.cues.map((cue) => {
      const text = el("span", "svp-line-text", cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text);
      text.dir = "auto";
      const button = el("button", "svp-line", [timeButton(cue.start), text]);
      button.type = "button";
      button.addEventListener("click", () => { following = true; sync.hidden = true; seek(cue.start); });
      return { cue, text, plain: text.textContent, item: el("li", "", button) };
    });
    list.lang = track.language || "";
    list.replaceChildren(...rows.map(({ item }) => item));
  }
  function filter(value) {
    const wanted = fold(value.trim());
    let found = 0;
    for (const { item, text, plain } of rows) {
      const at = wanted ? fold(plain).indexOf(wanted) : -1;
      item.hidden = Boolean(wanted) && at < 0;
      if (item.hidden) continue;
      found++;
      // Accents can change the length, so only text that lines up is marked
      if (wanted && fold(plain).length === plain.length) text.replaceChildren(plain.slice(0, at), el("mark", "", plain.slice(at, at + wanted.length)), plain.slice(at + wanted.length));
      else text.textContent = plain;
    }
    status.textContent = found ? "" : t("svpTrNoMatches");
    list.dataset.empty = t("svpTrNoMatches");
    list.classList.toggle("is-empty", !found);
    if (wanted) following = false;
  }
  function reveal(now) {
    const row = rows[current]?.item;
    if (!row || !list.clientHeight) return;
    const top = list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - row.offsetHeight) / 2;
    list.scrollTo({ top, behavior: now || window.SVPSettings.calm() ? "instant" : "smooth" });
  }
  return {
    setTracks(value) {
      tracks = value;
      track = tracks.find((item) => item.language?.split("-")[0] === ui.locale.split("-")[0]) || tracks[0];
      draw();
    },
    time(seconds) {
      if (!track || !rows.length) return;
      const index = track.cues.findLastIndex((cue) => cue.start <= seconds + 0.05);
      if (index === current) return;
      rows[current]?.item.firstChild.removeAttribute("aria-current");
      current = index;
      rows[current]?.item.firstChild.setAttribute("aria-current", "true");
      if (following) reveal();
    },
    shown() { if (following && rows.length) reveal(true); },
  };
}

/* ------------------------------------------------------------- moments */
/** Chapters and saved moments. Returns { time(seconds) }. */
export function openMoments(panel, video, { seek, now, chapters, signal }) {
  const key = `svp-moments:${video.id}`;
  let moments = [];
  const signedIn = () => settings.signedIn();
  const local = () => { try { const saved = JSON.parse(localStorage.getItem(key)); return Array.isArray(saved) ? saved.filter((item) => Number.isFinite(item?.time)) : []; } catch { return []; } };
  const store = (list) => { if (list.length) localStorage.setItem(key, JSON.stringify(list)); else localStorage.removeItem(key); };
  const add = textButton("mx-btn mx-btn-filled", "bookmark-plus", t("svpMomentSave"));
  const list = el("ul", "svp-moments");
  const where = el("p", "svp-result-facts");
  const chapterRows = chapters.map((chapter) => {
    const button = el("button", "svp-line", [timeButton(chapter.start), own(chapter.title)]);
    button.type = "button";
    button.addEventListener("click", () => seek(chapter.start));
    return { start: chapter.start, button };
  });
  panel.replaceChildren(...[
    chapterRows.length ? el("h2", "", t("watchChapters")) : null,
    chapterRows.length ? el("ol", "svp-moments", chapterRows.map(({ button }) => el("li", "", button))) : null,
    el("div", "svp-tab-head", [el("h2", "", t("svpMomentsYours")), add]), list, where,
  ].filter(Boolean));
  const failed = (error) => { console.error("SuperVidPlayer could not change the moments", error); ui.toast(t("svpMomentFailed"), { type: "error" }); };

  async function save(time, name) {
    const at = Math.round(time * 10) / 10;
    if (signedIn()) return (await request("/moments", { method: "POST", body: { videoId: video.id, time: at, name } })).moment;
    const moment = { id: `local-${at}`, time: at, name };
    store([...local().filter((item) => item.id !== moment.id), moment].sort((a, b) => a.time - b.time));
    return moment;
  }
  function put(moment) { moments = [...moments.filter((item) => item.id !== moment.id), moment].sort((a, b) => a.time - b.time); draw(); }
  async function remove(moment) {
    try {
      if (signedIn()) await request(`/moments?${new URLSearchParams({ id: moment.id })}`, { method: "DELETE" });
      else store(local().filter((item) => item.id !== moment.id));
      moments = moments.filter((item) => item.id !== moment.id);
      draw();
      ui.toast(t("svpMomentDeleted"), { icon: "trash-2", actions: [{ label: t("undo"), onClick: async () => { try { put(await save(moment.time, moment.name || "")); } catch (error) { failed(error); } } }] });
    } catch (error) { failed(error); }
  }
  function rename(moment, item) {
    const name = field("input", t("svpMomentNamePlaceholder"), moment.name || "");
    name.input.maxLength = 120; // what the server keeps
    const done = textButton("mx-btn mx-btn-filled", "check", t("save"));
    const go = async () => {
      done.disabled = true;
      try { put(await save(moment.time, name.input.value.trim())); } catch (error) { failed(error); done.disabled = false; }
    };
    done.addEventListener("click", go);
    name.input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void go(); } if (event.key === "Escape") { event.preventDefault(); draw(); } });
    item.replaceChildren(el("div", "svp-moment-edit", [name.box, done]));
    name.input.focus();
  }
  function draw() {
    list.replaceChildren(...(moments.length ? moments.map((moment) => {
      const jump = el("button", "svp-line", [timeButton(moment.time), own(moment.name || t("svpMomentUnnamed"))]);
      jump.type = "button";
      jump.addEventListener("click", () => seek(moment.time));
      const item = el("li", "svp-moment");
      item.append(jump, menuButton(t("playerMoreOptions"), () => [["pencil", t("svpMomentRename"), () => rename(moment, item)], ["trash-2", t("svpDelete"), () => remove(moment)]]));
      return item;
    }) : [el("li", "", note("bookmark", t("svpMomentsEmpty")))]));
    where.textContent = moments.length ? t(signedIn() ? "svpMomentsAccount" : window.SVPStorage.say("svpMomentsLocal")) : "";
  }
  add.addEventListener("click", async () => {
    add.disabled = true;
    try {
      const moment = await save(now(), "");
      put(moment);
      ui.toast(t("svpMomentSaved", { time: clock(moment.time) }), { icon: "bookmark-check" });
    } catch (error) { failed(error); }
    add.disabled = false;
  });
  async function load() {
    try {
      await settings.ready;
      moments = signedIn() ? (await request(`/moments?${new URLSearchParams({ videoId: video.id })}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })).moments : local();
      draw();
    } catch (error) {
      if (signal.aborted) return;
      console.error("SuperVidPlayer could not load the moments", error);
      const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", load);
      list.replaceChildren(el("li", "", retry));
    }
  }
  list.append(el("li", "", bone("svp-bone svp-line-bone")));
  void load();
  return {
    time(seconds) {
      const index = chapterRows.findLastIndex(({ start }) => start <= seconds + 0.05);
      chapterRows.forEach(({ button }, at) => { if (at === index) button.setAttribute("aria-current", "true"); else button.removeAttribute("aria-current"); });
    },
  };
}
