/*!
 * New SuperVidPlayer: the dialog that creates a channel, or changes one. New pictures are placed by dragging, and cut
 * to their shape here before they're sent.
 *
 *   openChannelEditor(channel or null, { returnTo, focus, done(channel) })
 *     focus   "picture", "banner", "description" or "links": where to start
 */
import { bannerVideoField, safeImage } from "./svp-banner-video.js";
import { openDialog, request, whatFailed } from "./svp-search.js";
import { el, field, iconButton, textButton, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);
const HANDLE = /^[a-z0-9._-]{3,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export { safeImage };
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* ------------------------------------------------------------- pictures */
/** A picture that can be changed. result(): undefined when it's the same, null when it's gone, or the new one. */
function pictureEditor({ className, ratio, width, saved, choose, blank }) {
  let image = null; // a new one: { node, x, y, zoom }
  let gone = false;
  const frame = el("div", `svp-yc-frame ${className}`);
  const picker = el("input");
  Object.assign(picker, { type: "file", accept: "image/*", hidden: true });
  const change = textButton("mx-btn", "image-plus", t(choose));
  const remove = iconButton("", "trash-2", t("svpChRemoveImage"));
  const smaller = iconButton("", "zoom-out", t("svpYcZoomOut"));
  const bigger = iconButton("", "zoom-in", t("svpYcZoomIn"));
  for (const button of [remove, smaller, bigger]) button.title = button.getAttribute("aria-label");
  const tools = el("div", "svp-yc-frame-tools", [change, smaller, bigger, remove]);

  function place() {
    const { node, x, y, zoom } = image;
    const shape = node.naturalWidth / node.naturalHeight / ratio;
    const [w, h] = [Math.max(1, shape) * zoom * 100, Math.max(1, 1 / shape) * zoom * 100];
    Object.assign(node.style, { width: `${w}%`, height: `${h}%`, left: `${(100 - w) * x}%`, top: `${(100 - h) * y}%` });
    smaller.disabled = zoom <= 1;
    bigger.disabled = zoom >= 4;
  }
  function draw() {
    const url = gone ? "" : safeImage(saved);
    let shown = image?.node;
    if (!shown && url) { shown = el("img"); shown.src = url; }
    if (shown) shown.alt = "";
    frame.replaceChildren(shown || el("span", "svp-yc-frame-blank", ui.icon(blank)));
    frame.classList.toggle("is-placing", Boolean(image));
    remove.hidden = !shown;
    smaller.hidden = bigger.hidden = !image;
    if (image) {
      frame.tabIndex = 0;
      frame.setAttribute("role", "group");
      frame.setAttribute("aria-label", t("svpYcPlace"));
      place();
    } else for (const name of ["tabindex", "role", "aria-label"]) frame.removeAttribute(name);
  }
  /** Moves what shows by part of the frame's size. */
  function move(dx, dy) {
    const { node } = image;
    const [w, h] = [parseFloat(node.style.width) / 100 - 1, parseFloat(node.style.height) / 100 - 1];
    if (w > 0.001) image.x = clamp(image.x - dx / w, 0, 1);
    if (h > 0.001) image.y = clamp(image.y - dy / h, 0, 1);
    place();
  }
  const zoom = (by) => { image.zoom = clamp(image.zoom + by, 1, 4); place(); };
  smaller.addEventListener("click", () => zoom(-0.25));
  bigger.addEventListener("click", () => zoom(0.25));
  frame.addEventListener("wheel", (event) => { if (image) { event.preventDefault(); zoom(event.deltaY < 0 ? 0.1 : -0.1); } }, { passive: false });
  frame.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[event.key];
    if (!image || !step && !["+", "=", "-"].includes(event.key)) return;
    event.preventDefault();
    if (step) move(...step); else zoom(event.key === "-" ? -0.1 : 0.1);
  });
  frame.addEventListener("pointerdown", (event) => {
    if (!image || event.button) return;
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
  change.addEventListener("click", () => picker.click());
  picker.addEventListener("change", async () => {
    const [file] = picker.files;
    picker.value = "";
    if (!file) return;
    const node = el("img");
    node.draggable = false;
    node.src = URL.createObjectURL(file);
    try {
      await node.decode();
      if (!node.naturalWidth) throw new Error("The picture has no size");
      image = { node, x: 0.5, y: 0.5, zoom: 1 };
      gone = false;
      draw();
    } catch (error) {
      console.error("SuperVidPlayer could not read the picture", error);
      URL.revokeObjectURL(node.src);
      ui.toast(t("svpYcImageFailed"), { type: "error" });
    }
  });
  remove.addEventListener("click", () => { image = null; gone = true; draw(); change.focus({ preventScroll: true }); });
  draw();
  return {
    frame, tools: el("div", "", [tools, picker]), change,
    result() {
      if (!image) return gone && saved ? null : undefined;
      const { node, x, y, zoom: by } = image;
      const [w, h] = [node.naturalWidth, node.naturalHeight];
      const cut = Math.min(w, h * ratio) / by;
      const canvas = el("canvas");
      canvas.width = Math.round(Math.min(cut, width));
      canvas.height = Math.max(1, Math.round(canvas.width / ratio));
      canvas.getContext("2d").drawImage(node, (w - cut) * x, (h - cut / ratio) * y, cut, cut / ratio, 0, 0, canvas.width, canvas.height);
      const small = canvas.toDataURL("image/webp", 0.9);
      // Some browsers can't make WebP. A wide PNG would be too big to send.
      return small.startsWith("data:image/webp") ? small : ratio > 1 ? canvas.toDataURL("image/jpeg", 0.9) : canvas.toDataURL("image/png");
    },
  };
}

/* ------------------------------------------------------------- the country */
let codes = null;
const countryName = (code) => { try { return new Intl.DisplayNames([ui.locale, "en"], { type: "region" }).of(code) || code; } catch { return code; } };
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
function countryPicker(value) {
  let chosen = value || "";
  const button = textButton("mx-btn svp-yc-country", "map-pin", "");
  const search = field("input", t("search"));
  const list = el("div", "svp-yc-countries");
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", t("svpChCountry"));
  const box = el("div", "svp-yc-country-box", [search.box, list]);
  box.hidden = true;
  const draw = () => {
    wordsOf(button).textContent = chosen ? countryName(chosen) : t("svpChNoCountry");
    button.setAttribute("aria-expanded", String(!box.hidden));
    if (box.hidden) return;
    const words = plain(search.input.value.trim());
    const all = [...new Set([...(codes || []), ...(chosen ? [chosen] : [])])].map((code) => [code, countryName(code)]).sort((a, b) => a[1].localeCompare(b[1], ui.locale));
    list.replaceChildren(...[["", t("svpChNoCountry")], ...all].filter(([, name]) => plain(name).includes(words)).map(([code, name]) => {
      const item = textButton("mx-menu-item", code === chosen ? "circle-check" : "circle", name);
      item.setAttribute("role", "radio");
      item.setAttribute("aria-checked", String(code === chosen));
      item.addEventListener("click", () => { chosen = code; box.hidden = true; draw(); button.focus({ preventScroll: true }); });
      return item;
    }));
  };
  button.addEventListener("click", async () => {
    box.hidden = !box.hidden;
    search.input.value = "";
    draw();
    if (box.hidden) return;
    search.input.focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest" });
    if (codes) return;
    try { codes = (await request("/country")).countries.filter((code) => /^[A-Z]{2}$/.test(code)); draw(); }
    catch (error) { console.error("SuperVidPlayer could not load the countries", error); ui.toast(whatFailed("svpErrCountries", error), { type: "error" }); }
  });
  search.input.addEventListener("input", draw);
  draw();
  return { node: el("div", "", [button, box]), value: () => chosen };
}

/* ------------------------------------------------------------- the dialog */
export function openChannelEditor(channel, { returnTo, focus, done } = {}) {
  const banner = pictureEditor({ className: "is-banner", ratio: 5, width: 2560, saved: channel?.banner, choose: "svpChBanner", blank: "image" });
  const face = pictureEditor({ className: "is-face", ratio: 1, width: 800, saved: channel?.profilePictureUrl, choose: "svpChProfilePicture", blank: "camera" });
  // It's one of the channel's videos, so a new channel has none. Only roles that see them can choose one
  const moving = channel && (channel.isOwner || (channel.rights || []).includes("content")) ? bannerVideoField(channel) : null;
  const name = field("input", t("svpChName"), channel?.name || "");
  name.input.maxLength = 80; // what the server takes
  const handle = field("input", t("svpChUsername"), channel?.username || "", " ");
  Object.assign(handle.input, { dir: "ltr", autocapitalize: "none", spellcheck: false });
  const help = handle.box.querySelector(".mx-field-help");
  help.setAttribute("role", "status");
  const about = field("textarea", t("svpChDescription"), channel?.description || "");
  about.input.rows = 5;
  const country = countryPicker(channel?.country);

  // The username is checked while it's typed. The server checks it again.
  let [timer, asking, handleError] = [0, null, ""];
  const username = () => handle.input.value.trim().replace(/^@/, "").toLowerCase();
  const say = (key, wrong = false) => {
    handleError = wrong ? key : "";
    help.textContent = key ? t(key) : t("svpChUsernameHelp", { url: `@${username() || "…"}` });
    help.classList.toggle("is-wrong", wrong);
    handle.input.setAttribute("aria-invalid", String(wrong));
  };
  function check() {
    clearTimeout(timer);
    asking?.abort();
    const value = username();
    if (!value || value === channel?.username) return say("");
    if (!HANDLE.test(value)) return say("svpChUsernameFormat", true);
    say("");
    timer = setTimeout(async () => {
      const mine = asking = new AbortController();
      try {
        const { available } = await request(`/channel/handle?${new URLSearchParams({ handle: value, ...(channel && { channelId: channel.id }) })}`, { signal: mine.signal });
        if (asking === mine && username() === value) say(available ? "svpChUsernameAvailable" : "svpChUsernameTaken", !available);
      } catch (error) { if (error.status === 422 && asking === mine) say("svpChUsernameTaken", true); }
    }, 350);
  }
  handle.input.addEventListener("input", () => { handle.typed = true; check(); });
  if (!channel) name.input.addEventListener("input", () => { // a first idea for it
    if (handle.typed) return;
    handle.input.value = name.input.value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "").slice(0, 30);
    check();
  });
  say("");

  const rows = el("div", "svp-yc-links");
  const more = textButton("mx-btn", "plus", t("svpChAddLink"));
  function addLink({ title = "", url = "" } = {}) {
    const [label, address] = [field("input", t("svpChLinkTitle"), title), field("input", t("svpChLinkUrl"), url)];
    Object.assign(address.input, { dir: "ltr", inputMode: "url", autocapitalize: "none" });
    const gone = iconButton("", "x", t("svpChRemoveLink"));
    gone.title = t("svpChRemoveLink");
    const row = el("div", "svp-yc-link", [label.box, address.box, gone]);
    row.read = () => ({ title: label.input.value.trim(), url: address.input.value.trim() });
    row.start = () => address.input.focus();
    gone.addEventListener("click", () => { const next = row.nextElementSibling || row.previousElementSibling; row.remove(); (next?.querySelector("input") || more).focus(); });
    rows.append(row);
    ui.enhance(row);
    return label.input;
  }
  for (const link of channel?.links || []) addLink(typeof link === "string" ? { url: link } : link);
  more.addEventListener("click", () => addLink().focus());
  /** The links, or null when one of them isn't an address. */
  function links() {
    const all = [];
    for (const row of rows.children) {
      const { title, url } = row.read();
      if (!url && !title) continue;
      try {
        const address = new URL(/^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`);
        if (!/^https?:$/.test(address.protocol) || !/^[^\s%]+\.[^\s%]+$/.test(address.hostname) || address.username || address.password) throw new Error("Not a web address");
        all.push({ title, url: address.href });
      } catch { row.start(); return null; }
    }
    return all;
  }

  const mail = channel?.isOwner ? field("input", t("svpYcEmail"), channel.contactEmail || "") : null;
  let visible = null;
  if (mail) {
    Object.assign(mail.input, { dir: "ltr", inputMode: "email", autocapitalize: "none" });
    visible = el("input");
    Object.assign(visible, { type: "checkbox", checked: Boolean(channel.contactVisible) });
    visible.setAttribute("role", "switch");
  }
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", channel ? "check" : "user-plus", t(channel ? "svpChSave" : "svpChCreate"));
  const group = (key, ...nodes) => { const node = el("section", "svp-dialog-group", [el("h3", "", t(key)), ...nodes]); node.dataset.group = key; return node; };
  const modal = openDialog("svpChannelEditor", channel ? "pencil" : "user-round-plus", t(channel ? "svpChCustomize" : "svpChCreateTitle"), [el("div", "svp-yc-editor", [
    el("div", "svp-yc-pictures", [banner.frame, face.frame]),
    el("div", "svp-yc-picture-tools", [banner.tools, face.tools]),
    el("p", "svp-result-facts", t("svpYcPictureHelp")),
    moving && group("svpBvTitle", el("p", "svp-result-facts", t("svpBvHelp")), moving.node),
    name.box, handle.box, about.box,
    group("svpChLinks", rows, more),
    group("svpChCountry", country.node),
    mail && group("svpChContact", mail.box, el("label", "mx-list-item", [
      el("span", "mx-list-text", [el("span", "mx-list-title", t("svpYcEmailShow")), el("span", "mx-list-sub", t("svpYcEmailShowHelp"))]),
      el("span", "mx-switch", [visible, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]),
    ])),
  ]), error], [save], returnTo);
  modal.querySelector(".mu-dialog").classList.add("svp-yc-dialog");
  ui.enhance(modal);
  ({ picture: face.change, banner: banner.change, description: about.input, links: rows.querySelector("input") || more }[focus] || name.input).focus();

  save.addEventListener("click", async () => {
    const stop = (key, input) => { error.textContent = t(key); input?.focus(); };
    error.textContent = "";
    const values = { name: name.input.value.trim(), username: username(), description: about.input.value.trim(), country: country.value() };
    if (!values.name) return stop("svpNeedName", name.input);
    if (!HANDLE.test(values.username)) return stop("svpChUsernameFormat", handle.input);
    if (handleError) return stop(handleError, handle.input);
    values.links = links();
    if (!values.links) return stop("svpYcBadLink");
    if (mail) {
      values.contactEmail = mail.input.value.trim();
      if (values.contactEmail && !EMAIL.test(values.contactEmail)) return stop("svpYcBadEmail", mail.input);
      values.contactVisible = visible.checked;
    }
    // Only what changed is sent, so someone else's changes to the rest stay
    const same = (key) => JSON.stringify(values[key]) === JSON.stringify(key === "links" ? (channel.links || []).map((link) => ({ title: link.title || "", url: link.url || link })) : key === "contactVisible" ? Boolean(channel[key]) : channel[key] || "");
    if (channel) for (const key of Object.keys(values)) if (same(key)) delete values[key];
    save.disabled = true;
    try {
      const [wide, round] = [banner.result(), face.result()];
      if (wide !== undefined && (channel || wide)) values.banner = wide;
      const clip = moving?.result();
      if (clip !== undefined) values.bannerVideo = clip;
      if (round !== undefined && (channel || round)) values.profilePicture = round;
      const { channel: next } = channel && !Object.keys(values).length ? { channel }
        : await request(channel ? "/channel" : "/channels", { method: channel ? "PATCH" : "POST", body: { ...values, ...(channel && { channelId: channel.id }) }, signal: AbortSignal.timeout(120000) });
      window.MunetiosUI.closeModal(modal);
      ui.toast(t(channel ? "svpChSaved" : "svpChCreated"), { icon: "check" });
      done?.(next);
    } catch (problem) {
      console.error("SuperVidPlayer could not save the channel", problem);
      save.disabled = false;
      if (problem.status === 409 || problem.code === "reserved_username") { say("svpChUsernameTaken", true); return stop("svpChUsernameTaken", handle.input); }
      stop(problem.code === "invalid_banner_video" ? "svpBvGone" : problem.code === "invalid_image" ? "svpYcImageFailed" : channel ? "svpChSaveFailed" : "svpChCreateFailed");
    }
  });
  return modal;
}
