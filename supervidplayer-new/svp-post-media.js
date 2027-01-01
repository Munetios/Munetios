/*!
 * New SuperVidPlayer: what goes into a post. Choosing a video (your own first, and any other by searching), and
 * inserting a picture from Munetios Photos. svp-posts.js uses both.
 *
 * Munetios Photos shows its own pictures in a frame, so SuperVidPlayer only gets the one someone picks.
 */
import { openDialog, request, whatFailed } from "./svp-search.js";
import { clock, el, field, own, picture, safeMedia, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const close = (modal) => window.MunetiosUI.closeModal(modal);

/* ------------------------------------------------------------- pictures */
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const IMAGE_TYPES = TYPES.join(",");
const LARGEST = 6 * 1024 * 1024; // the server takes 8 MB
const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.addEventListener("load", () => resolve(reader.result));
  reader.addEventListener("error", () => reject(reader.error));
  reader.readAsDataURL(file);
});
/** A picture as the server takes it. Big ones and other kinds are drawn again, smaller. */
export async function readImage(file) {
  if (TYPES.includes(file.type) && file.size <= LARGEST) return readFile(file);
  const drawn = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / Math.max(drawn.width, drawn.height));
  const canvas = el("canvas");
  canvas.width = Math.max(1, Math.round(drawn.width * scale));
  canvas.height = Math.max(1, Math.round(drawn.height * scale));
  canvas.getContext("2d").drawImage(drawn, 0, 0, canvas.width, canvas.height);
  drawn.close();
  const blob = await new Promise((done) => canvas.toBlob(done, "image/webp", 0.9));
  if (!blob) throw new Error("The picture can't be read");
  return readFile(blob);
}

/* ------------------------------------------------------------- Munetios Photos */
function spinner() {
  const box = el("div", "spinner-container is-lg");
  box.innerHTML = '<svg class="google-spinner" viewBox="0 0 50 50" aria-hidden="true" focusable="false"><circle class="spinner-circle" cx="25" cy="25" r="20" fill="none" stroke-width="5"></circle></svg>';
  box.setAttribute("role", "status");
  box.setAttribute("aria-label", t("loading"));
  return box;
}
/** Opens Munetios Photos over the page. `done(blob)` gets the picture. */
export function openPhotos(returnTo, done) {
  const title = el("h2", "", t("svpPostFromPhotos"));
  title.id = "svpPhotosTitle";
  const leave = el("button", "mx-icon-btn", ui.icon("x"));
  leave.type = "button";
  leave.setAttribute("aria-label", t("close"));
  leave.setAttribute("data-mu-close", "");
  const body = el("div", "svp-photos-body");
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon("images"));
  mark.setAttribute("aria-hidden", "true");
  const box = el("div", "mu-dialog svp-photos-box", [el("header", "mu-dialog-header", [el("div", "mu-dialog-heading", [mark, title]), leave]), body]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", title.id);
  const modal = el("div", "mu-modal svp-photos", box);
  modal.id = "svpPhotosModal";
  modal.hidden = true;
  modal.dataset.muTheme = "light"; // Munetios Photos draws its list for a light page, and the layer behind is white

  let stop = () => {};
  const message = (icon, heading, action) => {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    const note = el("div", "mx-empty", [mark, el("h3", "", heading), action || null]);
    note.setAttribute("role", "status");
    body.replaceChildren(note);
    ui.enhance(body);
  };
  function load() {
    stop();
    // On munetios.com it's the Photos site, which has this browser's photos. Elsewhere it's the copy on this site, with the account's.
    const url = new URL(location.hostname.endsWith(".munetios.com") ? "https://photos.munetios.com/" : "/photos/", location.origin);
    url.searchParams.set("omniwrite-picker", "image");
    const channel = new MessageChannel();
    const wait = spinner();
    const frame = el("iframe", "is-loading");
    frame.title = t("svpPostFromPhotos");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.src = url.href;
    const timer = setTimeout(() => fail(new Error("Munetios Photos took too long")), 55000);
    stop = () => { stop = () => {}; clearTimeout(timer); channel.port1.close(); frame.remove(); };
    const fail = (problem) => {
      console.error("SuperVidPlayer could not load Munetios Photos", problem);
      stop();
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", load);
      message("cloud-off", t("svpPostPhotosFailed"), retry);
    };
    frame.addEventListener("load", () => frame.contentWindow.postMessage({ type: "munetios-photos-picker", room: Math.max(200, innerHeight - 210) }, url.origin, [channel.port2]), { once: true });
    channel.port1.onmessage = ({ data }) => {
      if (data?.type === "grid" && data.height > 0) {
        clearTimeout(timer);
        wait.remove();
        frame.classList.remove("is-loading");
        frame.style.height = `${data.height}px`;
      } else if (data?.type === "empty") {
        stop();
        message("images", t("svpPostPhotosEmpty"));
      } else if (data?.type === "error") fail(new Error("Munetios Photos could not load"));
      else if (data?.type === "selection" && data.blob instanceof Blob && data.blob.type.startsWith("image/")) {
        close(modal);
        done(data.blob);
      }
    };
    body.replaceChildren(wait, frame);
  }
  if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  window.MunetiosUI.openModal(modal);
  new MutationObserver(() => { if (modal.hidden) stop(); }).observe(modal, { attributes: true, attributeFilter: ["hidden"] }); // closed in any way
  load();
}

/* ------------------------------------------------------------- choosing a video */
/** A video's id, from its link. */
function videoIn(text) {
  try {
    const url = new URL(text);
    if (!/^https?:$/.test(url.protocol)) return "";
    return url.searchParams.get("v") || (/\/shorts\/([\w-]+)/.exec(url.pathname) || [])[1] || "";
  } catch { return ""; }
}
const canShow = (video) => video?.id && video.published !== false && (!video.status || video.status === "ready") && (!video.visibility || ["public", "unlisted"].includes(video.visibility));

/** `done(video)` gets the one someone picks. */
export function chooseVideo(channelId, returnTo, done) {
  const words = field("input", t("svpClpFind"));
  words.box.classList.add("svp-ch-find");
  words.input.autocomplete = "off";
  words.input.enterKeyHint = "search";
  words.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  const part = (heading) => {
    const title = el("h3", "svp-clp-heading", heading);
    const list = el("ul", "svp-clp-found");
    const node = el("section", "svp-post-find", [title, list]);
    node.setAttribute("aria-label", heading);
    node.hidden = true;
    return { node, list };
  };
  const mine = part(t("svpPostYourVideos"));
  const others = part(t("svpSearchResults"));
  const more = textButton("mx-btn", "chevron-down", t("watchShowMore"));
  more.hidden = true;
  const status = el("p", "svp-search-explain");
  status.setAttribute("role", "status");
  const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
  retry.hidden = true;
  const modal = openDialog("svpChooseVideoModal", "clapperboard", t("svpPostChooseVideo"), [words.box, el("div", "svp-post-finds", [mine.node, others.node, more, status, retry])], [], returnTo);
  modal.querySelector(".mu-dialog").classList.add("svp-post-dialog");
  modal.querySelector(".mu-dialog-actions [data-mu-close]").textContent = t("svpCancel");
  ui.enhance(modal);
  words.input.focus({ preventScroll: true });

  const life = new AbortController();
  new MutationObserver(() => { if (modal.hidden) life.abort(); }).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
  const pick = (video) => { close(modal); done(video); };
  const item = (video) => {
    const thumb = el("span", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))));
    if (video.durationSeconds) thumb.append(el("span", "svp-result-time", clock(video.durationSeconds)));
    const button = el("button", "svp-clp-pick", [thumb, el("span", "svp-result-text", [el("span", "svp-clp-name", own(video.title)), video.channelName ? el("span", "svp-result-facts", own(video.channelName)) : null])]);
    button.type = "button";
    button.dataset.video = video.id;
    button.addEventListener("click", () => pick(video));
    return el("li", "", button);
  };
  const fill = ({ node, list }, videos, add = false) => {
    list[add ? "append" : "replaceChildren"](...videos.map(item));
    node.hidden = !list.childElementCount;
    ui.enhance(list);
  };

  let yours = null; // the channel's videos, once they're here
  let asked = null;
  let cursor = null;
  const limit = (signal) => AbortSignal.any([life.signal, signal, AbortSignal.timeout(30000)]);
  async function look(next = false) {
    asked?.abort();
    const { signal } = asked = new AbortController();
    const text = words.input.value.trim();
    retry.hidden = true;
    more.hidden = true;
    status.textContent = t("loading");
    if (!next) fill(others, []);
    try {
      const id = videoIn(text);
      if (id) {
        const { video } = await request(`/watch?${new URLSearchParams({ video: id })}`, { signal: limit(signal) });
        if (signal.aborted) return;
        fill(mine, []);
        fill(others, video ? [video] : []);
      } else {
        yours ||= channelId ? ((await request(`/videos?${new URLSearchParams({ channelId })}`, { signal: limit(signal) })).videos || []).filter(canShow) : []; // no channel: only searching
        if (signal.aborted) return;
        const matches = text ? yours.filter((video) => String(video.title || "").toLocaleLowerCase().includes(text.toLocaleLowerCase())) : yours;
        if (!next) fill(mine, matches);
        cursor = next ? cursor : null;
        if (text) {
          const params = settings.apply(new URLSearchParams({ q: text, ...(cursor && { cursor }) }));
          const page = await request(`/search?${params}`, { signal: limit(signal) });
          if (signal.aborted) return;
          fill(others, (page.videos || []).filter((video) => canShow(video) && !yours.some((one) => one.id === video.id)), next);
          cursor = page.nextCursor && page.nextCursor !== cursor ? page.nextCursor : null;
        }
        more.hidden = !cursor;
      }
      status.textContent = mine.node.hidden && others.node.hidden ? t(text ? "svpClpNothing" : "svpPostNoVideos") : "";
    } catch (problem) {
      if (signal.aborted || life.signal.aborted) return;
      console.error("SuperVidPlayer could not look for videos", problem);
      const gone = problem.status === 404 || problem.status === 403;
      status.textContent = whatFailed(gone ? "svpClpNothing" : "svpErrVideos", problem);
      retry.hidden = gone;
    }
  }
  let timer = 0;
  words.input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(look, 350); });
  words.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); clearTimeout(timer); void look(); } });
  life.signal.addEventListener("abort", () => clearTimeout(timer));
  more.addEventListener("click", () => void look(true));
  retry.addEventListener("click", () => void look());
  void look();
}
