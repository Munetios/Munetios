/*!
 * New SuperVidPlayer: one of a channel's own videos as its banner. It plays over and over without sound while it's in view.
 *
 *   bannerOf(channel, { still })             { art, cover }: the banner to show (its video, its picture, or the plain one), and a
 *                                            picture with its colors, or "". With `still` nothing plays.
 *   bannerVideoField(channel, { onChange })  { node, result() }: choosing the video and what part of it shows. result(): undefined
 *                                            when it's the same, null when it's gone, or { id, x, y, zoom }
 *
 * It waits for a click with less motion, or with the browser's Data Saver. The server only sends a video this viewer can watch.
 */
import { request, whatFailed } from "./svp-search.js";
import { onlineRenditions, SegmentStream } from "./svp-stream.js";
import { bone, clock, el, field, iconButton, own, picture, safeMedia, swapIcon, textButton, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const safeImage = (url) => (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(url || "") ? url : safeMedia(url));

/* ------------------------------------------------------------- playing it */
let choice = null; // true or false once someone played or paused one: every banner follows it until the page loads again
const inView = new Set();
const updateAll = () => { for (const update of inView) update(); };
document.addEventListener("visibilitychange", updateAll);
document.addEventListener("svp-settings-change", updateAll);
const wanted = () => !document.hidden && (choice ?? !(window.SVPSettings.calm() || navigator.connection?.saveData));

/** The video in a box of any shape. place({ x, y, zoom }) says which part shows: 0 to 1 across and down, and how much closer. */
function screen(video, at, { poster = true, still = false } = {}) {
  const image = poster && safeImage(video.thumbnail);
  const node = el("div", "svp-bv", image ? picture(image, () => el("span")) : []);
  const ratio = (width, height) => { if (width > 0 && height > 0) node.style.setProperty("--ar", String(width / height)); };
  const place = ({ x = 0.5, y = 0.5, zoom = 1 } = {}) => { for (const [name, value] of Object.entries({ x, y, zoom })) node.style.setProperty(`--${name}`, String(value)); };
  ratio(video.width, video.height);
  place(at);
  if (still) return { node, place, button: null };

  const media = el("video");
  Object.assign(media, { muted: true, defaultMuted: true, playsInline: true, preload: "none", tabIndex: -1, disablePictureInPicture: true, disableRemotePlayback: true });
  media.setAttribute("aria-hidden", "true");
  node.append(media);
  const button = iconButton("svp-bv-play", "play", t("svpBvPlay"));
  button.title = t("svpBvPlay");
  let [stream, started] = [null, false];
  let roughest = Infinity; // the lowest quality it has loaded
  let again = true; // one more try after a slow measurement
  const draw = () => {
    const label = t(media.paused ? "svpBvPlay" : "svpBvPause");
    if (button.title === label) return;
    swapIcon(button, media.paused ? "play" : "pause");
    button.title = label;
    button.setAttribute("aria-label", label);
  };
  function release() {
    stream?.destroy();
    stream = null;
    started = false;
    node.classList.remove("is-playing");
    media.pause();
    if (media.hasAttribute("src")) { media.removeAttribute("src"); media.load(); }
  }
  function fail(error) {
    if (!started) return;
    console.error("SuperVidPlayer could not play the banner video", error);
    inView.delete(update);
    watching.disconnect();
    release();
    button.hidden = true; // the picture stays
  }
  async function start() {
    started = true;
    again = true;
    roughest = Infinity;
    const all = window.MediaSource ? onlineRenditions(video).filter((item) => MediaSource.isTypeSupported(item.mime)) : [];
    const file = safeMedia(video.previewSrc);
    media.loop = !all.length;
    if (!all.length) {
      if (!file) return fail(new Error("no file"));
      media.src = file;
      return;
    }
    const mine = stream = new SegmentStream(media, all, { onError: fail, onQuality: ({ height }) => { roughest = Math.min(roughest, height); } });
    // A guess, until it has measured the connection
    mine.bandwidth = (navigator.connection?.downlink || 5) * 1e6;
    try { await mine.start("auto"); } catch (error) { if (mine === stream) fail(error); }
  }
  function update() {
    if (!wanted()) return media.pause();
    if (!started) void start();
    if (started) media.play().catch((error) => { if (!["AbortError", "NotAllowedError"].includes(error.name)) fail(error); }); // it can need a click
  }
  media.addEventListener("loadedmetadata", () => ratio(media.videoWidth, media.videoHeight));
  media.addEventListener("playing", () => node.classList.add("is-playing"));
  /** A short video is loaded before the connection is measured: the next time around it's as sharp as it can be. */
  async function sharpen() {
    const mine = stream;
    let best = mine?.buffer && mine.pick();
    if (!best) return;
    if (best.height <= roughest && again) { // all of it is loaded, so nothing measures the connection again: one slow moment isn’t the whole story
      again = false;
      mine.bandwidth = Math.max(mine.bandwidth, ...mine.renditions.map((item) => (item.bandwidth || item.height * 4000) / 0.75)); // the sharp one’s download measures it
      best = mine.pick();
    }
    if (best.height <= roughest) return; // the start can be blurry when the rest isn’t
    const before = roughest;
    try {
      roughest = Infinity;
      await mine.switchTo(best, false);
      if (roughest === Infinity) { roughest = before; return; } // it measured something else meanwhile: the next time around
      await mine.whenIdle();
      if (mine !== stream) return;
      mine.buffer.remove(0, Infinity);
      await mine.whenIdle();
      if (mine === stream) mine.seek();
    } catch (error) { if (mine === stream && error.name !== "AbortError") console.warn("SuperVidPlayer kept the banner video’s quality", error); }
  }
  media.addEventListener("ended", () => { media.currentTime = 0; void sharpen(); update(); });
  media.addEventListener("error", () => { if (!stream && media.hasAttribute("src")) fail(media.error); });
  for (const type of ["play", "pause"]) media.addEventListener(type, draw);
  button.addEventListener("click", () => { choice = media.paused; updateAll(); });
  const watching = new IntersectionObserver((entries) => {
    if (entries.at(-1).isIntersecting) { inView.add(update); update(); return; }
    inView.delete(update);
    media.pause();
    if (!node.isConnected) release(); // it starts again if the page comes back
  });
  watching.observe(node);
  return { node, place, button };
}

export function bannerOf(channel, { still = false } = {}) {
  const wide = safeImage(channel.banner);
  const { video, ...at } = channel.bannerVideo || {};
  const art = el("div", `svp-ch-banner${wide || video ? "" : " is-plain"}`);
  if (wide) {
    const image = el("img");
    image.alt = "";
    image.src = wide;
    art.append(image);
  }
  if (video && !(still && wide)) {
    const { node, button } = screen(video, at, { poster: !wide, still });
    art.append(...[node, button].filter(Boolean));
  }
  return { art, cover: wide || safeImage(video?.thumbnail) };
}

/* ------------------------------------------------------------- choosing it */
// The same rules as the server's
const fits = (video) => video.status === "ready" && video.published && video.guidelineCheck?.state !== "blocked" && ["public", "unlisted"].includes(video.visibility) && video.kind !== "live" && !video.vr
  && !video.ageRestricted && video.rating !== "mature" && !(Date.parse(video.premiereAt) > Date.now()) && !(Date.parse(video.expiresAt) <= Date.now());

export function bannerVideoField(channel, { onChange } = {}) {
  const saved = channel.bannerVideo?.id ? channel.bannerVideo : null;
  let now = saved && { id: String(saved.id), x: saved.x ?? 0.5, y: saved.y ?? 0.5, zoom: saved.zoom ?? 1 };
  const first = JSON.stringify(now);
  let shown = null; // the video in the frame, and its screen
  let videos = null;
  let loading = null;

  const frame = el("div", "svp-yc-frame is-banner is-placing svp-bv-frame");
  frame.tabIndex = 0;
  frame.setAttribute("role", "group");
  frame.setAttribute("aria-label", t("svpBvPlace"));
  const choose = textButton("mx-btn", "clapperboard", "");
  const smaller = iconButton("", "zoom-out", t("svpYcZoomOut"));
  const bigger = iconButton("", "zoom-in", t("svpYcZoomIn"));
  const remove = iconButton("", "trash-2", t("svpBvRemove"));
  for (const button of [smaller, bigger, remove]) button.title = button.getAttribute("aria-label");
  const status = el("p", "svp-result-facts");
  status.setAttribute("role", "status");
  const search = field("input", t("search"));
  const list = el("div", "svp-bv-list");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", t("svpBvChoose"));
  const box = el("div", "svp-bv-box", [search.box, list]);
  box.hidden = true;
  const node = el("div", "svp-bv-field", [frame, status, el("div", "svp-yc-frame-tools", [choose, smaller, bigger, remove]), box]);

  const place = () => {
    shown?.screen.place(now);
    smaller.disabled = now.zoom <= 1;
    bigger.disabled = now.zoom >= 4;
  };
  const changed = () => onChange?.(result());
  function draw() {
    const video = now && (videos?.find((item) => String(item.id) === now.id && fits(item)) || (String(saved?.video?.id) === now.id ? saved.video : null));
    if (String(shown?.id) !== String(video?.id)) {
      shown = video ? { id: video.id, screen: screen(video, now) } : null;
      frame.replaceChildren(...(shown ? [shown.screen.node, shown.screen.button] : []));
      ui.enhance(frame);
    }
    frame.hidden = smaller.hidden = bigger.hidden = !shown;
    remove.hidden = !now;
    wordsOf(choose).textContent = t(now ? "svpBvChange" : "svpBvChoose");
    choose.setAttribute("aria-expanded", String(!box.hidden));
    if (!loading) status.textContent = now && !shown && videos ? t("svpBvGone") : "";
    if (now) place();
  }
  function drawList() {
    if (!videos) return;
    const words = search.input.value.trim().toLocaleLowerCase(ui.locale);
    const all = videos.filter(fits);
    const found = all.filter((video) => (video.title || "").toLocaleLowerCase(ui.locale).includes(words));
    list.replaceChildren(...found.map((video) => {
      const seconds = Number(video.durationSeconds);
      const tile = el("button", "svp-bv-pick", [
        el("span", "svp-bv-thumb", [picture(safeImage(video.thumbnail), () => ui.icon("film")), seconds > 0 ? el("span", "svp-bv-length", clock(seconds)) : null]),
        own(video.title || t("svpYcUntitled")),
      ]);
      tile.type = "button";
      tile.setAttribute("aria-pressed", String(String(video.id) === now?.id));
      tile.addEventListener("click", () => {
        if (String(video.id) !== now?.id) now = { id: String(video.id), x: 0.5, y: 0.5, zoom: 1 };
        box.hidden = true;
        draw();
        changed();
        choose.focus({ preventScroll: true });
        frame.scrollIntoView({ block: "nearest" });
      });
      return tile;
    }));
    search.box.hidden = !all.length;
    if (!found.length) list.append(el("p", "svp-result-facts", t(all.length ? "svpBvNoMatch" : "svpBvNone")));
  }
  async function load() {
    status.textContent = "";
    list.replaceChildren(...Array.from({ length: 4 }, () => bone("svp-bv-bone")));
    loading ||= request(`/videos?${new URLSearchParams({ channelId: channel.id })}`, { signal: AbortSignal.timeout(60000) });
    try {
      videos = ((await loading).videos || []).sort((a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)));
      loading = null;
      drawList();
      draw();
    } catch (error) {
      console.error("SuperVidPlayer could not load the videos for the banner", error);
      loading = null;
      box.hidden = true;
      draw();
      status.textContent = whatFailed("svpErrVideos", error);
    }
  }
  function move(dx, dy) {
    const [inside, outside] = [shown.screen.node.lastElementChild.getBoundingClientRect(), frame.getBoundingClientRect()];
    const [w, h] = [inside.width - outside.width, inside.height - outside.height];
    if (w > 1) now.x = clamp(now.x - dx * outside.width / w, 0, 1);
    if (h > 1) now.y = clamp(now.y - dy * outside.height / h, 0, 1);
    place();
    changed();
  }
  const zoom = (by) => { now.zoom = clamp(Math.round((now.zoom + by) * 100) / 100, 1, 4); place(); changed(); };
  smaller.addEventListener("click", () => zoom(-0.25));
  bigger.addEventListener("click", () => zoom(0.25));
  frame.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[event.key];
    if (event.target !== frame || !step && !["+", "=", "-"].includes(event.key)) return;
    event.preventDefault();
    if (step) move(...step); else zoom(event.key === "-" ? -0.1 : 0.1);
  });
  frame.addEventListener("pointerdown", (event) => {
    if (event.button || event.target.closest("button")) return;
    event.preventDefault();
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(event.pointerId);
    let [x, y] = [event.clientX, event.clientY];
    const end = new AbortController();
    frame.addEventListener("pointermove", (next) => {
      move((next.clientX - x) / frame.clientWidth, (next.clientY - y) / frame.clientHeight);
      [x, y] = [next.clientX, next.clientY];
    }, { signal: end.signal });
    for (const name of ["pointerup", "pointercancel"]) frame.addEventListener(name, () => end.abort(), { signal: end.signal });
  });
  choose.addEventListener("click", async () => {
    box.hidden = !box.hidden;
    search.input.value = "";
    choose.setAttribute("aria-expanded", String(!box.hidden));
    if (box.hidden) return;
    if (videos) drawList(); else await load();
    if (box.hidden) return;
    box.scrollIntoView({ block: "nearest" });
    if (!search.box.hidden) search.input.focus({ preventScroll: true });
  });
  search.input.addEventListener("input", drawList);
  remove.addEventListener("click", () => { now = null; drawList(); draw(); changed(); choose.focus({ preventScroll: true }); });

  function result() { return JSON.stringify(now) === first ? undefined : now && { ...now }; }
  draw();
  if (now && !shown) void load();
  return { node, result };
}
