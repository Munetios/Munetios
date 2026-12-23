/*!
 * SuperVidPlayer upload and edit dialog (svp-upload-dialog.js). One Expressive UI modal in 4 steps:
 *   1 Details (file, details, thumbnail, audience, comments)   2 Captions & end screens (and chapters)
 *   3 Checks (processing, content check, details)              4 Visibility (schedule, review, tools)
 * A side panel shows the video preview (it plays in place, from the file itself while it uploads) and processing.
 *   SVPUploadDialog.open()                                         upload a video (active channel)
 *   SVPUploadDialog.open(channelId)                                upload to a channel
 *   SVPUploadDialog.open({ mode: "edit", videoId, step })          edit a saved video; step: 1–4 or a name such as
 *                                                                  "details", "thumbnail", "audience", "downloads",
 *                                                                  "comments", "captions", "chapters", "endscreens",
 *                                                                  "checks", "visibility", "review"
 *   SVPUploadDialog.close()   SVPUploadDialog.createQueue(list, getChannel)
 * The draft exists as soon as the file is chosen, so every step works while the file uploads in the background.
 * Changes save on their own (kept locally first, so a lost connection never loses them); Save confirms and closes.
 */
(() => {
  "use strict";
  if (window.SVPUploadDialog) return;
  let captionOwner = null;
  function createDialog(instanceId) {
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h } = posts;
  const uploads = window.SVPUploads;
  const videos = window.SVPVideos;
  if (!document.querySelector("link[data-svp-upload-css]")) document.head.append(h("link", { rel: "stylesheet", href: "/supervidplayer/svp-upload.css", "data-svp-upload-css": "" }));

  const percent = value => new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.max(0, Math.min(1, value || 0)));
  const number = value => new Intl.NumberFormat(ui.locale).format(Number(value) || 0);
  const clock = seconds => window.SVPPlayerTools.clock(seconds);
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fail = error => { if (error?.name !== "AbortError") ui.toast(window.SVPErrors.text(error), { type: "error" }); };
  const STEPS = [
    { id: "details", label: "svpUpStepDetails", icon: "file-video", shape: "cookie-12" },
    { id: "captions", label: "svpUpStepCaptionsEnd", icon: "captions", shape: "clover" },
    { id: "checks", label: "svpUpStepChecks", icon: "shield-check", shape: "gem" },
    { id: "visibility", label: "svpUpStepVisibility", icon: "globe", shape: "sunny" },
  ];
  const [DETAILS, CAPTIONS, CHECKS, VISIBILITY] = STEPS.keys();
  const ALIASES = {
    file: DETAILS, upload: DETAILS, details: DETAILS, thumbnail: DETAILS, thumbnails: DETAILS, audience: DETAILS, downloads: DETAILS, comments: DETAILS,
    captions: CAPTIONS, chapters: CAPTIONS, endscreens: CAPTIONS, "end-screens": CAPTIONS,
    checks: CHECKS, processing: CHECKS, technical: CHECKS,
    visibility: VISIBILITY, schedule: VISIBILITY, publish: VISIBILITY, review: VISIBILITY, original: VISIBILITY, delete: VISIBILITY,
  };
  // Steps that hold several sections scroll to the one asked for
  const SECTIONS = { comments: ".svp-up-comments", downloads: ".svp-up-downloads", chapters: ".svp-up-chapters", endscreens: ".svp-up-endscreens", "end-screens": ".svp-up-endscreens", technical: ".svp-up-technical" };
  const stepIndex = step => {
    if (Number.isInteger(step) && step >= 1 && step <= STEPS.length) return step - 1;
    if (new RegExp("^[1-" + STEPS.length + "]$").test(String(step ?? ""))) return Number(step) - 1;
    return ALIASES[String(step || "").toLowerCase()] ?? 0;
  };
  const MANAGER_ROLES = ["owner", "manager", "editor", "limitedEditor"];
  let panel = null, session = null, channels = [], editorsLoading = null;
  // Publish choices made while the file was still uploading run as soon as the upload finishes
  const publishWhenUploaded = new Map();

  // ------------------------------------------------------------------ small building blocks
  function finish(scope) { ui.translate(scope); ui.enhance(scope); scope.querySelectorAll("select.mu-select").forEach(select => { controls.enhanceSelect?.(select); controls.refreshSelect?.(select); }); }
  const field = (labelKey, control, help) => h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [control, h("span", { class: "mx-field-label", i18n: labelKey })])]), help ? h("span", { class: "mx-field-help", i18n: help }) : null]);
  const select = (labelKey, value, options, prefix = "") => {
    const node = h("select", { class: "mu-select" }, options.map(option => Array.isArray(option) ? h("option", { value: option[0], text: option[1] }) : h("option", { value: option, i18n: prefix + option })));
    node.value = value ?? "";
    return { node, wrap: h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: labelKey }), node]) };
  };
  const toggle = (labelKey, checked, onChange, help) => {
    const input = h("input", { type: "checkbox", role: "switch" });
    input.checked = Boolean(checked);
    input.addEventListener("change", () => onChange(input.checked));
    return h("label", { class: "mx-list-item" }, [h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: labelKey }), help ? h("span", { class: "mx-list-sub", i18n: help }) : null]), h("span", { class: "mx-switch" }, [input, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [ui.icon("check")])])])]);
  };
  const button = (labelKey, icon, onClick, classes = "mx-btn mx-btn-tonal", attrs = {}) => {
    const node = h("button", { type: "button", class: classes, ...attrs }, [icon ? ui.icon(icon) : null, h("span", { i18n: labelKey })]);
    node.addEventListener("click", event => Promise.resolve(onClick(event, node)).catch(fail));
    return node;
  };
  // DOM append() writes null as the text "null": optional parts are skipped instead
  const add = (parent, ...nodes) => parent.append(...nodes.filter(node => node !== null && node !== undefined && node !== false));
  const card = (titleKey, children, extra = "") => h("section", { class: "svp-up-card mx-card" + extra }, [titleKey ? h("h3", { i18n: titleKey }) : null, ...children]);
  const languages = () => ["en", "es", "fr", "de", "it", "pt", "zh", "ja", "ko", "ar", "hi", "co", "ru", "nl", "pl", "tr", "sv", "id", "vi", "th", "uk", "he", "el", "da", "no"]
    .map(code => [code, window.SVPPlayerTools.languageName(code)]).sort((a, b) => a[1].localeCompare(b[1], ui.locale));
  function dateField(label, kind, value, onPick, signal) {
    const labelId = instanceId + "-picker-" + label;
    const valueId = labelId + "-value";
    const display = h("span", { class: "mu-picker-value", id: valueId });
    const node = h("button", { class: "mu-picker-field", type: "button", "aria-labelledby": labelId + " " + valueId, "aria-haspopup": "dialog", "aria-expanded": "false" }, [ui.icon(kind === "date" ? "calendar" : "calendar-clock"), display]);
    const paint = () => { display.textContent = controls.formatPickerValue(kind, value, ui.locale) || ui.t("detailsLanguageNone"); };
    let picker;
    signal.addEventListener("abort", () => picker?.close(), { once: true });
    document.addEventListener("mx-locale", () => { picker?.close(); paint(); }, { signal });
    node.addEventListener("click", () => {
      if (picker) { picker.close(); return; }
      const labels = Object.fromEntries(["clear", "today", "now", "previous", "next", "hour", "minute", "date", "time", "chooseYear", "chooseMonth"].map(key => [key, ui.t("studioPicker_" + key)]));
      labels.done = ui.t("save");
      const pick = kind === "date" ? controls.pickDate : controls.pickDateTime;
      picker = pick({ anchor: node, value, locale: ui.locale, labels, allowClear: kind === "date", onClose: () => { picker = null; }, onPick: selected => { value = selected; paint(); onPick(selected); } });
    });
    paint();
    return h("div", { class: "mu-field" }, [h("span", { class: "mu-field-label", id: labelId, i18n: label }), node]);
  }
  function chipsInput(labelKey, values, onChange) {
    const wrap = h("div", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: labelKey })]);
    const chips = h("div", { class: "mx-chips" });
    const input = h("input", { type: "text", class: "svp-style-input", placeholder: ui.t("detailsTagsHelp"), enterkeyhint: "done", "aria-label": ui.t(labelKey) });
    let list = [...values];
    const render = () => {
      chips.replaceChildren(...list.map(value => {
        const chip = h("span", { class: "mx-chip mx-chip-input" }, [h("bdi", { text: value }), h("button", { type: "button", class: "mx-chip-remove", label: "remove" }, [ui.icon("x")])]);
        chip.querySelector("button").addEventListener("click", () => { list = list.filter(item => item !== value); render(); onChange(list); });
        return chip;
      }));
      ui.translate(chips); ui.enhance(chips);
    };
    const commit = () => { const parts = input.value.split(",").map(item => item.trim().replace(/^#/, "")).filter(Boolean); if (!parts.length) return; list = [...new Set([...list, ...parts])]; input.value = ""; render(); onChange(list); };
    input.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); commit(); } });
    input.addEventListener("blur", commit);
    render();
    wrap.append(chips, input);
    return wrap;
  }
  function rowsEditor(labelKey, rows, fields, onChange) {
    const wrap = h("div", { class: "svp-rows-editor" }, [h("span", { class: "svp-style-label", i18n: labelKey })]);
    const body = h("div", { class: "svp-rows-editor" });
    let list = rows.map(item => ({ ...item }));
    const render = () => {
      body.replaceChildren(...list.map((item, index) => {
        const inputs = fields.map(([name, key]) => {
          const input = h("input", { type: "text", class: "svp-style-input", value: item[name] || "", placeholder: ui.t(key), "aria-label": ui.t(key) });
          input.addEventListener("change", () => { list[index][name] = input.value; onChange(list.filter(entry => fields.some(([field_]) => String(entry[field_] || "").trim()))); });
          return input;
        });
        const remove = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: "remove" }, [ui.icon("x")]);
        remove.addEventListener("click", () => { list.splice(index, 1); render(); onChange(list); });
        return h("div", { class: "svp-rows-editor-row" + (fields.length === 3 ? " is-three" : "") }, [...inputs, remove]);
      }));
      ui.translate(body); ui.enhance(body);
    };
    const add = h("button", { type: "button", class: "mx-btn mx-btn-text" }, [ui.icon("plus"), h("span", { i18n: "detailsAddRow" })]);
    add.addEventListener("click", () => { list.push({}); render(); body.querySelector(".svp-rows-editor-row:last-child input")?.focus(); });
    render();
    wrap.append(body, add);
    return wrap;
  }
  const statusChips = video => {
    const chips = [];
    const chip = (key, icon, tone = "", vars) => h("span", { class: "svp-chip-status " + tone }, [ui.icon(icon), h("span", { text: ui.t(key, vars) })]);
    if (video.status === "uploading") chips.push(chip("statusUploading", "cloud-upload", "is-warning"));
    if (video.status === "processing") chips.push(chip("statusProcessing", "loader-circle", "is-warning", { percent: percent(video.processing?.progress) }));
    if (video.status === "failed") chips.push(chip("statusFailed", "circle-alert", "is-danger"));
    const safety = video.safety?.state;
    if (safety === "restricted_standard") chips.push(chip("safetyRestricted", "shield-alert", "is-danger"));
    else if (safety === "restricted_strict") chips.push(chip("safetyRestrictedStrict", "shield-alert", "is-warning"));
    else if (safety === "manual_review") chips.push(chip("safetyReview", "shield-question", "is-warning"));
    else if (safety === "failed") chips.push(chip("safetyFailed", "shield-x", "is-danger"));
    else if (["pending", "scanning"].includes(safety)) chips.push(chip("safetyScanning", "shield", ""));
    const captions = video.captionJob?.state;
    if (captions === "processing" || captions === "queued") chips.push(chip("captionsGenerating", "captions", "", { percent: percent(video.captionJob.progress) }));
    else if (captions === "no_speech") chips.push(chip("captionsNoSpeech", "captions-off", ""));
    else if (captions === "failed") chips.push(chip("errCaptionsGenerate", "captions-off", "is-danger"));
    else if ((video.captions || []).length) chips.push(chip("captionsReady", "captions", "is-ok"));
    return chips;
  };
  const visibilityKey = video => video.status === "uploading" || !video.published && video.visibility !== "scheduled" ? "visibility_draft" : "visibility_" + (video.visibility || "draft");
  const mediaUrl = (video, s) => video.previewSrc || (s.publicVideo ? null : "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4");
  const uploadFor = s => s && !s.publicVideo && s.videoId != null ? uploads.find(s.videoId) : null;
  function ensureEditors() {
    const needed = [["SVPCaptionEditor", "svp-caption-editor.js"], ["SVPEndScreenEditor", "svp-endscreen-editor.js"]].filter(([name]) => !window[name]);
    if (!needed.length) return Promise.resolve();
    editorsLoading ||= Promise.all(needed.map(([, file]) => new Promise((resolve, reject) => {
      document.head.append(h("script", { src: "/supervidplayer/" + file, onload: resolve, onerror: reject }));
    }))).catch(error => { editorsLoading = null; throw error; });
    return editorsLoading;
  }

  // ------------------------------------------------------------------ upload progress (speed, time left, parts)
  function eta(item) {
    const remaining = item.speed > 0 ? (item.size - item.received) / item.speed : null;
    if (!remaining || !Number.isFinite(remaining)) return "";
    const unit = remaining >= 3600 ? "hour" : remaining >= 60 ? "minute" : "second";
    return new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay: "long", maximumFractionDigits: 0 }).format(Math.ceil(unit === "hour" ? remaining / 3600 : unit === "minute" ? remaining / 60 : remaining));
  }
  function statsLine(item) {
    const time = eta(item);
    return [
      h("span", { text: item.processingInBrowser ? ui.t("processingVideo") + " · " + percent(item.processingProgress || 0) : percent(item.size ? item.received / item.size : 0) }),
      item.processingInBrowser ? h("span", { text: ui.t("svpBrowserFileReady") + " · " + percent(item.sourceReady ? 1 : 0) }) : null,
      // Browser processing: the work is encoding on this device, so bytes and speed would mislead
      item.processingInBrowser ? h("span", { text: ui.t("svpProcessingOnDevice") }) : h("span", { text: (videos.formatBytes(item.received) || "0") + " / " + videos.formatBytes(item.size) }),
      item.state === "uploading" && item.speed && !item.processingInBrowser ? h("span", { text: ui.t("downloadSpeed", { speed: videos.formatBytes(item.speed) }) }) : null,
      item.state === "uploading" && time ? h("span", { text: ui.t("downloadRemaining", { time }) }) : null,
      item.state === "uploading" && item.activeParts > 1 ? h("span", { text: ui.t("svpUpParts", { n: number(item.activeParts) }) }) : null,
    ].filter(Boolean);
  }
  const stateKey = item => ({ preparing: "uploadPreparing", uploading: item.processingInBrowser ? "svpProcessingOnDevice" : "uploadUploading", paused: "uploadPaused", failed: item.errorKey || "errUpload", finishing: "uploadFinishing", complete: "uploadComplete", "needs-file": "uploadNeedsFile" }[item.state] || "uploadUploading");
  function uploadActions(item, getChannel, { onEdit, compact = false } = {}) {
    const key = item.id || item.localId;
    const act = (labelKey, icon, handler, classes = "mx-btn mx-btn-tonal") => compact
      ? (() => { const node = h("button", { type: "button", class: classes.includes("filled") ? "mx-icon-btn mx-icon-btn-filled" : "mx-icon-btn mx-icon-btn-tonal", label: labelKey }, [ui.icon(icon)]); node.addEventListener("click", () => Promise.resolve(handler()).catch(fail)); return node; })()
      : button(labelKey, icon, handler, classes);
    const actions = [];
    if (item.state === "uploading") actions.push(act("uploadPause", "pause", () => uploads.pause(key)));
    if (item.state === "paused") actions.push(act("uploadResume", "play", () => uploads.resume(key)));
    if (item.state === "failed" && item.file) actions.push(act("retry", "refresh-cw", () => {
      if (item.id) return uploads.resume(key);
      uploads.dismiss(key);
      return addFiles([item.file], getChannel());
    }));
    if (item.state === "needs-file") {
      const picker = h("input", { type: "file", accept: uploads.extensions.map(ext => "." + ext).join(","), hidden: true });
      picker.addEventListener("change", () => { if (picker.files[0]) uploads.resume(key, picker.files[0]).catch(error => ui.toast(ui.t(error.code === "different_file" ? "uploadDifferentFile" : "errUploadResume"), { type: "error" })); });
      actions.push(act("uploadChooseAgain", "file-up", () => picker.click(), "mx-btn mx-btn-filled"), picker);
    }
    if (!["complete", "finishing", "preparing"].includes(item.state)) actions.push(act("cancel", "x", async () => {
      const videoId = item.videoId;
      await uploads.cancel(key);
      if (session && videoId !== undefined && String(session.videoId) === String(videoId)) resetToPicker();
    }, "mx-btn"));
    if (!compact) {
      if (item.state === "complete") actions.push(act("studioEdit", "pencil", () => onEdit?.(item), "mx-btn mx-btn-filled"), act("dismiss", "x", () => uploads.dismiss(key), "mx-btn"));
      else if (item.videoId !== undefined) actions.push(act("studioEditDetails", "pencil", () => onEdit?.(item)));
    }
    return actions;
  }
  function uploadCard(item, getChannel, onEdit) {
    const progress = item.processingInBrowser ? item.sourceReady ? 1 : 0 : item.size ? item.received / item.size : 0;
    return h("article", { class: "svp-upload-item svp-up-queue-item mx-card" }, [
      h("div", { class: "svp-upload-head" }, [h("h3", { dir: "auto", text: item.fileName }), h("span", { class: "svp-chip-status " + (item.state === "failed" ? "is-danger" : item.state === "complete" ? "is-ok" : ""), role: "status", text: ui.t(stateKey(item)) })]),
      h("span", { class: "mx-wave" + (item.state === "preparing" ? " mx-wave-indeterminate" : "") + (item.state === "uploading" ? "" : " is-still"), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(progress * 100)), label: "uploadProgress", style: "--value:" + (progress * 100).toFixed(2) + "%" }),
      h("div", { class: "svp-upload-stats" }, statsLine(item)),
      h("div", { class: "svp-toolbar" }, uploadActions(item, getChannel, { onEdit })),
    ]);
  }
  // A live list of this channel's uploads (used in the dialog; other pages can mount it too)
  function createQueue(uploadList, getChannel, onEdit = item => openFor(item)) {
    const cards = new Map();
    return () => {
      const items = new Set(uploads.list().filter(item => item.channelId === getChannel()?.id));
      for (const [item, entry] of cards) if (!items.has(item)) { entry.node.remove(); cards.delete(item); }
      for (const item of items) {
        const entry = cards.get(item);
        if (!entry || entry.state !== item.state || entry.error !== item.errorKey) {
          const node = uploadCard(item, getChannel, onEdit);
          if (entry) entry.node.replaceWith(node); else uploadList.append(node);
          cards.set(item, { node, state: item.state, error: item.errorKey });
          ui.translate(node); ui.enhance(node);
        } else {
          const progress = item.processingInBrowser ? item.sourceReady ? 1 : 0 : item.size ? item.received / item.size : 0;
          const bar = entry.node.querySelector(".mx-wave");
          bar.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
          bar.style.setProperty("--value", (progress * 100).toFixed(2) + "%");
          entry.node.querySelector(".svp-upload-stats").replaceChildren(...statsLine(item));
        }
      }
      uploadList.hidden = !items.size;
    };
  }
  async function addFiles(files, channel, onDraft) {
    if (!channel) { ui.toast(ui.t("studioNoChannel"), { type: "error" }); return; }
    let first = true;
    for (const file of files) {
      if (!uploads.validFile(file)) { ui.toast(ui.t("uploadUnsupported", { name: file.name }), { type: "error" }); continue; }
      // Up to 10 GB per video, any length (the server checks too)
      if (await window.SVPUploadLimits?.check(file)) { ui.toast(ui.t("uploadTooLarge", { name: file.name }), { type: "error" }); continue; }
      try {
        let result = await uploads.start(file, channel.id);
        if (result.duplicate) {
          const again = await videos.confirm({ title: "uploadDuplicateTitle", body: "uploadDuplicateBodyAutoDelete", action: "uploadAnyway", danger: false, icon: "copy" });
          if (again) result = await uploads.start(file, channel.id, { allowDuplicate: true });
        }
        if (first && result.upload) { first = false; onDraft?.(result.upload); }
      } catch (error) { ui.toast(error.code === "file_too_large" ? ui.t("uploadTooLarge", { name: file.name }) : ui.t(error.messageKey === "errCreateDraft" && error.status !== 401 ? "errCreateDraft" : "errUpload"), { type: "error" }); }
    }
  }

  // ------------------------------------------------------------------ the modal
  function buildPanel() {
    const shape = h("span", { class: "mx-shape mx-shape-cookie-12 mx-shape-morph svp-up-hero-shape", "aria-hidden": "true" }, [ui.icon("cloud-upload")]);
    const title = h("h2", { id: instanceId + "Title", i18n: "uploadVideo" });
    const subtitle = h("p", { class: "svp-up-subtitle", dir: "auto" });
    const status = h("span", { class: "svp-autosave", role: "status" });
    const closeButton = h("button", { type: "button", class: "mx-icon-btn", "data-mu-close": "", label: "close" }, [ui.icon("x")]);
    closeButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    const steps = h("ol", { class: "mx-steps svp-up-steps", label: "svpUpSteps" });
    const progress = h("div", { class: "svp-up-progress mx-card", hidden: true });
    const body = h("div", { class: "svp-up-body", tabindex: "-1" });
    // Side panel: the video preview (plays in place) and processing, next to every step once there's a video
    const preview = h("div", { class: "svp-up-preview" });
    const previewTitle = h("p", { class: "svp-up-preview-title", dir: "auto" });
    const previewFile = h("p", { class: "svp-up-preview-file mu-muted", dir: "auto" });
    const previewLink = h("a", { class: "svp-up-preview-url", target: "_blank", rel: "noopener", dir: "ltr" });
    const copyLink = h("button", { type: "button", class: "mx-icon-btn", label: "menuCopyLink" }, [ui.icon("link")]);
    copyLink.addEventListener("click", () => navigator.clipboard.writeText(previewLink.href)
      .then(() => ui.toast(ui.t("linkCopied"), { icon: "link" }), () => ui.toast(ui.t("couldNotCopy"), { type: "error" })));
    const processing = h("section", { class: "svp-up-card mx-card svp-up-processing", "aria-live": "polite" });
    const aside = h("aside", { class: "svp-up-aside", label: "svpUpPreview", hidden: true }, [
      h("section", { class: "svp-up-card mx-card svp-up-preview-card" }, [
        h("h3", { class: "svp-up-aside-title", i18n: "svpUpPreview" }), preview,
        h("div", { class: "svp-up-preview-meta" }, [previewTitle, previewFile,
          h("div", { class: "svp-up-link" }, [h("span", { class: "svp-style-label", i18n: "svpUpVideoLink" }), h("div", { class: "svp-up-link-row" }, [previewLink, copyLink])])]),
      ]),
      progress, processing,
    ]);
    const layout = h("div", { class: "svp-up-layout" }, [body, aside]);
    const back = button("svpUpBack", "arrow-left", () => go(session.step - 1), "mx-btn svp-up-back");
    back.querySelector("icon")?.classList.add("mx-icon-flip");
    const counter = h("span", { class: "svp-up-counter", "aria-hidden": "true" });
    const next = button("svpUpNext", "arrow-right", () => go(session.step + 1), "mx-btn mx-btn-tonal");
    next.querySelector("icon")?.classList.add("mx-icon-flip");
    const primary = h("button", { type: "button", class: "mx-btn mx-btn-filled svp-up-primary" });
    primary.addEventListener("click", () => primaryAction().catch(fail));
    const modal = h("div", { class: "mu-modal svp-video-dialog", id: instanceId, "data-svp-upload-dialog": "", hidden: true }, [
      h("div", { class: "mu-dialog liquid-glass svp-up-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": instanceId + "Title" }, [
        h("header", { class: "svp-up-head" }, [shape, h("div", { class: "svp-up-titles" }, [title, subtitle]), status, closeButton]),
        steps, layout,
        h("footer", { class: "mu-dialog-actions svp-up-foot" }, [back, counter, h("span", { class: "svp-up-foot-gap" }), next, primary]),
      ]),
    ]);
    new MutationObserver(() => { if (modal.hidden) endSession(); }).observe(modal, { attributeFilter: ["hidden"] });
    document.addEventListener("svp-uploads-change", () => { if (session) onUploadsChange(); });
    document.addEventListener("mx-locale", () => { if (session) { paintSteps(); paintFooter(); paintProgress(true); paintAside(); } });
    return { modal, shape, title, subtitle, status, steps, progress, body, back, counter, next, primary, layout, aside, preview, previewTitle, previewFile, previewLink, processing };
  }

  function setStatus(key, error = false) {
    if (!panel) return;
    panel.status.className = "svp-autosave" + (error ? " is-error" : "");
    if (!key) { panel.status.replaceChildren(); return; }
    panel.status.replaceChildren(ui.icon(error ? "circle-alert" : key === "autosaveSaving" ? "loader-circle" : key === "autosaveOffline" ? "wifi-off" : "check"), h("span", { text: ui.t(key) }));
  }

  // A session is one opening of the dialog (upload or edit). Everything it starts stops when the dialog closes.
  function newSession(opts) {
    session?.life.abort();
    session = {
      mode: opts.mode === "edit" ? "edit" : "upload", channelId: opts.channelId || null, channelPinned: Boolean(opts.channelId), videoId: opts.videoId ?? null, video: null, captionLanguages: [],
      publicVideo: opts.mode === "edit" ? opts.publicVideo || null : null,
      step: stepIndex(opts.step), life: new AbortController(), stepLife: null, pending: {}, saving: null, saveTimer: null,
      visibility: null, frames: null, framesFor: null, refreshStep: null, loading: false, direction: 0,
      section: SECTIONS[String(opts.step || "").toLowerCase()] || null,
    };
    return session;
  }
  function endSession() {
    if (!session) return;
    const ending = session;
    // Caption edits still open in the editor are saved along with everything else
    const captions = captionOwner === ending && !ending.publicVideo && window.SVPCaptionEditor?.isDirty() ? window.SVPCaptionEditor.flush().catch(() => false) : null;
    void Promise.all([ending.publicVideo ? null : flush(ending), captions]).finally(() => ending.life.abort());
    clearTimeout(ending.saveTimer);
    ending.stepLife?.abort();
    if (captionOwner === session) { window.SVPCaptionEditor?.unmount(); captionOwner = null; }
    cleanupMenus();
    stopPreview(ending);
    if (ending.frameUrl) URL.revokeObjectURL(ending.frameUrl);
    session = null;
    paintAside(null);
  }
  const cleanupMenus = () => document.querySelectorAll("body > [id^='" + instanceId + "-track-']").forEach(node => node.remove());
  const denied = operation => new window.SVPErrors.OperationError(operation, { status: 403, code: "forbidden" });
  function sessionRequest(s, operation, path, options = {}) {
    if (s?.publicVideo && ((options.method || "GET") !== "GET" || !/^\/(?:captions|channel)(?:\?|$)/.test(path))) {
      return Promise.reject(denied(operation));
    }
    return window.SVPApi.request(operation, path, { signal: s?.life.signal, ...options });
  }
  const request = (operation, path, options) => sessionRequest(session, operation, path, options);

  // ---------- autosave (local backup first, then the server; conflicts ask before overwriting)
  const backupKey = s => "svp-draft:" + s.video.id;
  function backup(s) { try { if (Object.keys(s.pending).length) localStorage.setItem(backupKey(s), JSON.stringify({ revision: s.video.revision, patch: s.pending })); else localStorage.removeItem(backupKey(s)); } catch { /* best effort */ } }
  function change(patch) {
    const s = session;
    if (!s?.video) return;
    Object.assign(s.video, patch);
    if (s.publicVideo) return;
    Object.assign(s.pending, patch);
    backup(s);
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(() => flush(s), 900);
    setStatus(navigator.onLine === false ? "autosaveOffline" : "autosaveSaving");
  }
  async function flush(s = session, { force = false, operation = "saveDetails" } = {}) {
    if (!s?.video) return true;
    if (s.publicVideo) { if (s === session) setStatus(window.SVPErrors.key(operation), true); return false; }
    clearTimeout(s.saveTimer);
    if (s.saving) { if (!await s.saving) return false; return flush(s, { force, operation }); }
    if (!Object.keys(s.pending).length) return true;
    if (navigator.onLine === false) { if (s === session) setStatus("autosaveOffline"); return false; }
    const patch = s.pending;
    s.pending = {};
    if (s === session) setStatus("autosaveSaving");
    s.saving = (async () => {
      try {
        // Not tied to the dialog's lifetime: a save started while closing still finishes
        const result = await window.SVPApi.request(operation, "/videos", { method: "PATCH", body: { id: s.video.id, baseRevision: s.video.revision, force, ...patch } });
        Object.assign(s.video, result.video, s.pending);
        backup(s);
        if (s === session) setStatus("autosaveSaved");
        return true;
      } catch (error) {
        s.pending = { ...patch, ...s.pending };
        backup(s);
        if (error.code === "edit_conflict" && s === session) { void conflict(s, error.data?.current); return false; }
        if (error.name === "AbortError") return false;
        if (s === session) setStatus(error.status === 401 || error.status === 403 ? window.SVPErrors.key(operation) : "errSaveChanges", true);
        if (operation !== "saveDetails") ui.toast(window.SVPErrors.text(error), { type: "error" });
        return false;
      } finally {
        s.saving = null;
        if (s === session && !s.life.signal.aborted && Object.keys(s.pending).length) s.saveTimer = setTimeout(() => flush(s), 1500);
      }
    })();
    return s.saving;
  }
  async function conflict(s, current) {
    const overwrite = await videos.confirm({ title: "conflictTitle", body: "conflictBody", action: "conflictOverwrite", danger: false, icon: "git-compare" });
    if (s !== session) return;
    if (overwrite) { if (current) s.video.revision = current.revision; await flush(s, { force: true }); }
    else { s.pending = {}; backup(s); await loadVideo(s.video.id); }
  }

  // ---------- loading the video being edited
  async function loadVideo(videoId) {
    const s = session;
    s.loading = true;
    s.videoId = videoId;
    paintSteps(); paintFooter(); paintAside();
    panel.body.replaceChildren(h("div", { class: "svp-up-loading" }, [h("span", { class: "mx-loader", role: "progressbar", label: "loading" }), h("span", { class: "mx-skeleton mx-skeleton-title" }), h("span", { class: "mx-skeleton mx-skeleton-block" })]));
    finish(panel.body);
    let data;
    try {
      if (s.publicVideo) {
        const {
          title, description, channelId, channelName, channelHandle, status, visibility, thumbnail,
          durationSeconds, previewSrc, captions, chapters, endScreens, language, category, defaultCaptions, commentsEnabled,
        } = s.publicVideo;
        data = { video: {
          id: videoId, title, description, channelId, channelName, channelHandle, status, visibility, thumbnail,
          durationSeconds, previewSrc, chapters, endScreens, language, category, defaultCaptions, commentsEnabled, published: true,
          captions: (captions || []).filter(track => track.status !== "draft").map(({ language, kind, origin, renderMode }) => ({ language, kind, origin, renderMode, status: "published" })),
        } };
      } else data = await request("videosLoad", "/videos?" + new URLSearchParams({ id: videoId }));
    }
    catch (error) {
      if (error.name === "AbortError" || s !== session) return;
      s.loading = false;
      const retry = button("retry", "refresh-cw", () => loadVideo(videoId), "mx-btn");
      panel.body.replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon("cloud-off")]), h("p", { text: window.SVPErrors.text(error, "videosLoad") }), retry]));
      finish(panel.body);
      paintFooter();
      return;
    }
    if (s !== session) return;
    s.loading = false;
    s.video = data.video;
    s.captionLanguages = data.captionLanguages || [];
    s.channelId = s.video.channelId;
    s.pending = {};
    try {
      const local = s.publicVideo ? null : JSON.parse(localStorage.getItem(backupKey(s)));
      if (Number.isSafeInteger(local?.revision) && Object.keys(local.patch || {}).length) {
        s.pending = local.patch;
        Object.assign(s.video, s.pending, { revision: local.revision });
      }
    } catch { /* none */ }
    const current = s.video.visibility === "scheduled" ? "scheduled" : s.video.published ? s.video.visibility : "draft";
    const toLocal = iso => { const date = iso ? new Date(iso) : new Date(Date.now() + 3600000); return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    s.visibility = { initial: current, choice: s.mode === "upload" && current === "draft" ? (s.video.visibilityChoice && !["draft", "scheduled"].includes(s.video.visibilityChoice) ? s.video.visibilityChoice : "public") : current, when: toLocal(s.video.publishAt), after: s.video.scheduledVisibility || "public" };
    if (Object.keys(s.pending).length) { setStatus("autosaveRestored"); s.saveTimer = setTimeout(() => flush(s), 500); } else setStatus(s.mode === "edit" && !s.publicVideo ? "autosaveSaved" : "");
    panel.subtitle.textContent = s.video.title || "";
    void ensureEditors().catch(() => {});
    // Uploads that finished earlier don't flash their progress again
    s.completeSince = uploadFor(s)?.state === "complete" ? 1 : 0;
    if (!s.publicVideo) startPolling(s);
    paintProgress(true);
    renderStep();
    paintAside();
  }
  function startPolling(s) {
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || s.saving || s !== session || panel.modal.hidden) return;
      const video = s.video;
      if (!["processing", "uploading"].includes(video.status) && video.processing?.state !== "processing" && !["queued", "processing"].includes(video.captionJob?.state) && !["pending", "scanning"].includes(video.safety?.state) && !["pending", "scanning"].includes(video.copyright?.state)) return;
      refreshing = true;
      try {
        const { video: fresh } = await request("videosLoad", "/videos?" + new URLSearchParams({ id: video.id }));
        if (s.saving || s !== session) return;
        const changed = ["status", "captionJob", "captions", "autoThumbnails", "processing", "safety", "copyright", "guidelineCheck"].filter(key => JSON.stringify(video[key]) !== JSON.stringify(fresh[key]));
        for (const key of ["status", "processing", "captionJob", "safety", "copyright", "guidelineCheck", "qualities", "autoThumbnails", "thumbnail", "captions", "hasAudio", "durationSeconds", "previewSrc", "metadata", "autoChapterList", "width", "height"]) video[key] = fresh[key];
        if (!Object.keys(s.pending).length && fresh.revision >= video.revision) video.revision = fresh.revision;
        if (changed.length) { s.refreshStep?.(changed); paintAside(); }
      } catch { /* next time */ }
      finally { refreshing = false; }
    };
    const timer = setInterval(refresh, 3000);
    s.life.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
    s.pollNow = refresh;
  }

  // ---------- steps, footer and the upload strip
  const hasVideo = () => Boolean(session?.video);
  function paintSteps() {
    const s = session;
    panel.steps.replaceChildren(...STEPS.map((step, index) => {
      const current = index === s.step;
      const locked = !hasVideo() && index > 0;
      const done = hasVideo() && index < s.step;
      const node = h("span", { class: "mx-step-node", "aria-hidden": "true" }, [done ? ui.icon("check") : current ? h("span", {}, [ui.icon(step.icon)]) : h("span", { text: number(index + 1) })]);
      const control = h("button", { type: "button", class: "svp-up-step-btn", "aria-current": current ? "step" : null, "aria-disabled": locked ? "true" : null, "data-step": String(index) }, [node, h("span", { class: "svp-up-step-label", i18n: step.label })]);
      control.addEventListener("click", () => { if (!locked && !current) go(index); else if (locked) ui.toast(ui.t("svpUpChooseFirst"), { icon: "file-video" }); });
      return h("li", { class: "mx-step" + (current ? " is-current" : done ? " is-done" : "") + (locked ? " is-locked" : "") }, [control]);
    }));
    finish(panel.steps);
    const active = panel.steps.querySelector('[aria-current="step"]');
    if (active) {
      const item = active.getBoundingClientRect(), bounds = panel.steps.getBoundingClientRect();
      if (bounds.width) panel.steps.scrollBy({ left: item.left + item.width / 2 - bounds.left - bounds.width / 2, behavior: reducedMotion() ? "auto" : "smooth" });
    }
    panel.shape.className = "mx-shape mx-shape-" + STEPS[s.step].shape + " mx-shape-morph svp-up-hero-shape";
    panel.shape.replaceChildren(ui.icon(s.step === 0 && s.mode === "upload" && !hasVideo() ? "cloud-upload" : STEPS[s.step].icon));
    panel.title.dataset.mxI18n = s.mode === "edit" ? "svpUpEditTitle" : "uploadVideo";
    panel.title.textContent = ui.t(panel.title.dataset.mxI18n);
  }
  function primaryLabel() {
    const s = session;
    if (s.mode === "edit") return ["svpUpSave", "check"];
    if (s.step < STEPS.length - 1) return null;
    const choice = s.visibility?.choice;
    return choice === "draft" ? ["svpUpSaveDraft", "file-pen"] : choice === "scheduled" ? ["svpUpSchedule", "calendar-clock"] : ["visibilityPublish", "globe"];
  }
  function paintFooter() {
    const s = session;
    const ready = hasVideo() && !s.loading;
    panel.back.hidden = s.step === 0;
    panel.next.hidden = s.step === STEPS.length - 1;
    panel.next.disabled = !ready;
    panel.counter.textContent = ui.t("svpUpStepOf", { n: number(s.step + 1), total: number(STEPS.length) });
    const label = primaryLabel();
    panel.primary.hidden = !label;
    panel.primary.disabled = !ready;
    if (label) panel.primary.replaceChildren(ui.icon(label[1]), h("span", { text: ui.t(label[0]) }));
    panel.next.className = label ? "mx-btn mx-btn-tonal" : "mx-btn mx-btn-filled";
  }
  function paintProgress(rebuild = false) {
    const s = session;
    const item = uploadFor(s);
    const strip = panel.progress;
    // A finished upload stays visible for a few seconds, then the strip makes room
    if (item?.state === "complete" && !s.completeSince) { s.completeSince = Date.now(); setTimeout(() => { if (session === s) paintProgress(); }, 4100); }
    if (!item || item.state === "complete" && Date.now() - s.completeSince > 4000) { strip.hidden = true; strip.replaceChildren(); if (s) s.stripState = null; return; }
    const progress = item.processingInBrowser ? item.sourceReady ? 1 : 0 : item.size ? item.received / item.size : 0;
    if (rebuild || s.stripState !== item.state + "|" + item.errorKey) {
      s.stripState = item.state + "|" + item.errorKey;
      strip.replaceChildren(
        h("span", { class: "mx-ring mx-ring-wavy svp-up-ring" + (item.state === "preparing" || item.state === "finishing" ? " mx-ring-indeterminate" : ""), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", label: item.processingInBrowser ? "svpBrowserFileReady" : "uploadProgress" }, [h("span", { class: "svp-up-ring-text" })]),
        h("div", { class: "svp-up-progress-main" }, [
          h("div", { class: "svp-upload-head" }, [h("strong", { class: "svp-up-file", dir: "auto", text: item.fileName }), h("span", { class: "svp-chip-status " + (item.state === "failed" ? "is-danger" : item.state === "complete" ? "is-ok" : item.state === "paused" ? "is-warning" : ""), text: ui.t(stateKey(item)) })]),
          h("span", { class: "mx-wave" + (item.state === "uploading" ? "" : " is-still"), "aria-hidden": "true" }),
          h("div", { class: "svp-upload-stats" }),
          item.processingInBrowser ? h("p", { class: "svp-up-hint", i18n: "svpBrowserBackgroundHelp" }) : item.state === "uploading" || item.state === "preparing" ? h("p", { class: "svp-up-hint", i18n: "svpUpBackground" }) : null,
        ]),
        h("div", { class: "svp-up-progress-actions" }, uploadActions(item, () => channels.find(entry => entry.id === item.channelId), { compact: true })),
      );
      finish(strip);
    }
    strip.hidden = false;
    const ring = strip.querySelector(".svp-up-ring");
    ring.style.setProperty("--value", String(Math.round(progress * 100)));
    ring.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    ring.setAttribute("aria-label", ui.t(item.processingInBrowser ? "svpBrowserFileReady" : "uploadProgress"));
    ring.querySelector(".svp-up-ring-text").textContent = percent(progress);
    strip.querySelector(".mx-wave").style.setProperty("--value", (progress * 100).toFixed(2) + "%");
    strip.querySelector(".svp-upload-stats").replaceChildren(...statsLine(item));
  }
  function onUploadsChange() {
    const s = session;
    paintProgress();
    paintAside();
    s.queueRefresh?.();
    const item = uploadFor(s);
    if (item && item.state !== s.lastUploadState) {
      s.lastUploadState = item.state;
      if (item.state === "complete" && s.video) { s.video.status = item.video?.status || "processing"; void s.pollNow?.(); }
    }
  }
  // Publish choices made during the upload run once the file is in (while this page stays open)
  document.addEventListener("svp-uploads-change", () => {
    for (const [videoId, body] of publishWhenUploaded) {
      const item = uploads.find(videoId);
      if (!item) { publishWhenUploaded.delete(videoId); continue; }
      if (item.state !== "complete") continue;
      publishWhenUploaded.delete(videoId);
      window.SVPApi.request("publish", "/videos", { method: "PATCH", body: { id: videoId, ...body, force: true } })
        .then(() => ui.toast(ui.t("visibilityPublished"), { icon: "check", type: "success" })).catch(fail);
    }
  });

  async function go(index) {
    const s = session;
    if (!s || index < 0 || index >= STEPS.length || index === s.step) return;
    if (!hasVideo() && index > 0) { ui.toast(ui.t("svpUpChooseFirst"), { icon: "file-video" }); return; }
    // Save open caption edits first; stay on the step if they couldn't be saved
    if (captionOwner === s && !s.publicVideo && window.SVPCaptionEditor?.isDirty() && !await window.SVPCaptionEditor.flush()) return;
    if (session !== s || s.step === index) return;
    s.direction = index > s.step ? 1 : -1;
    s.step = index;
    renderStep(true);
  }
  function renderStep(focus = false) {
    const s = session;
    s.stepLife?.abort();
    s.stepLife = new AbortController();
    s.refreshStep = null;
    window.SVPCaptionEditor?.unmount();
    cleanupMenus();
    paintSteps();
    paintFooter();
    const main = h("div", { class: "svp-up-step" + (s.direction > 0 ? " is-forward" : s.direction < 0 ? " is-backward" : "") });
    const heading = h("h3", { class: "svp-up-step-title", tabindex: "-1" }, [h("span", { i18n: STEPS[s.step].label })]);
    add(main, heading);
    panel.body.replaceChildren(main);
    const builders = [stepDetails, stepCaptionsEnd, stepChecks, stepVisibility];
    try { builders[s.step](main, s); } catch (error) { console.error(error); fail(error); }
    finish(main);
    panel.body.scrollTop = 0;
    panel.layout.scrollTop = 0;
    if (focus) heading.focus({ preventScroll: true });
    const section = s.section && main.querySelector(s.section);
    if (section) { s.section = null; requestAnimationFrame(() => section.scrollIntoView({ block: "start", behavior: "auto" })); }
  }
  async function primaryAction() {
    const s = session;
    if (!s?.video) return;
    panel.primary.disabled = true;
    try {
      if (!await flush(s)) return;
      if (captionOwner === s && window.SVPCaptionEditor?.isDirty() && !await window.SVPCaptionEditor.flush()) return;
      if (s.mode === "edit") {
        if (s.visibility && s.visibility.choice !== s.visibility.initial || s.visibility?.dirty) { if (!await applyVisibility(s)) return; }
        ui.toast(ui.t("svpUpSaved"), { icon: "check", type: "success" });
      } else if (!await applyVisibility(s)) return;
      controls.closeModal(panel.modal);
    } finally { if (session === s) panel.primary.disabled = false; }
  }
  async function applyVisibility(s) {
    const { choice, when, after } = s.visibility;
    const video = s.video;
    const premiere = s.visibility.premiere !== undefined && choice !== "draft" && choice !== "private" ? { premiere: s.visibility.premiere } : {};
    let body, operation;
    if (choice === "draft") { body = { visibility: "draft" }; operation = "visibility"; }
    else if (choice === "scheduled") {
      const at = new Date(when);
      if (!(at > new Date())) { ui.toast(ui.t("visibilityFuture"), { type: "error" }); if (s.step !== VISIBILITY) go(VISIBILITY); return false; }
      body = { visibility: "scheduled", publishAt: at.toISOString(), scheduledVisibility: after, ...premiere }; operation = "schedule";
    } else {
      body = { visibility: choice, publish: true, ...premiere }; operation = video.published ? "visibility" : "publish";
      const item = uploads.find(video.id);
      if (!video.published && (video.status === "uploading" || item && item.state !== "complete")) {
        // The server publishes only once the file is in: remember the choice now and publish when the upload finishes
        const saved = await request("visibility", "/videos", { method: "PATCH", body: { id: video.id, baseRevision: video.revision, visibility: choice, ...premiere } });
        Object.assign(video, saved.video);
        publishWhenUploaded.set(String(video.id), body);
        ui.toast(ui.t("svpUpPublishAfter"), { icon: "cloud-upload" });
        return true;
      }
    }
    const result = await request(operation, "/videos", { method: "PATCH", body: { id: video.id, baseRevision: video.revision, ...body } });
    Object.assign(video, result.video);
    s.visibility.initial = choice;
    s.visibility.dirty = false;
    delete s.visibility.premiere;
    ui.toast(ui.t(choice === "scheduled" ? "visibilityScheduled" : choice === "draft" ? "visibilitySavedDraft" : "visibilityPublished"), { icon: "check", type: "success" });
    if (result.video.status !== "ready" && choice !== "draft") ui.toast(ui.t("visibilityAfterProcessing"), { icon: "loader-circle" });
    return true;
  }

  // ------------------------------------------------------------------ step 1: file & details
  function picker(main, s) {
    const input = h("input", { type: "file", accept: uploads.extensions.map(ext => "." + ext).join(",") + ",video/*", multiple: true, hidden: true });
    const channelPicker = select("studioChannel", s.channelId || "", channels.map(item => [item.id, item.name]));
    channelPicker.node.disabled = channels.length < 2;
    const getChannel = () => channels.find(item => item.id === s.channelId);
    channelPicker.node.addEventListener("change", () => { s.channelPinned = true; s.channelId = channelPicker.node.value; s.queueRefresh?.(); });
    const followActiveChannel = () => {
      if (session !== s || s.channelPinned || s.videoId != null) return;
      const id = window.SVPSettings.get().activeChannelId;
      s.channelId = (id ? channels.find(item => item.id === id) : channels[0])?.id || null;
      channelPicker.node.value = s.channelId || "";
      controls.refreshSelect?.(channelPicker.node);
      s.queueRefresh?.();
    };
    document.addEventListener("svp-settings-change", followActiveChannel, { signal: s.stepLife.signal });
    const choose = button("uploadSelect", "upload", () => input.click(), "mx-btn mx-btn-filled mx-btn-lg");
    const zone = h("div", { class: "svp-dropzone svp-up-drop" }, [
      h("span", { class: "svp-up-drop-shapes", "aria-hidden": "true" }, [
        h("span", { class: "mx-shape mx-shape-burst mx-shape-spin svp-up-drop-back" }),
        h("span", { class: "mx-shape mx-shape-cookie-12 mx-shape-morph svp-up-drop-front" }, [ui.icon("cloud-upload")]),
      ]),
      h("p", { class: "svp-up-drop-title", i18n: "uploadDrop" }), h("p", { class: "mu-muted", i18n: "uploadFormats" }), h("p", { class: "mu-muted", i18n: "uploadLimits" }), choose, input,
      h("div", { class: "mx-alert svp-upload-tip", role: "note" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("info")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpUploadTipTitle" }), h("p", { i18n: "svpUploadTipBody" })])]),
    ]);
    const submit = async files => {
      if (!files.length) return;
      try {
        await window.SVPSettings.whenChannelReady();
        if (session !== s || s.life.signal.aborted || panel.modal.hidden) return;
        followActiveChannel();
        if (Array.from(files).some(file => uploads.validFile(file))) s.channelPinned = true;
        await addFiles(files, getChannel(), item => { if (session === s && !s.video) attach(item); });
      } catch (error) { fail(error); }
    };
    zone.addEventListener("dragover", event => { event.preventDefault(); zone.classList.add("is-over"); });
    zone.addEventListener("dragleave", event => { if (!zone.contains(event.relatedTarget)) zone.classList.remove("is-over"); });
    zone.addEventListener("drop", event => { event.preventDefault(); zone.classList.remove("is-over"); void submit(Array.from(event.dataTransfer.files)); });
    input.addEventListener("change", () => { const files = Array.from(input.files); input.value = ""; void submit(files); });
    const queue = h("div", { class: "svp-list svp-up-queue" });
    const refresh = createQueue(queue, getChannel, item => attach(item));
    s.queueRefresh = refresh;
    const status = h("p", { role: "status", class: "mu-muted", text: channels.length ? "" : ui.t("studioNoChannel") });
    add(main, 
      channels.length > 1 ? channelPicker.wrap : null,
      status,
      zone,
      h("h3", { class: "svp-up-sub", i18n: "svpUpUploads", hidden: true }),
      queue,
    );
    const heading = main.querySelector(".svp-up-sub");
    const original = refresh;
    s.queueRefresh = () => { original(); heading.hidden = queue.hidden; };
    s.queueRefresh();
  }
  function attach(item) {
    const s = session;
    if (!s || item.videoId === undefined) return;
    if (s.video && String(s.video.id) === String(item.videoId)) return;
    void (async () => {
      await flush(s);
      if (session !== s) return;
      s.video = null;
      s.frames = null; s.framesFor = null;
      stopPreview(s);
      if (s.frameUrl) { URL.revokeObjectURL(s.frameUrl); s.frameUrl = null; }
      s.step = 0; s.direction = 0;
      await loadVideo(item.videoId);
    })();
  }
  // Back to the file picker: after "Upload another video" (changes are saved first), or after the draft was
  // cancelled or deleted (discard: nothing left to save)
  async function resetToPicker({ discard = true } = {}) {
    const s = session;
    if (!s) return;
    if (discard && s.video) { s.pending = {}; clearTimeout(s.saveTimer); try { localStorage.removeItem("svp-draft:" + s.video.id); } catch { /* none */ } }
    else await flush(s);
    if (session !== s) return;
    if (s.mode === "edit") { controls.closeModal(panel.modal); return; }
    s.video = null; s.videoId = null; s.pending = {}; s.step = 0; s.direction = 0; s.frames = null; s.framesFor = null; s.completeSince = 0;
    stopPreview(s);
    if (s.frameUrl) { URL.revokeObjectURL(s.frameUrl); s.frameUrl = null; }
    panel.subtitle.textContent = "";
    setStatus("");
    paintProgress(true);
    renderStep();
    paintAside();
  }
  function stepFile(main, s) {
    if (!s.video) { picker(main, s); return; }
    const video = s.video;
    const title = h("input", { maxlength: "100", required: true, placeholder: " ", value: video.title || "", dir: "auto" });
    title.addEventListener("input", () => { if (title.value.trim()) { change({ title: title.value }); panel.subtitle.textContent = title.value; panel.previewTitle.textContent = title.value; } });
    const description = h("textarea", { rows: "6", maxlength: "5000", placeholder: " ", dir: "auto" });
    description.value = video.description || "";
    description.addEventListener("input", () => change({ description: description.value }));
    const category = select("detailsCategory", video.category || "standard", ["standard", "film", "autos", "music", "pets", "sports", "travel", "gaming", "people", "comedy", "entertainment", "news", "howto", "education", "science", "nonprofits", "podcasts"], "category_");
    const gamePicker = window.SVPGames.picker(video, patch => change(patch));
    category.node.addEventListener("change", () => { change({ category: category.node.value }); gamePicker.setCategory(category.node.value); });
    const language = select("detailsLanguage", video.language || "", [["", ui.t("detailsLanguageNone")], ...languages()]);
    language.node.addEventListener("change", () => change({ language: language.node.value || null }));
    const metaLanguage = select("detailsMetadataLanguage", video.metadataLanguage || "", [["", ui.t("detailsLanguageNone")], ...languages()]);
    metaLanguage.node.addEventListener("change", () => change({ metadataLanguage: metaLanguage.node.value || null }));
    const license = select("detailsLicense", video.license || "standard", ["standard", "cc-by", "cc0", "public-domain"].map(value => [value, ui.t("license_" + value.replace(/-/g, "_"))]));
    license.node.addEventListener("change", () => change({ license: license.node.value }));
    const recorded = dateField("detailsRecordingDate", "date", video.recordingDate, recordingDate => change({ recordingDate }), s.stepLife.signal);
    const place = h("input", { maxlength: "200", placeholder: " ", value: video.location || "" });
    place.addEventListener("change", () => change({ location: place.value }));
    // Collaborators are channels found by handle
    const collaborators = h("div", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: "detailsCollaborators" })]);
    const collabList = h("div", { class: "mx-chips" });
    let collabs = [...(video.collaborators || [])];
    const renderCollabs = () => {
      collabList.replaceChildren(...collabs.map(item => {
        const chip = h("span", { class: "mx-chip mx-chip-input" }, [h("bdi", { text: item.name + " @" + item.username }), h("button", { type: "button", class: "mx-chip-remove", label: "remove" }, [ui.icon("x")])]);
        chip.querySelector("button").addEventListener("click", () => { collabs = collabs.filter(entry => entry.channelId !== item.channelId); renderCollabs(); change({ collaborators: collabs.map(entry => entry.channelId) }); });
        return chip;
      }));
      ui.translate(collabList); ui.enhance(collabList);
    };
    const collabInput = h("input", { type: "text", class: "svp-style-input", placeholder: "@", "aria-label": ui.t("detailsCollaborators") });
    collabInput.addEventListener("keydown", async event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const handle = collabInput.value.trim().replace(/^@/, "");
      if (!handle) return;
      try {
        const found = (await request("request", "/channel?" + new URLSearchParams({ key: "@" + handle }))).channel;
        if (found && found.id !== video.channelId && !collabs.some(item => item.channelId === found.id)) { collabs.push({ channelId: found.id, name: found.name, username: found.username }); renderCollabs(); change({ collaborators: collabs.map(entry => entry.channelId) }); }
        collabInput.value = "";
      } catch (error) { fail(error); }
    });
    renderCollabs();
    collaborators.append(collabList, collabInput);
    const related = h("input", { type: "text", class: "svp-style-input", placeholder: ui.t("detailsRelatedHelp"), value: (video.relatedVideos || []).join(", "), "aria-label": ui.t("detailsRelated") });
    related.addEventListener("change", () => change({ relatedVideos: related.value.split(/[\s,]+/).map(item => item.replace(/^.*[?&]v=/, "").trim()).filter(Boolean) }));
    const playlistButton = button("menuSavePlaylist", "list-plus", () => videos.saveToPlaylist(video));
    add(main, 
      card(null, [field("detailsTitle", title), field("detailsDescription", description, "detailsDescriptionHelp")]),
      card("detailsMore", [
        h("div", { class: "svp-field-row" }, [h("div", { class: "svp-style-field", "data-game-category-field": "" }, [category.wrap, gamePicker]), language.wrap, metaLanguage.wrap, license.wrap]),
        h("div", { class: "svp-field-row" }, [recorded, field("detailsLocation", place)]),
        chipsInput("detailsTags", video.tags || [], list => change({ tags: list })),
        h("div", { class: "svp-toolbar" }, [playlistButton]),
      ]),
      card("detailsCredits", [
        rowsEditor("detailsCredits", video.credits || [], [["role", "detailsCreditRole"], ["name", "detailsCreditName"]], list => change({ credits: list })),
        rowsEditor("detailsMusicCredits", video.musicCredits || [], [["title", "detailsMusicTitle"], ["artist", "detailsMusicArtist"], ["license", "detailsMusicLicense"]], list => change({ musicCredits: list })),
        collaborators,
        h("div", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: "detailsRelated" }), related]),
      ]),
      card("detailsDisclosures", [h("ul", { class: "mx-list mx-list-plain" }, [
        h("li", {}, [toggle("detailsPaidPromotion", video.paidPromotion, value => change({ paidPromotion: value }), "detailsPaidPromotionHelp")]),
        h("li", {}, [toggle("detailsSynthetic", video.syntheticContent, value => change({ syntheticContent: value }), "detailsSyntheticHelp")]),
      ])]),
    );
  }
  // Step 1: everything about the video itself
  function stepDetails(main, s) {
    if (!s.video) { picker(main, s); return; }
    stepFile(main, s);
    stepThumbnail(main, s);
    stepComments(main, s);
    if (s.mode === "upload") add(main, h("div", { class: "svp-toolbar svp-up-another" }, [button("svpUpAnother", "cloud-upload", () => resetToPicker({ discard: false }), "mx-btn mx-btn-text")]));
  }

  // ------------------------------------------------------------------ step 2: thumbnail & audience
  // Frames are taken in the browser from the file being uploaded (or the processed video), so a thumbnail can be
  // picked before the server's generated ones exist. A picked frame is saved as the custom thumbnail.
  function captureFrames(s, source) {
    if (s.framesFor === source && s.frames) return s.frames;
    s.framesFor = source;
    s.frames = new Promise(resolve => {
      const media = document.createElement("video");
      media.muted = true; media.playsInline = true; media.preload = "auto"; media.crossOrigin = "use-credentials";
      const results = [];
      let settled = false;
      const done = () => { if (settled) return; settled = true; media.removeAttribute("src"); media.load(); resolve(results); };
      const timer = setTimeout(done, 20000);
      s.life.signal.addEventListener("abort", done, { once: true });
      media.addEventListener("error", () => { clearTimeout(timer); done(); }, { once: true });
      media.addEventListener("loadedmetadata", async () => {
        const duration = Number.isFinite(media.duration) ? media.duration : 0;
        if (!duration || !media.videoWidth) { clearTimeout(timer); done(); return; }
        for (const fraction of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          if (settled) return;
          const time = Math.min(duration - 0.05, duration * fraction);
          try {
            await new Promise((ok, bad) => { media.addEventListener("seeked", ok, { once: true }); media.addEventListener("error", bad, { once: true }); media.currentTime = time; });
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 1280 / media.videoWidth);
            canvas.width = Math.round(media.videoWidth * scale); canvas.height = Math.round(media.videoHeight * scale);
            canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
            results.push({ time, src: canvas.toDataURL("image/jpeg", 0.9) });
          } catch { /* skip this frame */ }
        }
        clearTimeout(timer);
        done();
      }, { once: true });
      media.src = source;
    });
    return s.frames;
  }
  function stepThumbnail(main, s) {
    const video = s.video;
    const thumbs = h("div", { class: "svp-thumb-choices", role: "radiogroup", label: "detailsThumbnail" });
    const framesBox = h("div", { class: "svp-up-frames" });
    const select_ = value => { video.thumbnailChoice = value; change({ thumbnailChoice: value }); renderThumbs(); };
    const uploadImage = async dataUrl => {
      if (session !== s || s.life.signal.aborted) return;
      const result = await request("thumbnail", "/videos", { method: "POST", body: { id: video.id, action: "thumbnail", image: dataUrl } });
      if (session !== s || s.life.signal.aborted) return;
      Object.assign(video, { customThumbnail: result.video.customThumbnail, thumbnail: result.video.thumbnail, thumbnailChoice: "custom", revision: result.video.revision });
      renderThumbs();
      ui.toast(ui.t("autosaveSaved"), { icon: "image" });
    };
    const renderThumbs = () => {
      const choices = (video.autoThumbnails || []).map((src, index) => ["auto-" + (index + 1), src]);
      if (video.customThumbnail) choices.push(["custom", video.customThumbnail]);
      thumbs.replaceChildren(...choices.map(([value, src]) => {
        const node = h("button", { type: "button", class: "svp-thumb-choice svp-up-thumb", role: "radio", "aria-checked": String(video.thumbnailChoice === value), "aria-pressed": String(video.thumbnailChoice === value), label: value === "custom" ? "detailsThumbnailCustom" : "detailsThumbnailAuto" }, [h("img", { src, alt: "" }), video.thumbnailChoice === value ? h("span", { class: "svp-up-thumb-check mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("check")]) : null]);
        node.addEventListener("click", () => select_(value));
        return node;
      }));
      const upload = h("label", { class: "svp-thumb-choice svp-up-thumb svp-up-thumb-add" }, [h("span", {}, [ui.icon("image-plus"), h("span", { i18n: "detailsThumbnailUpload" })]), h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true })]);
      upload.querySelector("input").addEventListener("change", async event => {
        const file = event.target.files[0];
        event.target.value = "";
        if (!file) return;
        try { await uploadImage(await window.SVPThumbnail.read(file)); }
        catch (error) { fail(error instanceof window.SVPErrors.OperationError ? error : new window.SVPErrors.OperationError("thumbnail", { cause: error })); }
      });
      thumbs.append(upload);
      ui.translate(thumbs); ui.enhance(thumbs);
    };
    renderThumbs();
    const item = uploadFor(s);
    let source = null;
    if (item?.file) { s.frameUrl ||= URL.createObjectURL(item.file); source = s.frameUrl; }
    else if (video.status === "ready") source = mediaUrl(video, s);
    const renderFrames = async () => {
      if (!source) { framesBox.replaceChildren(h("p", { class: "mu-muted", i18n: "svpUpThumbLater" })); ui.translate(framesBox); return; }
      framesBox.replaceChildren(h("div", { class: "svp-up-frames-loading" }, [h("span", { class: "mx-loader mx-loader-contained", "aria-hidden": "true" }), h("span", { i18n: "svpUpFramesLoading" })]));
      finish(framesBox);
      const frames = await captureFrames(s, source);
      if (s.stepLife.signal.aborted) return;
      if (!frames.length) { framesBox.replaceChildren(h("p", { class: "mu-muted", i18n: "svpUpFramesNone" })); ui.translate(framesBox); return; }
      framesBox.replaceChildren(h("div", { class: "svp-thumb-choices" }, frames.map(frame => {
        const node = h("button", { type: "button", class: "svp-thumb-choice svp-up-thumb", "aria-label": ui.t("svpUpFrameAt", { time: clock(frame.time) }) }, [h("img", { src: frame.src, alt: "" }), h("span", { class: "svp-vcard-duration", text: clock(frame.time) })]);
        node.addEventListener("click", async () => { node.disabled = true; try { await uploadImage(frame.src); } catch (error) { fail(error); } finally { node.disabled = false; } });
        return node;
      })));
      finish(framesBox);
    };
    void renderFrames();
    // Audience
    const kids = h("div", { class: "mx-choice-group", role: "radiogroup", label: "audienceTitle" }, [true, false].map(value => {
      const input = h("input", { type: "radio", name: "svpUpKids" });
      input.checked = Boolean(video.madeForKids) === value;
      input.addEventListener("change", () => { change({ madeForKids: value }); renderAge(); });
      return h("label", { class: "mx-radio" }, [input, h("span", { i18n: value ? "audienceKids" : "audienceNotKids" })]);
    }));
    const age = h("div");
    const renderAge = () => {
      age.replaceChildren(video.madeForKids ? h("p", { class: "mu-muted", i18n: "audienceKidsNote" }) : toggle("audienceAgeRestricted", video.ageRestricted, value => change({ ageRestricted: value }), "audienceAgeRestrictedHelp"));
      ui.translate(age); ui.enhance(age);
    };
    renderAge();
    const rating = select("audienceRating", video.rating || "general", ["general", "teen", "mature"], "rating_");
    rating.node.addEventListener("change", () => change({ rating: rating.node.value }));
    const setting = ([name, key]) => h("li", {}, [toggle(key, name === "defaultCaptions" ? video.defaultCaptions === true : video[name] !== false, value => change({ [name]: value }), key + "Help")]);
    const settings = [["commentsEnabled", "settingComments"], ["showCounts", "settingShowCounts"], ["allowEmbedding", "settingEmbedding"],
      ["autoCaptions", "settingAutoCaptions"], ["defaultCaptions", "settingDefaultCaptions"], ["autoChapters", "settingAutoChapters"], ["endScreensEnabled", "settingEndScreens"], ["notifyFollowers", "settingNotify"], ["allowClips", "settingClips"]];
    add(main, 
      card("detailsThumbnail", [thumbs, h("h4", { class: "svp-up-sub", i18n: "svpUpFrames" }), h("p", { class: "mu-muted", i18n: "svpUpFramesHelp" }), framesBox]),
      card("audienceTitle", [kids, age, rating.wrap]),
      card("studioTab_audience", [h("ul", { class: "mx-list mx-list-plain" }, settings.map(setting))]),
      card("svpUpDownloads", [h("ul", { class: "mx-list mx-list-plain" }, [["allowDownload", "settingMp4"]].map(setting)), h("p", { class: "svp-dialog-note", i18n: "settingMp4Note" })], " svp-up-downloads"),
    );
    s.refreshStep = changed => { if (changed.includes("autoThumbnails")) renderThumbs(); if (changed.includes("status") && !source && s.video.status === "ready") { source = mediaUrl(s.video, s); void renderFrames(); } };
  }

  // ------------------------------------------------------------------ step 3: captions & chapters
  function stepCaptions(main, s) {
    const video = s.video;
    const signal = s.stepLife.signal;
    const trackCard = h("section", { class: "svp-up-card mx-card" });
    const editorHost = h("div", { class: "svp-up-caption-editor", "data-caption-editor": "" });
    const renderTracks = () => {
      const job = video.captionJob;
      const tracks = video.captions || [];
      const jobLine = !job ? null : job.state === "processing" || job.state === "queued" ? h("div", { class: "svp-step" }, [h("div", { class: "svp-step-head" }, [h("span", { i18n: "captionsGeneratingTitle" }), h("span", { text: percent(job.progress) })]), h("span", { class: "mx-wave", style: "--value:" + (job.progress || 0) * 100 + "%", "aria-hidden": "true" })])
        : job.state === "no_speech" ? h("p", { class: "mu-muted", i18n: "captionsNoSpeech" }) : job.state === "failed" ? h("p", { class: "svp-comment-error", i18n: "errCaptionsGenerate" }) : job.pendingReview ? h("p", { class: "mu-muted", i18n: "captionsRegeneratedReview" }) : null;
      const generate = button(tracks.some(track => track.kind === "auto") ? "captionsRegenerate" : "captionsGenerate", "wand-sparkles", async () => {
        const published = tracks.find(track => track.kind === "auto");
        let replace = false;
        if (published?.origin === "edited") replace = await videos.confirm({ title: "captionsReplaceTitle", body: "captionsReplaceBody", action: "captionsReplace", danger: true, icon: "captions" });
        else if (published && !await videos.confirm({ title: "captionsRegenerateTitle", body: "captionsRegenerateBody", action: "captionsRegenerate", danger: false, icon: "captions" })) return;
        generate.disabled = true;
        try { video.captionJob = (await request("captionsGenerate", "/videos", { method: "POST", body: { id: video.id, action: "auto-captions", replace, language: video.language || undefined } })).captionJob; renderTracks(); }
        catch (error) { generate.disabled = false; fail(error); }
      }, "mx-btn mx-btn-tonal", { disabled: video.status !== "ready" || ["queued", "processing"].includes(job?.state) ? true : null });
      const cancelJob = ["queued", "processing"].includes(job?.state) ? button("cancel", "x", async () => { const result = await request("captionsGenerate", "/videos", { method: "POST", body: { id: video.id, action: "cancel-captions" } }); video.captionJob = result.video.captionJob; renderTracks(); }, "mx-btn") : null;
      const language = select("captionsLanguage", ui.locale.split("-")[0], languages());
      const addManual = button("captionsAddManual", "plus", () => openEditor({ language: language.node.value, kind: "manual" }, true), "mx-btn mx-btn-filled");
      const importInput = h("input", { type: "file", accept: ".srt,.vtt,.ass,.ssa,.json", hidden: true });
      const importButton = button("captionsImport", "file-up", () => importInput.click());
      importInput.addEventListener("change", async () => {
        const file = importInput.files[0];
        importInput.value = "";
        if (!file) return;
        try { const parsed = window.SVPCaptions.parse(file.name, await file.text()); openEditor({ language: language.node.value, kind: "manual", cues: parsed.cues }, true); }
        catch { ui.toast(ui.t("errCaptionsImport"), { type: "error" }); }
      });
      const rows = tracks.map(track => {
        const label = window.SVPPlayerTools.languageName(track.language) + " · " + ui.t(track.kind === "auto" ? (track.origin === "edited" ? "captionsTypeEdited" : "captionsTypeAuto") : "captionsTypeManual") + (track.status === "draft" ? " · " + ui.t("captionsDraft") : "");
        const edit = button("edit", "pencil", () => openEditor(track));
        const id = instanceId + "-track-" + track.language + "-" + track.kind;
        const menu = h("div", { class: "mx-menu liquid-glass mx-menu-end", id, role: "menu", hidden: true }, [
          ...["vtt", "srt", "ass", "json"].map(format => h("button", { type: "button", class: "mx-menu-item", "data-value": "export:" + format }, [ui.icon("file-down"), h("span", { text: ui.t("captionsExportAs", { format: format.toUpperCase() }) })])),
          h("button", { type: "button", class: "mx-menu-item", "data-value": "versions" }, [ui.icon("history"), h("span", { i18n: "captionsVersions" })]),
          h("button", { type: "button", class: "mx-menu-item is-danger", "data-value": "delete" }, [ui.icon("trash-2"), h("span", { i18n: "captionsDeleteTrack" })]),
        ]);
        menu.addEventListener("mx-select", async event => {
          const value = event.detail.value;
          try {
            if (value.startsWith("export:")) {
              const format = value.split(":")[1];
              const cues = await readCues(track, "captionsExport");
              const text = window.SVPCaptions.serialize(format, cues, { language: track.language, kind: track.kind, origin: track.origin, renderMode: track.renderMode });
              const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
              const link = h("a", { href: url, download: (video.title || "captions").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80) + "." + track.language + "." + format, hidden: true });
              document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
            } else if (value === "versions") await versions(track);
            else if (value === "delete") {
              if (!await videos.confirm({ title: "captionsDeleteTitle", body: "captionsDeleteBody" })) return;
              const result = await request("captionTrackDelete", "/videos", { method: "POST", body: { id: video.id, action: "remove-captions", language: track.language, kind: track.kind } });
              video.captions = result.video.captions;
              renderTracks();
            }
          } catch (error) { fail(error); }
        });
        const more = h("button", { type: "button", class: "mx-icon-btn", "data-mx-menu": id, "aria-controls": id, label: "more" }, [ui.icon("ellipsis-vertical")]);
        ui.bindMenu(more, menu);
        return h("li", { class: "mx-list-item" }, [h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", text: label })]), edit, h("div", { class: "mx-menu-anchor" }, [more])]);
      });
      trackCard.replaceChildren();
      add(trackCard, h("h3", { i18n: "studioTab_captions" }), jobLine,
        video.status !== "ready" ? h("p", { class: "mu-muted", i18n: "svpUpPreviewLater" }) : null,
        h("div", { class: "svp-toolbar" }, [generate, cancelJob].filter(Boolean)),
        rows.length ? h("ul", { class: "mx-list" }, rows) : h("p", { class: "mu-muted", i18n: "captionsNone" }),
        h("div", { class: "svp-toolbar" }, [language.wrap, addManual, importButton, importInput]));
      finish(trackCard);
    };
    async function readCues(track, operation) {
      if (s.publicVideo) {
        const data = await sessionRequest(s, operation, "/captions?" + new URLSearchParams({ video: video.id }));
        return data.tracks?.find(item => item.language === track.language && item.kind === track.kind)?.cues || [];
      }
      return (await sessionRequest(s, operation, "/videos?" + new URLSearchParams({ id: video.id, captions: track.language, kind: track.kind }))).cues;
    }
    async function versions(track) {
      const list = s.publicVideo ? [] : (await sessionRequest(s, "captionsLoad", "/videos?" + new URLSearchParams({ id: video.id, captionVersions: track.language + ":" + track.kind }))).versions;
      document.getElementById("svpCaptionVersions")?.remove();
      const dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpCaptionVersions", hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpCaptionVersionsTitle" }, [
        h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("history")]), h("h2", { id: "svpCaptionVersionsTitle", i18n: "captionsVersions" })]),
        list.length ? h("ul", { class: "mx-list" }, list.map(version => {
          const restore = button("captionsRestore", null, async () => {
            if (!await videos.confirm({ title: "captionsRestoreTitle", body: "captionsRestoreBody", action: "captionsRestore", danger: false, icon: "history" })) return;
            const result = await request("captionsSave", "/videos", { method: "POST", body: { id: video.id, action: "restore-caption-version", versionId: version.id } });
            video.captions = result.video.captions; controls.closeModal(dialog); renderTracks();
          });
          return h("li", { class: "mx-list-item" }, [h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", text: version.regenerated ? ui.t("captionsRegeneratedVersion") : ui.t("captionsVersionN", { n: version.version }) }), h("span", { class: "mx-list-sub", text: (version.savedAt ? posts.fullDate(new Date(version.savedAt)) : "") + " · " + ui.t("captionsCueCount", { n: version.cueCount }) })]), restore]);
        })) : h("p", { class: "mu-muted", i18n: "captionsNoVersions" }),
        h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "close" })])]),
      ])]);
      document.body.append(dialog);
      finish(dialog);
      controls.openModal(dialog);
    }
    async function openEditor(track, isNew = false) {
      try {
        await ensureEditors();
        let cues = track.cues || [];
        if (!isNew) cues = await readCues(track, "captionsLoad");
        if (signal.aborted) return;
        captionOwner = s;
        window.SVPCaptionEditor.mount(editorHost, {
          video, track: { ...track, cues }, showWaveform: !s.publicVideo, previewSource: mediaUrl(video, s),
          request: (...args) => sessionRequest(s, ...args),
          onSaved: updated => {
            video.captions = updated.captions;
            if (Number.isFinite(updated.revision)) video.revision = updated.revision;
            renderTracks();
          },
        });
        editorHost.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      } catch (error) { fail(error); }
    }
    // Chapters
    let chapters = (video.chapters || []).map(item => ({ ...item }));
    const list = h("div", { class: "svp-rows-editor" });
    const warnings = h("p", { class: "svp-cue-warnings", role: "status" });
    const parse = value => { const seconds = window.SVPCaptions.parseTime(String(value).split(":").length === 2 ? "0:" + value : value); return Number.isFinite(seconds) ? seconds : NaN; };
    function validate() {
      const sorted = [...chapters].sort((a, b) => a.start - b.start);
      const problems = [];
      if (sorted.length && sorted[0].start !== 0) problems.push(ui.t("chaptersFirstZero"));
      if (sorted.some(item => !Number.isFinite(item.start) || item.start < 0 || item.start >= (video.durationSeconds || Infinity))) problems.push(ui.t("chaptersRange"));
      if (sorted.some(item => !String(item.title || "").trim())) problems.push(ui.t("chaptersTitle"));
      if (sorted.some((item, index) => index && item.start - sorted[index - 1].start < 1)) problems.push(ui.t("chaptersSpacing"));
      warnings.textContent = problems.join(" ");
      return !problems.length;
    }
    let chapterTimer;
    signal.addEventListener("abort", () => { if (chapterTimer) { clearTimeout(chapterTimer); if (validate()) change({ chapters: chapters.map(({ start, title, thumbnail }) => ({ start, title, thumbnail })) }); } }, { once: true });
    const saveChapters = () => { clearTimeout(chapterTimer); chapterTimer = setTimeout(() => { chapterTimer = null; if (validate()) change({ chapters: chapters.map(({ start, title, thumbnail }) => ({ start, title, thumbnail })) }); }, 600); };
    function renderChapters() {
      chapters.sort((a, b) => (a.start || 0) - (b.start || 0));
      list.replaceChildren(...chapters.map((chapter, index) => {
        const time = h("input", { type: "text", class: "svp-cue-time", value: clock(chapter.start || 0), "aria-label": ui.t("chaptersTime"), inputmode: "numeric" });
        time.addEventListener("change", () => { chapter.start = parse(time.value); validate(); saveChapters(); });
        const name = h("input", { type: "text", class: "svp-style-input", value: chapter.title || "", maxlength: "100", "aria-label": ui.t("chaptersName"), dir: "auto" });
        name.addEventListener("change", () => { chapter.title = name.value; validate(); saveChapters(); });
        const remove = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: "remove" }, [ui.icon("x")]);
        remove.addEventListener("click", () => { chapters.splice(index, 1); renderChapters(); saveChapters(); });
        return h("div", { class: "svp-rows-editor-row svp-up-chapter" }, [time, name, remove]);
      }));
      validate();
      ui.translate(list); ui.enhance(list);
    }
    const addChapter = button("chaptersAdd", "plus", () => { const last = chapters.at(-1); chapters.push({ start: chapters.length ? Math.min((video.durationSeconds || 60) - 1, (last.start || 0) + 30) : 0, title: "" }); renderChapters(); list.querySelector(".svp-rows-editor-row:last-child .svp-style-input")?.focus(); });
    const fromDescription = button("chaptersImport", "text-search", () => {
      const found = [];
      for (const line of String(video.description || "").split("\n")) {
        const match = /^\s*[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:]?\s*(.+)$/.exec(line);
        if (match) found.push({ start: parse(match[1]), title: match[2].trim().slice(0, 100) });
      }
      if (!found.length) { ui.toast(ui.t("chaptersNoneInDescription"), { type: "warning" }); return; }
      chapters = found; renderChapters(); saveChapters();
    });
    const automatic = button("chaptersUseAutomatic", "sparkles", () => { chapters = (video.autoChapterList || []).map(item => ({ start: item.start, title: item.title })); renderChapters(); saveChapters(); }, "mx-btn mx-btn-tonal", { disabled: (video.autoChapterList || []).length ? null : true });
    const chapterNote = h("p", { class: "mu-muted", i18n: video.autoChapters === false ? "chaptersAutoOff" : (video.autoChapterList || []).length ? "chaptersAutoAvailable" : "chaptersAutoNone" });
    add(main, trackCard, editorHost, card("studioTab_chapters", [chapterNote, h("div", { class: "svp-toolbar" }, [addChapter, fromDescription, automatic]), list, warnings], " svp-up-chapters"));
    renderTracks();
    renderChapters();
    s.refreshStep = changed => { if (changed.some(key => ["status", "captionJob", "captions"].includes(key))) renderTracks(); };
  }

  // ------------------------------------------------------------------ step 2: captions, chapters & end screens
  function stepCaptionsEnd(main, s) {
    stepCaptions(main, s);
    const refresh = s.refreshStep;
    stepEndScreens(main, s);
    s.refreshStep = refresh;
  }
  function stepEndScreens(main, s) {
    const video = s.video;
    const host = h("section", { class: "svp-up-card mx-card svp-up-endscreens" }, [h("div", { class: "svp-up-loading" }, [h("span", { class: "mx-loader mx-loader-contained", "aria-hidden": "true" })])]);
    const note = video.status !== "ready" ? h("p", { class: "mu-muted svp-up-note", i18n: "svpUpPreviewLater" }) : null;
    add(main, note, host);
    ensureEditors().then(() => {
      if (s.stepLife.signal.aborted) return;
      window.SVPEndScreenEditor.mount(host, { video, previewSource: mediaUrl(video, s), request: (...args) => sessionRequest(s, ...args), save: async items => { change({ endScreens: items }); return flush(s); } });
      finish(host);
    }).catch(fail);
  }
  // Comments (part of Details): this video's moderation, then the channel's held comments, mode and blocked words
  function stepComments(main, s) {
    const video = s.video;
    const videoMode = select("commentModeration", video.commentModeration || "allow_all", ["allow_all", "hold_potentially_inappropriate", "strict", "hold_all", "disabled"], "moderation_");
    videoMode.node.addEventListener("change", () => change({ commentModeration: videoMode.node.value }));
    const state = select("commentsState", "held", ["held", "published", "hidden"], "commentsState_");
    const mode = select("commentChannelModeration", "allow_all", ["allow_all", "hold_potentially_inappropriate", "strict", "hold_all", "disabled"], "moderation_");
    const words = h("textarea", { rows: "2", placeholder: " " });
    const list = h("ul", { class: "mx-list" });
    async function load() {
      if (s.publicVideo) {
        list.replaceChildren(h("li", { class: "mu-muted", i18n: "commentsNoneHere" }));
        finish(list);
        return;
      }
      try {
        const data = await request("commentsLoad", "/studio/community?" + new URLSearchParams({ channelId: video.channelId, state: state.node.value, videoId: video.id }));
        if (s.stepLife.signal.aborted) return;
        mode.node.value = data.mode; controls.refreshSelect?.(mode.node);
        words.value = (data.words || []).join(", ");
        list.replaceChildren(...(data.comments.length ? data.comments.map(comment => {
          const act = (key, action) => button(key, null, async () => { await request("commentModeration", "/studio/community", { method: "PATCH", body: { channelId: video.channelId, action, items: [{ id: comment.id, kind: comment.kind }] } }); load(); });
          return h("li", { class: "mx-list-item" }, [h("span", { class: "mx-list-text" }, [h("bdi", { class: "mx-list-title", text: comment.authorName }), h("span", { class: "mx-list-sub", dir: "auto", text: comment.content }), comment.flags?.length ? h("span", { class: "mx-list-sub", text: comment.flags.map(flag => ui.t("flag_" + flag)).join(", ") }) : null]),
            state.node.value !== "published" ? act("commentApprove", "approve") : act("commentHide", "hide"), act("delete", "delete")]);
        }) : [h("li", { class: "mu-muted", i18n: "commentsNoneHere" })]));
        finish(list);
      } catch (error) { if (error.name !== "AbortError") list.replaceChildren(h("li", { class: "svp-comment-error", text: window.SVPErrors.text(error, "commentsLoad") })); }
    }
    state.node.addEventListener("change", load);
    mode.node.addEventListener("change", async () => { try { await request("commentModeration", "/studio/community", { method: "PATCH", body: { channelId: video.channelId, action: "mode", mode: mode.node.value } }); ui.toast(ui.t("autosaveSaved"), { icon: "check" }); } catch (error) { fail(error); } });
    words.addEventListener("change", async () => { try { await request("commentModeration", "/studio/community", { method: "PATCH", body: { channelId: video.channelId, action: "words", words: words.value.split(",").map(item => item.trim()).filter(Boolean) } }); } catch (error) { fail(error); } });
    add(main, card("studioTab_comments", [h("p", { class: "mu-muted", i18n: video.madeForKids ? "commentsKidsNote" : "commentsVideoModeNote" }), videoMode.wrap, mode.wrap, field("commentBlockedWords", words, "commentBlockedWordsHelp"), state.wrap, list], " svp-up-comments"));
    void load();
  }

  // ------------------------------------------------------------------ step 4: visibility, schedule & review
  function stepVisibility(main, s) {
    const video = s.video;
    const vis = s.visibility;
    const options = ["public", "unlisted", "private", "followers_only", "scheduled", "draft"];
    const icons = { public: "globe", unlisted: "link", private: "lock", followers_only: "users", scheduled: "calendar-clock", draft: "file-pen" };
    const schedule = h("div", { class: "svp-field-row svp-up-schedule", hidden: vis.choice !== "scheduled" });
    const group = h("div", { class: "mx-choice-group svp-up-visibility", role: "radiogroup", label: "studioTab_visibility" }, options.map(value => {
      const input = h("input", { type: "radio", name: "svpUpVisibility", value });
      input.checked = value === vis.choice;
      input.addEventListener("change", () => { vis.choice = value; vis.dirty = true; schedule.hidden = value !== "scheduled"; paintFooter(); renderPremiere(); });
      return h("label", { class: "mx-radio svp-up-choice" }, [input, h("span", { class: "svp-up-choice-icon mx-shape mx-shape-squircle", "aria-hidden": "true" }, [ui.icon(icons[value])]), h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: "visibility_" + value }), h("span", { class: "mx-list-sub", i18n: "visibilityHelp_" + value })])]);
    }));
    const scheduleDate = dateField("visibilityScheduleAt", "datetime", vis.when, value => { vis.when = value; vis.dirty = true; }, s.stepLife.signal);
    const after = select("visibilityScheduledAs", vis.after, ["public", "unlisted", "followers_only"], "visibility_");
    after.node.addEventListener("change", () => { vis.after = after.node.value; vis.dirty = true; });
    schedule.append(scheduleDate, after.wrap, h("p", { class: "mu-muted", text: ui.t("visibilityTimezone", { zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }));
    const review = h("div", { class: "svp-up-review" });
    const renderReview = () => {
      const link = new URL(videos.watchUrl(video), location.origin).href;
      const thumb = videos.safeMedia(video.thumbnail);
      review.replaceChildren(
        card("svpUpReview", [
          h("div", { class: "svp-up-summary" }, [
            h("div", { class: "svp-up-summary-thumb" }, [thumb ? h("img", { src: thumb, alt: "" }) : h("span", { class: "mx-shape mx-shape-clover", "aria-hidden": "true" }, [ui.icon("film")])]),
            h("div", { class: "svp-up-summary-text" }, [
              h("p", { class: "svp-up-summary-title", dir: "auto", text: video.title || "" }),
              h("div", { class: "svp-vcard-badges" }, [h("span", { class: "svp-chip-followers" }, [ui.icon(icons[video.visibility] || "file-pen"), h("span", { i18n: visibilityKey(video) })]), ...statusChips(video)]),
              video.visibility === "scheduled" && video.publishAt ? h("p", { class: "mu-muted", text: ui.t("studioScheduledFor", { date: controls.formatPickerValue("datetime", new Date(new Date(video.publishAt) - new Date(video.publishAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16), ui.locale) }) }) : null,
              h("div", { class: "svp-up-link" }, [h("span", { class: "svp-style-label", i18n: "svpUpVideoLink" }), h("a", { href: link, target: "_blank", rel: "noopener", dir: "ltr", text: link })]),
            ]),
          ]),
        ]),
        card("svpUpTools", [h("div", { class: "svp-toolbar" }, [
          button("menuCopyLink", "link", () => navigator.clipboard.writeText(link).then(() => ui.toast(ui.t("linkCopied"), { icon: "link" }), () => ui.toast(ui.t("couldNotCopy"), { type: "error" }))),
          button("studioDownloadOriginal", "file-down", async () => {
            const result = await request("download", "/downloads/mp4", { method: "POST", body: { videoId: video.id, quality: "original" } });
            const anchor = h("a", { href: result.url, download: "", hidden: true }); document.body.append(anchor); anchor.click(); anchor.remove();
          }, "mx-btn mx-btn-tonal", { disabled: video.status !== "ready" ? true : null }),
          button("studioManageDownloads", "download", () => { session.section = SECTIONS.downloads; go(DETAILS); }),
          button("menuDeleteVideo", "trash-2", async () => {
            if (!await videos.confirm({ title: "deleteVideoTitle", body: "deleteVideoBody" })) return;
            if (s.publicVideo) throw denied("deleteVideo");
            const upload = uploadFor(s);
            if (upload && !["complete", "finishing"].includes(upload.state)) await uploads.cancel(upload.id || upload.localId);
            else await request("deleteVideo", "/videos?" + new URLSearchParams({ id: video.id }), { method: "DELETE" });
            try { localStorage.removeItem("svp-draft:" + video.id); } catch { /* none */ }
            session.pending = {};
            document.dispatchEvent(new CustomEvent("svp-video-deleted", { detail: { videoId: video.id } }));
            ui.toast(ui.t("videoDeleted"), { icon: "trash-2" });
            if (session.mode === "upload") resetToPicker(); else controls.closeModal(panel.modal);
          }, "mx-btn svp-up-danger"),
        ])]),
      );
      finish(review);
    };
    // Premiere: the video starts with a countdown and live chat, at the scheduled time or 1 minute after publishing.
    // It can change until the video is published (or while it's scheduled), like on the server.
    const premiere = h("div", { class: "svp-up-premiere" });
    function renderPremiere() {
      const locked = video.published && video.visibility !== "scheduled" && vis.choice !== "scheduled";
      const available = ["public", "unlisted", "followers_only", "scheduled"].includes(vis.choice);
      premiere.replaceChildren();
      if (locked) {
        if (video.premiere) premiere.append(h("p", { class: "mu-muted svp-up-premiere-note" }, [ui.icon("clapperboard"), h("span", { i18n: "svpUpPremiereLocked" })]));
      } else if (available) {
        premiere.append(h("ul", { class: "mx-list mx-list-plain" }, [h("li", {}, [
          // Saved with the visibility (Save / Publish), so Scheduled + Premiere on a published video goes in one request
          toggle("svpUpPremiere", (vis.premiere ?? video.premiere) === true, value => { vis.premiere = value; vis.dirty = true; paintFooter(); }, vis.choice === "scheduled" ? "svpUpPremiereHelpScheduled" : "svpUpPremiereHelpNow"),
        ])]));
      }
      finish(premiere);
    }
    renderPremiere();
    add(main, card("studioTab_visibility", [group, schedule, premiere]), review);
    renderReview();
    s.refreshStep = () => renderReview();
  }

  // ------------------------------------------------------------------ step 3: checks
  const progressRow = (key, value, detail) => h("div", { class: "svp-step" }, [
    h("div", { class: "svp-step-head" }, [h("span", { i18n: key }), h("span", { text: detail ?? percent(value) })]),
    h("span", { class: "mx-flat-progress", role: "progressbar", label: key, "aria-valuenow": String(Math.round((value || 0) * 100)), "aria-valuemin": "0", "aria-valuemax": "100", style: "--value:" + (value || 0) * 100 + "%" }),
  ]);
  const retryProcessing = (s, video) => button("retry", "refresh-cw", async () => {
    try {
      await request("process", "/videos", { method: "POST", body: { id: video.id, action: "retry-processing" } });
      ui.toast(ui.t("statusProcessingQueued"), { icon: "loader-circle" });
      void s.pollNow?.();
    } catch (error) { fail(error); }
  }, "mx-btn mx-btn-filled");
  function technicalRows(video) {
    const t = video.metadata?.technical;
    if (!t) return [];
    return [["techFile", t.fileName], ["techDuration", clock(video.durationSeconds)], ["techResolution", t.width && t.height ? t.width + " × " + t.height : null], ["techAspect", t.aspectRatio],
      ["techFrameRate", t.frameRate ? new Intl.NumberFormat(ui.locale, { maximumFractionDigits: 3 }).format(t.frameRate) + " fps" : null], ["techVideoCodec", t.videoCodec], ["techHdr", t.hdr ? ui.t("yes") : ui.t("no")],
      ["techAudio", (t.audio || []).map(item => [item.codec, item.channels ? item.channels + " ch" : null, item.sampleRate ? item.sampleRate / 1000 + " kHz" : null, item.language].filter(Boolean).join(" · ")).join(" | ") || ui.t("techNoAudio")],
      ["techSize", videos.formatBytes(t.sizeBytes)], ["techContainer", t.container]].filter(row => row[1]);
  }
  // Each check: [state ("ok" | "running" | "issue" | "info"), title key, detail text, step to fix it]
  function videoChecks(video) {
    const item = uploadFor(session);
    const checks = [];
    if (item && item.state !== "complete") checks.push(item.processingInBrowser && item.sourceReady
      ? ["ok", "svpBrowserFileReady", percent(1)]
      : [item.state === "failed" || item.state === "needs-file" ? "issue" : "running", "svpCheckUpload", ui.t(stateKey(item)) + " · " + percent(item.size ? item.received / item.size : 0)]);
    else checks.push(["ok", "svpCheckUpload", ui.t("svpCheckUploaded")]);
    const processed = video.processing?.state ? video.processing.state === "done" : video.status === "ready";
    checks.push(video.status === "failed" ? ["issue", "processingVideo", ui.t("errProcess")] : processed ? ["ok", "processingVideo", ui.t("svpCheckOk")] : ["running", "processingVideo", percent(video.processing?.progress)]);
    const safety = video.safety?.state || "pending";
    checks.push([["pending", "scanning"].includes(safety) ? "running" : safety === "completed" ? "ok" : "issue", "processingSafety", ui.t("safetyState_" + safety)]);
    const job = video.captionJob?.state;
    checks.push(video.autoCaptions === false && !job ? ["info", "processingCaptions", ui.t("captionState_off")]
      : job === "failed" ? ["issue", "processingCaptions", ui.t("captionState_failed"), CAPTIONS]
      : ["queued", "processing"].includes(job) || !job ? ["running", "processingCaptions", ui.t(job ? "captionState_" + job : "captionState_waiting")]
      : ["ok", "processingCaptions", ui.t("captionState_" + job)]);
    return checks;
  }
  function detailChecks(video) {
    const chapters = video.chapters || [];
    const sorted = [...chapters].sort((a, b) => a.start - b.start);
    const chaptersOk = sorted[0]?.start === 0 && sorted.every((item, index) => String(item.title || "").trim() && (!index || item.start - sorted[index - 1].start >= 1));
    const thumbnail = video.customThumbnail || (video.autoThumbnails || []).length;
    return [
      String(video.title || "").trim() ? ["ok", "svpCheckTitle", video.title, DETAILS] : ["issue", "svpCheckTitle", ui.t("svpCheckTitleMissing"), DETAILS],
      thumbnail ? ["ok", "svpCheckThumbnail", ui.t("svpCheckOk"), DETAILS] : ["running", "svpCheckThumbnail", ui.t("svpCheckThumbnailMissing"), DETAILS],
      ["ok", "svpCheckAudience", ui.t(video.madeForKids ? "audienceKids" : "audienceNotKids"), DETAILS],
      !chapters.length ? ["info", "svpCheckChapters", ui.t("svpCheckChaptersNone"), CAPTIONS] : chaptersOk ? ["ok", "svpCheckChapters", ui.t("svpCheckOk"), CAPTIONS] : ["issue", "svpCheckChapters", ui.t("svpCheckChaptersIssue"), CAPTIONS],
    ];
  }
  const checkIcons = { ok: "circle-check", running: "loader-circle", issue: "circle-alert", info: "info" };
  function checkList(checks, s) {
    return h("ul", { class: "mx-list svp-up-check-list" }, checks.map(([state, key, detail, fix]) => {
      const fixButton = state === "issue" && fix !== undefined && fix !== s.step ? button("svpCheckFix", null, () => go(fix), "mx-btn mx-btn-tonal") : null;
      return h("li", { class: "mx-list-item svp-up-check is-" + state }, [
        h("span", { class: "svp-up-check-icon", "aria-hidden": "true" }, [ui.icon(checkIcons[state])]),
        h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: key }), h("span", { class: "mx-list-sub", dir: "auto", text: detail || "" })]),
        fixButton,
      ]);
    }));
  }
  function stepChecks(main, s) {
    const box = h("div", { class: "svp-up-checks" });
    const signal = s.stepLife.signal;
    let results = null, error = null, loading = false, retrying = false, timer;
    const statusKeys = { pending: "stCheckWaiting", scanning: "stCheckRunning", failed: "stCheckFailed", claims: "stCheckClaims", matches: "stCheckMatches", no_matches: "stCheckNoMatches", no_signals: "stCheckNoSignals", limited: "stCheckLimited", blocked: "stCheckBlocked", restricted: "stCheckRestricted" };
    const contentRow = (name, key) => {
      const result = results?.[name], state = error ? "failed" : result?.state || "pending";
      const tone = ["no_matches", "no_signals"].includes(state) ? "ok" : ["failed", "claims", "matches", "limited", "blocked", "restricted"].includes(state) ? "issue" : "running";
      return [tone, key, error ? ui.t("stChecksLoadError") : ui.t(statusKeys[state] || "stCheckWaiting", { n: number(state === "claims" ? result?.claims : result?.matches) })];
    };
    const matches = () => (results?.copyright?.list || []).map(item => h("li", { class: "mx-list-item", "data-upload-copyright-match": item.id }, [
      ui.icon(item.kind === "audio" ? "audio-lines" : "clapperboard"),
      h("div", { class: "mx-list-text" }, [
        h("a", { class: "mx-list-title", href: "/supervidplayer/watch?" + new URLSearchParams({ v: item.other.id, ...(item.segments?.[0] ? { t: Math.floor(item.segments[0].otherStart) } : {}) }), target: "_blank", rel: "noopener", text: item.other.title || "" }),
        h("span", { class: "mx-list-sub", text: ui.t("stMatchBy", { channel: item.other.channelName || "" }) }),
        h("span", { class: "mx-list-sub", text: ui.t("stMatchSeconds", { time: clock(item.seconds) }) }),
        h("span", { class: "mx-list-sub", text: ui.t("stMatchParts", { parts: (item.segments || []).map(part => clock(part.start) + "–" + clock(part.end)).join(", ") }) }),
      ]),
    ]));
    const retry = button("stSvCheckAgain", "refresh-cw", async () => {
      if (retrying || loading || s.publicVideo || s.video.status !== "ready") return;
      retrying = true; render();
      try {
        if (!await flush(s) || signal.aborted) return;
        await sessionRequest(s, "saveChanges", "/studio/checks", { method: "POST", body: { videoId: s.video.id }, signal });
        if (signal.aborted) return;
        results = null; error = null;
        await load();
      } catch (caught) { if (!signal.aborted) { error = caught; results = null; } }
      finally { retrying = false; if (!signal.aborted) render(); }
    });
    const render = () => {
      if (signal.aborted || s !== session) return;
      const video = s.video;
      const media = videoChecks(video), details = detailChecks(video);
      const copyright = contentRow("copyright", "stCopyrightChecks"), guidelines = contentRow("guidelines", "stGuidelines");
      const artistAudio = results?.copyright?.audio;
      const artistTracks = artistAudio?.tracks || [];
      const audioFailed = error || artistAudio?.state === "failed";
      const audioCheck = [audioFailed ? "issue" : artistAudio?.state === "none" ? "ok" : artistAudio?.state === "recognized" ? "info" : "running", "svpCheckAudioArtists", audioFailed ? ui.t(error ? "stChecksLoadError" : "stCheckFailed") : artistAudio?.state === "none" ? ui.t("svpCheckAudioNone") : artistAudio?.state === "recognized" ? ui.t("stCheckMatches", { n: number(artistTracks.length) }) : ui.t(artistAudio?.state === "scanning" ? "stCheckRunning" : "stCheckWaiting")];
      const all = [...media, ...details, copyright, guidelines, audioCheck];
      const issues = all.filter(check => check[0] === "issue").length;
      const running = all.some(check => check[0] === "running");
      const summary = issues ? ["svpChecksIssues", "circle-alert", "is-issue"] : running ? ["svpChecksRunning", "loader-circle", "is-running"] : ["svpChecksAllGood", "circle-check", "is-ok"];
      const tech = technicalRows(video);
      const matchItems = matches();
      box.replaceChildren();
      add(box,
        h("section", { class: "svp-up-card mx-card svp-up-check-summary " + summary[2], role: "status" }, [
          h("span", { class: "mx-shape mx-shape-cookie svp-up-check-shape", "aria-hidden": "true" }, [ui.icon(summary[1])]),
          h("div", { class: "svp-up-check-summary-text" }, [h("h3", { text: ui.t(summary[0], { n: number(issues) }) }), h("p", { class: "mu-muted", i18n: "svpChecksHelp" })]),
          video.status === "failed" ? retryProcessing(s, video) : null,
        ]),
        card("svpChecksVideo", [checkList(media, s)]),
        card(null, [checkList([copyright], s), h("p", { class: "mu-muted", i18n: "stCopyrightScope" }), ...(matchItems.length ? [h("ul", { class: "mx-list" }, matchItems)] : [])], " svp-up-copyright"),
        card(null, [checkList([audioCheck], s), h("p", { class: "mu-muted", i18n: "svpCheckAudioScope" }), h("ul", { class: "mx-list" }, artistTracks.map(track => h("li", { class: "mx-list-item", "data-upload-artist-track": track.referenceId }, [ui.icon("audio-lines"), h("div", { class: "mx-list-text" }, [h("bdi", { class: "mx-list-title", text: track.title }), h("bdi", { class: "mx-list-sub", text: new Intl.ListFormat(ui.locale).format(track.artists || []) }), h("span", { class: "mx-list-sub", text: ui.t("stMatchParts", { parts: (track.segments || []).map(part => clock(part.start) + "–" + clock(part.end)).join(", ") }) })])])) )], " svp-up-audio"),
        card(null, [checkList([guidelines], s), h("p", { class: "mu-muted", i18n: "stGuidelinesScope" }),
          ...(results?.guidelines?.issues || []).map(issue => h("p", { class: "mu-muted", text: ui.t("stPolicy_" + issue.policy) + ": " + (issue.where || []).map(place => ui.t("stWhere_" + place)).join(", ") })),
          results?.guidelines?.framesUnchecked ? h("p", { class: "mu-muted", i18n: "stGuidelineWordsOnly" }) : null,
        ].filter(Boolean), " svp-up-guidelines"),
        h("div", { class: "mu-wrap-actions" }, [retry, h("a", { class: "mx-btn mx-btn-text", href: "https://studio.supervidplayer.net/supervidplayer/studio/copyright", target: "_blank", rel: "noopener" }, [ui.icon("copyright"), h("span", { i18n: "stCopyright" })])]),
        card("svpChecksDetails", [checkList(details, s)]),
        tech.length ? card("studioTechnical", [h("dl", { class: "svp-up-tech" }, tech.flatMap(([key, value]) => [h("dt", { class: "mu-muted", i18n: key }), h("dd", { text: value })]))], " svp-up-technical") : null,
      );
      retry.disabled = retrying || loading || s.publicVideo || video.status !== "ready";
      finish(box);
    };
    async function load() {
      if (signal.aborted || loading || !s.video?.id) return;
      loading = true; clearTimeout(timer);
      render();
      try {
        const data = await sessionRequest(s, "videosLoad", "/studio/checks?" + new URLSearchParams({ videoId: s.video.id }), { signal });
        if (!signal.aborted && s === session) { results = data; error = null; }
      } catch (caught) { if (!signal.aborted) { error = caught; results = null; } }
      finally {
        loading = false;
        if (!signal.aborted) { render(); if (!s.publicVideo) timer = setTimeout(load, 5000); }
      }
    }
    add(main, box);
    render();
    void load();
    // The side panel repaints on every processing or upload change, and it refreshes these checks too
    s.refreshChecks = render;
    s.stepLife.signal.addEventListener("abort", () => { clearTimeout(timer); if (s.refreshChecks === render) s.refreshChecks = null; }, { once: true });
  }

  // ------------------------------------------------------------------ side panel: preview and processing
  // The preview plays in place (SVP player, no native controls): from the file itself while it uploads,
  // then the processed video. It's created once per video, so moving between steps never restarts it.
  function stopPreview(s) {
    s?.player?.destroy();
    if (s) { s.player = null; s.previewSource = null; }
    panel?.preview.replaceChildren();
  }
  function paintPreview(s) {
    const video = s.video;
    const item = uploadFor(s);
    let source = null;
    if (item?.file) { s.frameUrl ||= URL.createObjectURL(item.file); source = s.frameUrl; }
    else if (video.status === "ready") source = mediaUrl(video, s);
    if (source && source === s.previewSource) return;
    if (!source && s.previewSource === "" && s.previewThumb === (video.thumbnail || "")) return;
    stopPreview(s);
    s.previewSource = source || "";
    s.previewThumb = video.thumbnail || "";
    if (!source) {
      const thumb = videos.safeMedia(video.thumbnail);
      panel.preview.append(h("div", { class: "svp-up-preview-empty" }, [
        thumb ? h("img", { src: thumb, alt: "" }) : h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon("film")]),
        h("p", { class: "mu-muted", i18n: "svpUpPreviewLater" }),
      ]));
      finish(panel.preview);
      return;
    }
    const host = h("div", { class: "svp-up-player" });
    panel.preview.append(host);
    s.player = new window.SVPPlayer(host, { editorPreview: true });
    void s.player.load({ video, source: { kind: "progressive", url: source }, tracks: [] });
  }
  function paintProcessing(s) {
    const video = s.video;
    const steps = video.processing?.steps || {};
    const done = video.processing?.state ? video.processing.state === "done" : video.status === "ready";
    const safety = video.safety || {};
    const captionState = video.captionJob?.state;
    const copyright = video.copyright || {};
    const guideline = video.guidelineCheck || {};
    const guidelineFailed = safety.state === "failed" || guideline.framesUnchecked && guideline.state === "clear";
    const guidelineDone = !["pending", "scanning", "failed"].includes(safety.state) && Boolean(safety.state) && !guidelineFailed;
    const stateText = (state, complete) => ui.t(state === "failed" ? "stCheckFailed" : complete ? ({ limited: "stCheckLimited", blocked: "stCheckBlocked", restricted: "stCheckRestricted" }[state] || "stCheckDone") : state === "scanning" ? "stCheckRunning" : "stCheckWaiting");
    panel.processing.replaceChildren();
    add(panel.processing,
      h("h3", { class: "svp-up-aside-title", i18n: "studioProcessing" }),
      video.status === "failed" ? h("p", { class: "svp-comment-error", text: ui.t("errProcess") }) : null,
      video.status === "failed" ? retryProcessing(s, video) : null,
      h("div", { class: "svp-steps" }, [
        progressRow("processingVideo", done ? 1 : uploadFor(s)?.processingProgress ?? video.processing?.progress),
        progressRow("processingThumbnails", done ? 1 : steps.thumbnails?.progress),
        progressRow("processingResolutions", done ? 1 : steps.resolutions?.progress, done ? (video.qualities || []).map(entry => entry.label).join(", ") || undefined : steps.resolutions?.current ? ui.t("processingCurrent", { quality: steps.resolutions.current }) : undefined),
        progressRow("processingSafety", ["pending", "scanning"].includes(safety.state) ? safety.progress || 0 : safety.state ? 1 : 0, ui.t("safetyState_" + (safety.state || "pending"))),
        progressRow("stCopyrightChecks", copyright.state === "completed" ? 1 : copyright.progress || 0, stateText(copyright.state, copyright.state === "completed")),
        progressRow("stGuidelines", guidelineDone ? 1 : guidelineFailed ? 0 : safety.progress || 0, stateText(guidelineFailed ? "failed" : guidelineDone ? guideline.state : safety.state, guidelineDone) + (safety.state === "scanning" ? " · " + ui.t("stWhere_frames") : "")),
        progressRow("processingCaptions", captionState === "processing" ? video.captionJob.progress : ["done", "no_speech"].includes(captionState) ? 1 : 0, captionState ? ui.t("captionState_" + captionState) : video.autoCaptions === false ? ui.t("captionState_off") : ui.t("captionState_waiting")),
      ].filter(Boolean)),
    );
    finish(panel.processing);
  }
  function paintAside(s = session) {
    if (!panel) return;
    const shown = Boolean(s?.videoId != null);
    panel.aside.hidden = !shown;
    panel.layout.classList.toggle("has-aside", shown);
    if (!shown || !s.video) { if (!shown) stopPreview(s); panel.processing.replaceChildren(); return; }
    const video = s.video;
    const item = uploadFor(s);
    panel.previewTitle.textContent = video.title || "";
    panel.previewFile.textContent = item?.fileName || video.metadata?.technical?.fileName || "";
    const link = new URL(videos.watchUrl(video), location.origin).href;
    panel.previewLink.href = link;
    panel.previewLink.textContent = link;
    paintPreview(s);
    paintProcessing(s);
    s.refreshChecks?.();
  }

  // ------------------------------------------------------------------ opening and closing
  async function loadChannels(s) {
    await window.SVPSettings.ready;
    if (session !== s || s.life.signal.aborted) return [];
    const data = await window.SVPApi.request("videosLoad", "/channels", { signal: s.life.signal });
    return (data.channels || []).filter(item => item.isOwner || MANAGER_ROLES.includes(item.role));
  }
  function openFor(item) {
    if (item?.videoId === undefined) return;
    void window.SVPUploadDialog.open({ mode: "upload", channelId: item.channelId, videoId: item.videoId });
  }
  async function open(options) {
    const opts = options && typeof options === "object" ? options : { channelId: options };
    if (!panel) {
      panel = buildPanel();
      finish(panel.modal);
    }
    if (!panel.modal.hidden && session) {
      // Already open: move to the asked video or step
      if (opts.videoId != null && String(opts.videoId) === String(session.videoId) && Boolean(opts.publicVideo) === Boolean(session.publicVideo)) {
        if (opts.step !== undefined) {
          session.section = SECTIONS[String(opts.step).toLowerCase()] || null;
          if (stepIndex(opts.step) === session.step) renderStep(); else go(stepIndex(opts.step));
        }
        return;
      }
      if (opts.videoId == null && opts.mode !== "edit" && session.mode === "upload") {
        const requested = opts.channelId || window.SVPSettings.get().activeChannelId;
        if (session.videoId == null) {
          if (opts.channelId) { session.channelPinned = true; session.channelId = opts.channelId; renderStep(); }
          return;
        }
        if (!requested || requested === session.channelId) return;
      }
      const previous = session;
      if (!previous.publicVideo) await flush(previous);
      if (session !== previous || panel.modal.hidden) return;
      endSession();
    }
    const s = newSession(opts);
    panel.subtitle.textContent = "";
    setStatus("");
    paintSteps(); paintFooter(); paintProgress(true);
    panel.body.replaceChildren(h("div", { class: "svp-up-loading" }, [h("span", { class: "mx-loader", role: "progressbar", label: "loading" })]));
    finish(panel.body);
    if (panel.modal.hidden) controls.openModal(panel.modal);
    if (s.publicVideo) { await loadVideo(s.videoId); return; }
    await loadUploadChannels(s);
  }
  async function loadUploadChannels(s) {
    if (session !== s || s.life.signal.aborted || panel.modal.hidden || s.channelsLoading) return;
    s.channelsLoading = true;
    panel.body.replaceChildren(h("div", { class: "svp-up-loading" }, [h("span", { class: "mx-loader", role: "progressbar", label: "loading" })]));
    finish(panel.body);
    try {
      const loaded = await loadChannels(s);
      if (session !== s || s.life.signal.aborted || panel.modal.hidden) return;
      channels = loaded;
    }
    catch (error) {
      if (session !== s || s.life.signal.aborted || panel.modal.hidden) return;
      if (error.status === 401 && s.mode === "upload" && s.videoId == null) {
        channels = [];
        renderStep();
        return;
      }
      const retry = button("retry", "refresh-cw", () => { void loadUploadChannels(s); }, "mx-btn");
      retry.dataset.svpUploadRetry = "";
      panel.body.replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon("cloud-off")]), h("p", { text: window.SVPErrors.text(error, "videosLoad") }), retry]));
      finish(panel.body);
      return;
    } finally {
      s.channelsLoading = false;
    }
    if (session !== s || s.life.signal.aborted || panel.modal.hidden) return;
    try {
      const active = s.channelPinned ? s.channelId : await window.SVPSettings.whenChannelReady();
      if (session !== s || s.life.signal.aborted || panel.modal.hidden) return;
      s.channelId = (active ? channels.find(item => item.id === active) : channels[0])?.id || null;
    } catch (error) { fail(error); return; }
    if (s.videoId != null) await loadVideo(s.videoId);
    else renderStep();
  }
  function close() {
    if (!panel || panel.modal.hidden) return;
    endSession();
    controls.closeModal(panel.modal);
  }
  return { open, close, createQueue, get visible() { return Boolean(panel && !panel.modal.hidden); } };
  }
  const instances = [createDialog('svpUploadDialog')];
  const open = options => {
    if (window.SVPEntry?.allowOverlay?.('modal') === false) return Promise.resolve();
    let instance = instances.find(item => !item.visible);
    if (!instance) { instance = createDialog('svpUploadDialog-' + crypto.randomUUID()); instances.push(instance); }
    return instance.open(options);
  };
  const close = () => [...instances].reverse().find(item => item.visible)?.close();
  document.addEventListener('click', event => {
    const opener = event.target.closest('[data-svp-upload-open]');
    if (opener) { event.preventDefault(); void open(opener.dataset.svpUploadOpen || undefined); }
  });
  window.SVPUploadDialog = Object.freeze({ open, close, createQueue: (...args) => instances[0].createQueue(...args) });
})();
