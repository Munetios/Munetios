// Background effects dialog: live preview, blur, built-in and custom backgrounds, mirror, lighting.
import { t } from "./i18n.js";
import { el, icon, dialog, button, toast, switchControl, settingRow } from "./ui.js";
import { preferences } from "./prefs.js";
import { getMedia, setCam } from "./devices.js";
import { BUILT_IN_BACKGROUNDS, paintBuiltIn, saveFile, deleteFile, loadFile } from "./effects.js";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export function showEffectsDialog() {
  const m = getMedia();
  const video = el("video", { class: "meet-effects-video", autoplay: true, playsinline: true, muted: true, "aria-label": t("cameraPreview") });
  video.muted = true;
  const note = el("p", { class: "mu-muted meet-effects-note", role: "status" });
  const grid = el("div", { class: "meet-effects-grid", role: "radiogroup", "aria-label": t("backgroundEffects") });
  const fileInput = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
  let customUrl = null;

  function syncVideo() {
    const track = m.camTrack;
    video.srcObject = track ? new MediaStream([track]) : null;
    video.classList.toggle("is-mirrored", preferences.get().video.mirror);
    note.textContent = track ? "" : t("effectsTurnOnCamera");
  }
  const onTrack = () => syncVideo();
  m.addEventListener("camTrack", onTrack);
  const onSlow = () => toast(t("effectsSlow"), "warning");
  const onFailed = () => { toast(t("effectsFailed"), "error"); render(); };
  m.addEventListener("effectsSlow", onSlow);
  m.addEventListener("effectsFailed", onFailed);

  async function choose(value) {
    preferences.set("video", "background", value);
    render();
    note.textContent = value === "none" ? "" : t("effectsLoading");
    try { await m.applyEffects(); note.textContent = m.camTrack ? "" : t("effectsTurnOnCamera"); syncVideo(); }
    catch { note.textContent = t("effectsFailed"); }
  }
  function tile(value, label, preview) {
    const selected = preferences.get().video.background === value;
    return el("button", { type: "button", class: "meet-effect-tile" + (selected ? " is-selected" : ""), role: "radio", "aria-checked": String(selected), "aria-label": label, "data-tooltip": label, onclick: () => void choose(value) }, preview);
  }
  function swatch(name) {
    const canvas = el("canvas", { width: "160", height: "90", class: "meet-effect-swatch", "aria-hidden": "true" });
    paintBuiltIn(canvas.getContext("2d"), name, 160, 90);
    return canvas;
  }
  async function render() {
    if (customUrl) { URL.revokeObjectURL(customUrl); customUrl = null; }
    const custom = await loadFile("background:custom");
    if (custom) customUrl = URL.createObjectURL(custom);
    grid.replaceChildren(
      tile("none", t("effectNone"), el("span", { class: "meet-effect-icon" }, icon("block"))),
      tile("blur-light", t("effectBlurLight"), el("span", { class: "meet-effect-icon" }, icon("blur_on"))),
      tile("blur-strong", t("effectBlurStrong"), el("span", { class: "meet-effect-icon" }, icon("blur_circular"))),
      ...Object.keys(BUILT_IN_BACKGROUNDS).map(name => tile("builtin-" + name, t("background_" + name), swatch(name))),
      custom ? tile("image", t("effectCustom"), el("img", { src: customUrl, alt: "", class: "meet-effect-swatch" })) : null,
      el("button", { type: "button", class: "meet-effect-tile meet-effect-add", "aria-label": t("uploadBackground"), "data-tooltip": t("uploadBackground"), onclick: () => fileInput.click() }, el("span", { class: "meet-effect-icon" }, icon("add_photo_alternate"))),
    );
  }
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast(t("errImageType"), "error"); return; }
    if (file.size > MAX_IMAGE_BYTES) { toast(t("errImageTooLarge"), "error"); return; }
    try { await saveFile("background:custom", file); await choose("image"); toast(t("backgroundAdded"), "success"); }
    catch { toast(t("errSaveBackground"), "error"); }
  });

  const d = dialog({
    title: t("backgroundEffects"), iconName: "background_replace", size: "lg", className: "meet-effects-dialog",
    content: [
      el("div", { class: "meet-effects-layout" },
        el("div", { class: "meet-effects-preview" }, video, note, !m.camTrack ? button(t("turnOnCamera"), () => void setCam(true, { onChange: syncVideo }), { iconName: "videocam" }) : null),
        el("div", { class: "meet-effects-options" },
          el("h3", { class: "meet-section-title", text: t("backgrounds") }), grid, fileInput,
          settingRow(t("mirrorSelfView"), t("mirrorSelfViewHelp"), switchControl(t("mirrorSelfView"), preferences.get().video.mirror, value => { preferences.set("video", "mirror", value); syncVideo(); })),
          settingRow(t("autoLighting"), t("autoLightingHelp"), switchControl(t("autoLighting"), preferences.get().video.lighting, async value => { preferences.set("video", "lighting", value); await m.applyEffects(); syncVideo(); })),
          el("p", { class: "mu-muted", text: t("effectsPrivacy") }))),
    ],
    actions: [
      button(t("removeCustomBackground"), async () => {
        await deleteFile("background:custom");
        if (preferences.get().video.background === "image") await choose("none");
        render();
        toast(t("backgroundRemoved"), "success");
      }, { iconName: "delete" }),
      button(t("done"), () => d.close(), { primary: true }),
    ],
    onClose: () => {
      m.removeEventListener("camTrack", onTrack);
      m.removeEventListener("effectsSlow", onSlow);
      m.removeEventListener("effectsFailed", onFailed);
      video.srcObject = null;
      if (customUrl) URL.revokeObjectURL(customUrl);
    },
  });
  syncVideo();
  void render();
}
