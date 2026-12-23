/*!
 * SuperVidPlayer caption appearance (svp-caption-style.js): opened from the player's Settings menu.
 * From Settings: live preview over bright and dark scenes. From the player: the controls are in its Settings menu and the
 * preview is the video's own captions (kept inside the picture, draggable to set the position). Presets, saved custom presets. Saved to the account (synced across
 * devices) or, signed out, to this browser. Reset always returns to the default (font weight 380).
 * Automatic and edited automatic captions stay left-aligned wherever their container is placed.
 */
(function () {
  "use strict";
  if (window.SVPCaptionStyle) return;
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const settings = window.SVPSettings;
  const schema = window.SVPSettingsValues;
  const { h } = window.SVPPosts;
  const base = schema.fields.captions;
  const presets = {
    default: {},
    classic: { font: "munetios", appearance: "solid", background: "#000000", backgroundOpacity: 75, radius: 0, shadow: false, weight: 400 },
    contrast: { color: "#FFFF00", appearance: "solid", background: "#000000", backgroundOpacity: 100, weight: 500, size: 110, shadow: false },
    transparent: { appearance: "transparent", shadow: true, shadowIntensity: 90, outline: true, outlineWidth: 2 },
    liquid: { appearance: "liquid", glassOpacity: 30, glassTint: "#1A1030", glassSaturation: 180, glassBrightness: 100, glassBlur: 2, radius: 18 },
    frosted: { appearance: "frosted", glassOpacity: 40, glassTint: "#2A2440", glassSaturation: 160, glassBrightness: 110, glassBlur: 2, radius: 18 },
    large: { size: 150 },
    minimal: { appearance: "none", shadow: true, shadowIntensity: 80, outline: false },
  };
  let dialog = null, style = null, saveTimer = null, preview = null, player = null;

  const current = () => {
    const value = { ...base, ...(settings.get().captions || {}) };
    if (value.preset === "classic" && value.font === "sans") value.font = "munetios";
    return value;
  };
  function persist(patch, { immediate = false } = {}) {
    style = { ...style, ...patch };
    paint();
    clearTimeout(saveTimer);
    if (immediate) return saveStyle();
    saveTimer = setTimeout(saveStyle, 350);
  }
  function saveStyle() {
    clearTimeout(saveTimer);
    saveTimer = null;
    return settings.save({ captions: style }).catch(() => ui.toast(ui.t("errCaptionPrefs"), { type: "error" }));
  }
  function paint() {
    if (!dialog) return;
    if (preview) window.SVPCaptions.applyStyle(preview, style);
    player?.previewCaptions(ui.t("captionLooksLike"), style);
    dialog?.querySelectorAll("[data-show-when]").forEach(node => {
      const [field, values] = node.dataset.showWhen.split("=");
      node.hidden = !values.split("|").includes(String(style[field]));
    });
  }
  const field = (labelKey, control) => h("label", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: labelKey }), control]);
  function slider(name, labelKey, { min, max, step = 1, unit = "" } = {}) {
    const [low, high] = schema.captionRanges[name] || [min, max];
    const output = h("output", { text: style[name] + unit });
    const input = h("input", { type: "range", min: String(min ?? low), max: String(max ?? high), step: String(step), value: String(style[name]) });
    const paintTrack = () => input.style.setProperty("--p", ((Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100) + "%");
    paintTrack();
    input.addEventListener("input", () => { output.textContent = input.value + unit; paintTrack(); persist({ [name]: Number(input.value) }); });
    input.dataset.field = name;
    return h("div", { class: "mx-slider svp-style-field" }, [h("div", { class: "mx-slider-head" }, [h("span", { i18n: labelKey }), output]), input]);
  }
  function toggle(name, labelKey) {
    const input = h("input", { type: "checkbox", role: "switch", checked: style[name] });
    input.addEventListener("change", () => persist({ [name]: input.checked }));
    return h("label", { class: "mx-list-item svp-style-switch" }, [h("span", { class: "mx-list-text", i18n: labelKey }), h("span", { class: "mx-switch" }, [input, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [ui.icon("check")])])])]);
  }
  function choice(name, labelKey, values, prefix) {
    const select = h("select", { class: "mu-select" }, values.map(value => h("option", { value, i18n: prefix + value })));
    select.value = style[name];
    select.addEventListener("change", () => { persist({ [name]: select.value }); if (name === "font") rebuild(); });
    return field(labelKey, select);
  }
  function color(name, labelKey) {
    const swatch = h("span", { class: "mu-picker-swatch", style: "background-color:" + style[name], "aria-hidden": "true" });
    const value = h("span", { text: style[name] });
    const button = h("button", { type: "button", class: "mu-picker-field" }, [swatch, value]);
    button.addEventListener("click", () => controls.pickColor({
      anchor: button, value: style[name], locale: ui.locale, labels: { color: ui.t(labelKey), done: ui.t("done"), close: ui.t("close") },
      onPick: picked => {
        if (!dialog?.contains(button)) return;
        swatch.style.backgroundColor = picked; value.textContent = picked; persist({ [name]: picked.toUpperCase() });
      },
    }));
    return field(labelKey, button);
  }
  function segmented(name, labelKey, values, prefix) {
    const group = h("div", { class: "mx-segmented svp-style-segmented", role: "radiogroup" }, values.map(value => {
      const node = h("button", { type: "button", role: "radio", "aria-checked": String(style[name] === value), "aria-pressed": String(style[name] === value) }, [h("span", { i18n: prefix + value })]);
      node.addEventListener("click", () => { persist({ [name]: value }); rebuild(); });
      return node;
    }));
    return h("div", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: labelKey }), group]);
  }
  function section(titleKey, children, showWhen) {
    if (player) return h("details", { name: "svp-caption-style-section", "data-style-section": titleKey, "data-show-when": showWhen }, [
      h("summary", { i18n: titleKey }), h("div", { class: "mu-accordion-body svp-style-section" }, children),
    ]);
    return h("section", { class: "svp-style-section", "data-show-when": showWhen || null }, [h("h3", { i18n: titleKey }), ...children]);
  }

  function presetBar() {
    const saved = settings.get().captionPresets || [];
    const chips = Object.keys(presets).map(id => {
      const chip = h("button", { type: "button", class: "mx-chip", "aria-pressed": String(style.preset === id) }, [h("span", { i18n: "preset_" + id })]);
      chip.addEventListener("click", () => { style = { ...base, ...presets[id], preset: id }; persist({}, { immediate: true }); rebuild(); });
      return chip;
    });
    for (const preset of saved) {
      const chip = h("div", { class: "mx-chip mx-chip-input" }, [
        h("button", { type: "button", class: "mx-btn mx-btn-text", "aria-pressed": String(style.preset === "custom" && style.presetId === preset.id) }, [h("bdi", { text: preset.name })]),
        h("button", { type: "button", class: "mx-chip-remove", label: "captionRenamePreset" }, [ui.icon("pencil")]),
        h("button", { type: "button", class: "mx-chip-remove", label: "captionDeletePreset" }, [ui.icon("x")]),
      ]);
      const [apply, rename, remove] = chip.querySelectorAll("button");
      apply.addEventListener("click", () => { style = { ...base, ...preset.style, preset: "custom" }; persist({}, { immediate: true }); rebuild(); });
      rename.addEventListener("click", () => namePreset(preset));
      remove.addEventListener("click", async () => {
        if (!await window.SVPVideos.confirm({ title: "captionDeletePreset", body: null, action: "delete" })) return;
        await settings.save({ captionPresets: saved.filter(item => item.id !== preset.id) }).catch(() => ui.toast(ui.t("errCaptionPrefs"), { type: "error" }));
        if (dialog?.contains(chip)) rebuild();
      });
      chips.push(chip);
    }
    const save = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("plus"), h("span", { i18n: "captionSavePreset" })]);
    save.addEventListener("click", () => namePreset(null));
    const reset = h("button", { type: "button", class: "mx-btn" }, [ui.icon("rotate-ccw"), h("span", { i18n: "captionReset" })]);
    reset.addEventListener("click", () => { style = { ...base }; persist({}, { immediate: true }); rebuild(); });
    return section("captionPresets", [h("div", { class: "mx-chips svp-style-presets" }, chips), h("div", { class: "svp-style-row" }, [save, reset])]);
  }
  function namePreset(preset) {
    const form = dialog.querySelector("[data-preset-form]");
    form.hidden = false;
    form.elements.name.value = preset?.name || "";
    form.dataset.id = preset?.id || "";
    form.elements.name.focus();
  }

  function rebuild() {
    const body = dialog.querySelector("[data-style-body]");
    const scroller = player ? dialog : body;
    const scroll = scroller.scrollTop;
    const expanded = body.querySelector("details[open]")?.dataset.styleSection;
    const variable = window.SVPCaptions.variableFonts.has(style.font);
    body.replaceChildren(
      presetBar(),
      section("captionText", [
        choice("font", "captionFont", schema.captionChoices.font, "font_"),
        h("div", { "data-show-when": "font=custom" }, [field("captionCustomFont", (() => { const input = h("input", { type: "text", maxlength: "80", value: style.customFont || "", class: "svp-style-input" }); input.addEventListener("change", () => persist({ customFont: input.value.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 80) })); return input; })())]),
        slider("size", "captionSize", { unit: "%" }),
        slider("weight", "captionWeight", variable ? { min: 100, max: 1000, step: 10 } : { min: 100, max: 900, step: 100 }),
        slider("letterSpacing", "captionLetterSpacing"),
        slider("lineHeight", "captionLineSpacing", { unit: "%" }),
        color("color", "captionColor"), slider("opacity", "captionOpacity", { unit: "%" }),
        toggle("outline", "captionOutline"),
        h("div", { "data-show-when": "outline=true" }, [slider("outlineWidth", "captionOutlineWidth", { unit: "px" }), color("outlineColor", "captionOutlineColor")]),
        toggle("shadow", "captionShadow"),
        h("div", { "data-show-when": "shadow=true" }, [slider("shadowIntensity", "captionShadowIntensity", { unit: "%" })]),
      ]),
      section("captionBackground", [
        segmented("appearance", "captionAppearance", schema.captionChoices.appearance, "appearance_"),
        h("div", { "data-show-when": "appearance=solid|transparent" }, [color("background", "captionBgColor")]),
        h("div", { "data-show-when": "appearance=solid" }, [slider("backgroundOpacity", "captionBgOpacity", { unit: "%" })]),
        h("div", { "data-show-when": "appearance=solid|transparent|liquid|frosted" }, [slider("padding", "captionPadding", { unit: "px" }), slider("radius", "captionRadius", { unit: "px" }),
          color("borderColor", "captionBorderColor"), slider("borderOpacity", "captionBorderOpacity", { unit: "%" }), slider("borderWidth", "captionBorderWidth", { unit: "px" }),
          segmented("backgroundWidth", "captionBgWidth", schema.captionChoices.backgroundWidth, "bgWidth_")]),
      ]),
      section("captionGlass", [
        slider("glassOpacity", "captionGlassOpacity", { unit: "%" }), color("glassTint", "captionGlassTint"),
        slider("glassSaturation", "captionGlassSaturation", { unit: "%" }), slider("glassBrightness", "captionGlassBrightness", { unit: "%" }),
        slider("glassBlur", "captionGlassBlur", { step: 0.5, unit: "px" }),
      ], "appearance=liquid|frosted"),
      section("captionPosition", [
        segmented("placement", "captionPlacement", schema.captionChoices.placement, "placement_"),
        slider("offsetX", "captionOffsetX", { unit: "%" }), slider("offsetY", "captionOffsetY", { unit: "%" }),
        slider("safeMargin", "captionSafeMargin", { unit: "%" }), slider("maxWidth", "captionMaxWidth", { unit: "%" }),
        toggle("override", "captionOverride"),
        h("p", { class: "mu-muted", i18n: "captionAutoLeftNote" }),
      ]),
    );
    if (expanded) body.querySelector(`[data-style-section="${expanded}"]`).open = true;
    body.querySelectorAll("select.mu-select").forEach(select => controls.enhanceSelect?.(select));
    ui.translate(dialog); ui.enhance(dialog);
    paint();
    scroller.scrollTop = scroll;
  }

  function buildPresetForm() {
    const presetForm = h("form", { class: "svp-style-preset-form", "data-preset-form": "", hidden: true }, [
      h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [h("input", { name: "name", maxlength: "60", required: true, placeholder: " " }), h("span", { class: "mx-field-label", i18n: "captionPresetName" })])])]),
      h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "save" })]),
    ]);
    presetForm.addEventListener("submit", async event => {
      event.preventDefault();
      const name = presetForm.elements.name.value.trim();
      if (!name) return;
      const saved = [...(settings.get().captionPresets || [])];
      const id = presetForm.dataset.id || crypto.randomUUID();
      const { preset: _preset, presetId: _id, ...value } = style;
      const index = saved.findIndex(item => item.id === id);
      const entry = { id, name, style: index >= 0 && presetForm.dataset.id ? saved[index].style : value };
      if (index >= 0) saved[index] = entry; else saved.push(entry);
      try {
        await settings.save({ captionPresets: saved });
        if (dialog?.contains(presetForm)) { presetForm.hidden = true; rebuild(); }
      }
      catch { ui.toast(ui.t("errCaptionPrefs"), { type: "error" }); }
    });
    return presetForm;
  }
  function open() {
    if (dialog && !dialog.hidden) return;
    if (saveTimer !== null) void saveStyle();
    style = current();
    document.getElementById("svpCaptionStyle")?.remove();
    preview = h("div", { class: "svp-cap-layer svp-style-preview-layer", "data-mode": "progressive" }, [
      h("div", { class: "svp-cap-box", style: "text-align:left" }, [h("div", { class: "svp-cap-line" }, [h("span", { i18n: "captionLooksLike" })])]),
    ]);
    dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpCaptionStyle", hidden: true }, [
      h("div", { class: "mu-dialog liquid-glass svp-style-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpCaptionStyleTitle" }, [
        h("div", { class: "svp-style-header" }, [h("h2", { id: "svpCaptionStyleTitle", i18n: "playerCaptionStyle" }), h("button", { type: "button", class: "mx-icon-btn", "data-mu-close": "", label: "close" }, [ui.icon("x")])]),
        h("div", { class: "svp-style-preview", "aria-hidden": "true" }, [h("span", { class: "svp-style-scene is-bright" }), h("span", { class: "svp-style-scene is-dark" }), preview]),
        buildPresetForm(),
        h("div", { class: "svp-style-body", "data-style-body": "" }),
      ]),
    ]);
    rebuild();
    controls.openModal(dialog);
  }
  function mountPlayer(activePlayer) {
    if (player === activePlayer) return dialog;
    if (player) player.closeMenu();
    if (dialog && !dialog.hidden) return null;
    if (saveTimer !== null) void saveStyle();
    player = activePlayer;
    style = current();
    preview = null;
    dialog = h("div", { class: "svp-caption-menu-content" }, [
      h("div", { class: "mu-accordion", "data-style-body": "" }),
      buildPresetForm(),
      h("p", { class: "mu-muted svp-style-drag-hint", i18n: "svpCapDragHint" }),
    ]);
    rebuild();
    player.captionPreviewMoved = (offsetX, offsetY) => { persist({ offsetX, offsetY }); rebuild(); };
    return dialog;
  }
  function unmountPlayer(activePlayer) {
    if (player !== activePlayer) return;
    if (saveTimer !== null) void saveStyle();
    player.captionPreviewMoved = null;
    player.previewCaptions(null);
    player = null;
    dialog = null;
  }
  window.SVPCaptionStyle = Object.freeze({ open, mountPlayer, unmountPlayer, presets });
})();
