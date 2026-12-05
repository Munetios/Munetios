// Munetios Meet settings. Changes apply right away and are saved on this device and, when signed in,
// to the Munetios Account. Interface sound volume never changes participant or microphone volume.
import { app } from "./app.js";
import { t, languages } from "./i18n.js";
import { el, icon, button, dialog, toast, select, settingRow, switchControl, slider, segmented, confirmDialog, promptDialog, emptyState } from "./ui.js";
import { preferences, DEFAULTS } from "./prefs.js";
import { sounds, SOUND_ORDER, SOUND_CATEGORIES } from "./sounds.js";
import { ORIGINAL_FUNCTION } from "./sound-definitions.mjs";
import { api } from "./api.js";
import { permissionState, playSpeakerTest } from "./media.js";
import { getMedia, setMic, setCam } from "./devices.js";

const SECTIONS = [
  ["general", "tune"], ["audio", "mic"], ["video", "videocam"], ["sounds", "music_note"], ["appearance", "palette"],
  ["notifications", "notifications"], ["privacy", "shield_lock"], ["accessibility", "accessibility_new"], ["advanced", "build"],
];

export function showSettings(initial = "general") {
  const content = el("div", { class: "meet-settings-content mu-scroll", tabindex: "-1" });
  const nav = el("nav", { class: "meet-settings-nav", "aria-label": t("settingsSections") });
  let current = initial;
  let cleanup = [];
  function show(section) {
    cleanup.forEach(fn => fn());
    cleanup = [];
    current = section;
    nav.querySelectorAll("button").forEach(b => { b.classList.toggle("is-current", b.dataset.section === section); b.setAttribute("aria-current", b.dataset.section === section ? "page" : "false"); });
    const builder = BUILDERS[section];
    content.replaceChildren(el("h3", { class: "meet-settings-heading", text: t("settings_" + section) }), ...builder(fn => cleanup.push(fn)));
    content.scrollTop = 0;
  }
  nav.append(...SECTIONS.map(([section, iconName]) => el("button", { type: "button", class: "mu-nav-item meet-settings-nav-item", "data-section": section, onclick: () => show(section) }, icon(iconName), el("span", { text: t("settings_" + section) }))));
  const d = dialog({ title: t("settings"), iconName: "settings", size: "lg", className: "meet-settings-dialog", content: [el("div", { class: "meet-settings" }, nav, content)], onClose: () => cleanup.forEach(fn => fn()) });
  show(SECTIONS.some(([s]) => s === initial) ? initial : "general");
  void d;
}

const p = () => preferences.get();
const set = (section, key) => value => preferences.set(section, key, value);
const toggle = (section, key, title, subtitle) => settingRow(title, subtitle, switchControl(title, p()[section][key], set(section, key)));
const choice = (section, key, title, options, subtitle) => settingRow(title, subtitle, select(title, options, p()[section][key], value => preferences.set(section, key, typeof DEFAULTS[section][key] === "number" ? Number(value) : value)));
const resetButton = section => button(t("resetSection"), async () => {
  if (await confirmDialog({ title: t("resetSectionTitle"), message: t("resetSectionText"), confirm: t("reset"), iconName: "restart_alt" })) { preferences.resetSection(section); toast(t("settingsReset"), "success"); showSettingsAgain(section); }
}, { iconName: "restart_alt", ghost: true });
function showSettingsAgain(section) {
  document.querySelector(`.meet-settings-nav-item[data-section="${section}"]`)?.click();
}

async function deviceOptions(kind) {
  const media = getMedia();
  const devices = await media.refreshDevices();
  const list = devices[kind] || [];
  const labelKey = kind === "audioinput" ? "micNumber" : kind === "videoinput" ? "cameraNumber" : "speakerNumber";
  return [{ value: "", label: t("systemDefault") }, ...list.map((d, i) => ({ value: d.id, label: d.label || t(labelKey, { number: i + 1 }) }))];
}

const BUILDERS = {
  general() {
    return [
      settingRow(t("language"), t("languageHelp"), select(t("language"), [{ value: "system", label: t("systemLanguage") }, ...languages().map(l => ({ value: l.code, label: l.name }))], p().general.language, value => { preferences.set("general", "language", value); try { localStorage.setItem("munetiosLanguage", value === "system" ? "" : value); } catch { /* storage blocked */ } })),
      choice("general", "timeFormat", t("timeFormat"), [{ value: "auto", label: t("timeAuto") }, { value: "12", label: t("time12") }, { value: "24", label: t("time24") }]),
      choice("general", "dateFormat", t("dateFormat"), [{ value: "medium", label: t("dateMedium") }, { value: "numeric", label: t("dateNumeric") }, { value: "iso", label: t("dateIso") }]),
      el("h4", { class: "meet-settings-sub", text: t("joiningMeetings") }),
      toggle("general", "muteOnJoin", t("muteOnJoin"), t("muteOnJoinHelp")),
      toggle("general", "cameraOffOnJoin", t("cameraOffOnJoin"), t("cameraOffOnJoinHelp")),
      toggle("general", "confirmLeave", t("confirmLeave"), t("confirmLeaveHelp")),
      el("h4", { class: "meet-settings-sub", text: t("newMeetingDefaults") }),
      choice("general", "admission", t("admissionSetting"), [{ value: "open", label: t("admission_open") }, { value: "invited", label: t("admission_invited") }, { value: "everyone", label: t("admission_everyone") }]),
      toggle("general", "guests", t("allowGuests"), t("allowGuestsHelp")),
      choice("general", "linkFormat", t("linkFormat"), [{ value: "link", label: t("linkFormat_link") }, { value: "code", label: t("linkFormat_code") }, { value: "details", label: t("linkFormat_details") }], t("linkFormatHelp")),
      resetButton("general"),
    ];
  },
  audio(onCleanup) {
    const media = getMedia();
    const micSelect = el("div", { class: "meet-select-slot" });
    const speakerSelect = el("div", { class: "meet-select-slot" });
    void deviceOptions("audioinput").then(options => micSelect.replaceChildren(select(t("microphone"), options, p().audio.micId, async id => {
      preferences.set("audio", "micId", id);
      if (media.micTrack) { const on = media.micEnabled; try { await media.startMic(id); media.setMicEnabled(on); toast(t("micSwitched"), "success"); } catch { toast(t("errMicFailed"), "error"); } }
    })));
    void deviceOptions("audiooutput").then(options => speakerSelect.replaceChildren(options.length > 1 || typeof HTMLMediaElement.prototype.setSinkId === "function"
      ? select(t("speaker"), options, p().audio.speakerId, id => { preferences.set("audio", "speakerId", id); void sounds.setOutputDevice(id); })
      : el("span", { class: "mu-muted", text: t("speakerSystemDefault") })));
    const meterFill = el("span", { class: "meet-meter-fill" });
    const meter = el("div", { class: "meet-meter", role: "meter", "aria-label": t("micLevel"), "aria-valuemin": "0", "aria-valuemax": "100" }, meterFill);
    let frame = 0;
    const tick = () => { const level = media.micTrack ? media.level() : 0; meterFill.style.transform = `scaleX(${Math.max(0.02, level)})`; meter.setAttribute("aria-valuenow", String(Math.round(level * 100))); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    onCleanup(() => cancelAnimationFrame(frame));
    const processing = key => value => { preferences.set("audio", key, value); void media.applyAudioProcessing(); };
    return [
      settingRow(t("microphone"), null, micSelect),
      settingRow(t("speaker"), t("speakerHelp"), speakerSelect),
      slider(t("inputVolume"), { min: 0, max: 200, step: 5 }, p().audio.inputVolume, value => { preferences.set("audio", "inputVolume", value); media.setInputVolume(value); }, v => `${v}%`),
      slider(t("outputVolume"), { min: 0, max: 100, step: 5 }, p().audio.outputVolume, value => preferences.set("audio", "outputVolume", value), v => `${v}%`),
      el("p", { class: "mu-muted", text: t("outputVolumeHelp") }),
      settingRow(t("micTest"), t("micTestHelp"), el("div", { class: "meet-settings-inline" }, meter, button(media.micTrack ? t("micOn") : t("turnOnMic"), async event => { if (!media.micTrack) { const on = await setMic(true); event.currentTarget.querySelector("span:last-child").textContent = on ? t("micOn") : t("turnOnMic"); } }, { iconName: "mic" }))),
      settingRow(t("speakerTest"), t("speakerTestHelp"), button(t("playTestSound"), () => void playSpeakerTest(p().audio.speakerId, p().audio.outputVolume / 100).catch(() => toast(t("errSpeakerTest"), "error")), { iconName: "volume_up" })),
      settingRow(t("noiseSuppression"), t("noiseSuppressionHelp"), switchControl(t("noiseSuppression"), p().audio.noiseSuppression, processing("noiseSuppression"))),
      settingRow(t("echoCancellation"), t("echoCancellationHelp"), switchControl(t("echoCancellation"), p().audio.echoCancellation, processing("echoCancellation"))),
      settingRow(t("autoGain"), t("autoGainHelp"), switchControl(t("autoGain"), p().audio.autoGainControl, processing("autoGainControl"))),
      toggle("audio", "pushToTalk", t("pushToTalk"), t("pushToTalkHelp")),
      resetButton("audio"),
    ];
  },
  video(onCleanup) {
    const media = getMedia();
    const camSelect = el("div", { class: "meet-select-slot" });
    void deviceOptions("videoinput").then(options => camSelect.replaceChildren(select(t("camera"), options, p().video.cameraId, async id => {
      preferences.set("video", "cameraId", id);
      if (media.camTrack) { try { await media.startCamera(id); toast(t("cameraSwitched"), "success"); } catch { toast(t("errCamFailed"), "error"); } }
    })));
    const preview = el("video", { class: "meet-settings-preview", autoplay: true, playsinline: true, muted: true, "aria-label": t("cameraPreview") });
    preview.muted = true;
    const sync = () => { preview.srcObject = media.camTrack ? new MediaStream([media.camTrack]) : null; preview.classList.toggle("is-mirrored", p().video.mirror); };
    media.addEventListener("camTrack", sync);
    onCleanup(() => { media.removeEventListener("camTrack", sync); preview.srcObject = null; });
    sync();
    return [
      settingRow(t("camera"), null, camSelect),
      el("div", { class: "meet-settings-preview-wrap" }, preview, !media.camTrack ? button(t("turnOnCamera"), () => void setCam(true, { onChange: sync }), { iconName: "videocam" }) : null),
      choice("video", "sendResolution", t("sendResolution"), [{ value: "auto", label: t("resolutionAuto") }, { value: "360", label: "360p" }, { value: "720", label: "720p" }, { value: "1080", label: "1080p" }], t("sendResolutionHelp")),
      choice("video", "receiveResolution", t("receiveResolution"), [{ value: "auto", label: t("resolutionAuto") }, { value: "medium", label: t("resolutionStandard") }, { value: "low", label: t("resolutionLow") }], t("receiveResolutionHelp")),
      choice("video", "frameRate", t("frameRate"), [{ value: 15, label: "15 fps" }, { value: 24, label: "24 fps" }, { value: 30, label: "30 fps" }]),
      toggle("video", "mirror", t("mirrorSelfView"), t("mirrorSelfViewHelp")),
      settingRow(t("backgroundEffects"), t("backgroundEffectsHelp"), button(t("chooseEffect"), () => void import("./effects-ui.js").then(m => m.showEffectsDialog()), { iconName: "background_replace" })),
      choice("video", "hardware", t("hardwareAcceleration"), [{ value: "auto", label: t("hardwareAuto") }, { value: "prefer", label: t("hardwarePrefer") }, { value: "avoid", label: t("hardwareAvoid") }], t("hardwareHelp")),
      resetButton("video"),
    ];
  },
  sounds() {
    const s = p().sounds;
    const update = changes => preferences.set("sounds", Object.keys(changes)[0], Object.values(changes)[0]);
    const categories = SOUND_CATEGORIES.map(category => settingRow(t("soundCategory_" + category), t("soundCategoryHelp_" + category), switchControl(t("soundCategory_" + category), s.categories[category] !== false, value => preferences.set("sounds", "categories", { ...p().sounds.categories, [category]: value }))));
    const previews = el("div", { class: "meet-sound-previews" }, SOUND_ORDER.map(id => el("button", { type: "button", class: "meet-sound-preview", onclick: () => { sounds.unlock(); void sounds.preview(id); } },
      icon("play_circle"), el("span", { class: "meet-sound-name", text: t("sound_" + id) }), ORIGINAL_FUNCTION[id] ? el("span", { class: "meet-sound-original mu-muted", text: t("originalSound") }) : el("span", { class: "meet-sound-original mu-muted", text: t("newSound") }))));
    return [
      el("p", { class: "mu-muted", text: t("soundPackNote") }),
      settingRow(t("enableSounds"), t("enableSoundsHelp"), switchControl(t("enableSounds"), s.enabled, value => update({ enabled: value }))),
      slider(t("soundVolume"), { min: 0, max: 100, step: 5 }, s.volume, value => update({ volume: value }), v => `${v}%`),
      el("p", { class: "mu-muted", text: t("soundVolumeHelp") }),
      ...categories,
      settingRow(t("reduceOverlap"), t("reduceOverlapHelp"), switchControl(t("reduceOverlap"), s.reduceOverlap, value => update({ reduceOverlap: value }))),
      settingRow(t("testAudio"), t("testAudioHelp"), button(t("testAudio"), () => { sounds.unlock(); void sounds.preview("testAudio"); }, { iconName: "volume_up" })),
      el("h4", { class: "meet-settings-sub", text: t("previewSounds") }),
      previews,
      resetButton("sounds"),
    ];
  },
  appearance() {
    const a = p().appearance;
    const accent = el("button", { type: "button", class: "mu-picker-field", "data-mu-picker": "color", "data-value": a.accent || "#8f5cff", "aria-label": t("accentColor") });
    accent.addEventListener("mu-pick", event => preferences.set("appearance", "accent", event.detail.value || ""));
    return [
      settingRow(t("theme"), null, segmented(t("theme"), [{ value: "system", label: t("themeSystem"), icon: "contrast" }, { value: "light", label: t("themeLight"), icon: "light_mode" }, { value: "dark", label: t("themeDark"), icon: "dark_mode" }], a.theme, set("appearance", "theme"))),
      settingRow(t("accentColor"), t("accentColorHelp"), el("div", { class: "meet-settings-inline" }, accent, button(t("useDefault"), () => { preferences.set("appearance", "accent", ""); accent.dataset.value = "#8f5cff"; }, { ghost: true }))),
      slider(t("glassIntensity"), { min: 0, max: 100, step: 5 }, a.glass, set("appearance", "glass"), v => `${v}%`),
      slider(t("transparency"), { min: 0, max: 100, step: 5 }, a.transparency, set("appearance", "transparency"), v => `${v}%`),
      settingRow(t("density"), null, segmented(t("density"), [{ value: "comfortable", label: t("densityComfortable") }, { value: "spacious", label: t("densitySpacious") }], a.density, set("appearance", "density"))),
      slider(t("fontSize"), { min: 18, max: 24, step: 1 }, a.fontSize, set("appearance", "fontSize"), v => `${v}px`),
      choice("appearance", "reducedMotion", t("reducedMotion"), [{ value: "system", label: t("followSystem") }, { value: "on", label: t("on") }, { value: "off", label: t("off") }]),
      choice("appearance", "background", t("customBackground"), ["aurora", "lavender", "night", "ocean", "sunrise", "studio", "plain"].map(v => ({ value: v, label: t("background_" + v) }))),
      choice("appearance", "layout", t("defaultLayout"), ["auto", "grid", "speaker", "spotlight", "sidebar", "presentation"].map(v => ({ value: v, label: t("layout_" + v) }))),
      choice("appearance", "controlBar", t("controlBarPosition"), [{ value: "bottom", label: t("bottom") }, { value: "top", label: t("top") }]),
      slider(t("tileSize"), { min: 0, max: 100, step: 5 }, a.tileSize, set("appearance", "tileSize"), v => `${v}%`),
      resetButton("appearance"),
    ];
  },
  notifications() {
    const desktop = switchControl(t("desktopNotifications"), p().notifications.desktop && typeof Notification !== "undefined" && Notification.permission === "granted", async value => {
      if (value && typeof Notification !== "undefined" && Notification.permission !== "granted") {
        const result = await Notification.requestPermission().catch(() => "denied");
        if (result !== "granted") { desktop.input.checked = false; toast(t("errNotificationsDenied"), "error"); preferences.set("notifications", "desktop", false); return; }
      }
      preferences.set("notifications", "desktop", value);
    });
    return [
      toggle("notifications", "invitations", t("notifyInvitations"), t("notifyInvitationsHelp")),
      toggle("notifications", "reminders", t("notifyReminders")),
      choice("notifications", "reminderMinutes", t("reminderTime"), [1, 5, 10, 15, 30].map(m => ({ value: m, label: t("minutesBefore", { count: m }) }))),
      toggle("notifications", "chat", t("notifyChat")),
      toggle("notifications", "participants", t("notifyParticipants")),
      toggle("notifications", "activities", t("notifyActivities")),
      toggle("notifications", "recording", t("notifyRecording"), t("notifyRecordingHelp")),
      settingRow(t("desktopNotifications"), typeof Notification === "undefined" ? t("desktopNotificationsUnsupported") : t("desktopNotificationsHelp"), desktop),
      resetButton("notifications"),
    ];
  },
  privacy() {
    const permissions = el("div", { class: "meet-permissions" });
    void Promise.all(["camera", "microphone"].map(permissionState)).then(([camera, microphone]) => {
      const row = (name, state) => settingRow(t(name), t("permission_" + state), el("span", { class: "mu-badge" + (state === "granted" ? " mu-badge-success" : state === "denied" ? " mu-badge-danger" : ""), text: t("permissionShort_" + state) }));
      permissions.replaceChildren(row("cameraPermission", camera), row("microphonePermission", microphone), settingRow(t("screenPermission"), t("screenPermissionHelp"), el("span", { class: "mu-badge", text: t("askEveryTime") })));
    });
    const blockedList = el("div", { class: "meet-blocked" });
    async function renderBlocked() {
      if (!app.signedIn) { blockedList.replaceChildren(el("p", { class: "mu-muted", text: t("signInToManage") })); return; }
      try {
        const { blocked } = await api.blocked();
        blockedList.replaceChildren(...(blocked.length ? blocked.map(b => settingRow(b.name || b.email, b.email, button(t("unblock"), async () => { await api.unblock(b.accountId); toast(t("unblocked"), "success"); void renderBlocked(); }))) : [el("p", { class: "mu-muted", text: t("noBlocked") })]),
          button(t("blockByEmail"), async () => { const email = await promptDialog({ title: t("blockByEmail"), label: t("email"), iconName: "block", confirm: t("block") }); if (!email) return; try { await api.block({ email }); toast(t("blocked"), "success"); void renderBlocked(); } catch { toast(t("errBlockEmail"), "error"); } }, { iconName: "block" }));
      } catch { blockedList.replaceChildren(el("p", { class: "mu-muted", text: t("errLoadBlocked") })); }
    }
    void renderBlocked();
    return [
      el("p", { class: "mu-muted", text: t("privacyIntro") }),
      permissions,
      el("h4", { class: "meet-settings-sub", text: t("guestAccess") }),
      toggle("general", "guests", t("allowGuests"), t("allowGuestsHelp")),
      choice("general", "admission", t("admissionSetting"), [{ value: "open", label: t("admission_open") }, { value: "invited", label: t("admission_invited") }, { value: "everyone", label: t("admission_everyone") }]),
      el("h4", { class: "meet-settings-sub", text: t("meetingHistory") }),
      toggle("privacy", "keepHistory", t("keepHistory"), t("keepHistoryHelp")),
      settingRow(t("clearHistory"), t("clearHistoryHelp"), button(t("clear"), async () => {
        if (!app.signedIn) { toast(t("signInToManage"), "info"); return; }
        if (!(await confirmDialog({ title: t("clearHistoryTitle"), message: t("clearHistoryText"), confirm: t("clear"), danger: true }))) return;
        try { await api.clearHistory(); toast(t("historyCleared"), "success"); } catch { toast(t("errAccountUpdate"), "error"); }
      }, { iconName: "delete_history" })),
      el("h4", { class: "meet-settings-sub", text: t("recordings") }),
      choice("privacy", "recordingRetention", t("dataRetention"), [{ value: "7", label: t("retainDays", { count: 7 }) }, { value: "30", label: t("retainDays", { count: 30 }) }, { value: "365", label: t("retainDays", { count: 365 }) }, { value: "0", label: t("retainForever") }], t("dataRetentionHelp")),
      settingRow(t("recordingHistory"), t("recordingPermissionsHelp"), button(t("open"), () => void import("./recorder.js").then(m => m.showRecordingHistory()), { iconName: "video_library" })),
      toggle("privacy", "rememberName", t("rememberGuestName"), t("rememberGuestNameHelp")),
      el("h4", { class: "meet-settings-sub", text: t("blockedPeople") }),
      blockedList,
      el("h4", { class: "meet-settings-sub", text: t("activeSessions") }),
      settingRow(t("activeSessions"), t("activeSessionsHelp"), el("a", { class: "mu-btn", href: "/account/#security", target: "_blank", rel: "noopener" }, icon("devices"), el("span", { text: t("manageInAccount") }))),
      el("h4", { class: "meet-settings-sub", text: t("clearData") }),
      settingRow(t("clearLocalData"), t("clearLocalDataHelp"), button(t("clear"), async () => {
        if (!(await confirmDialog({ title: t("clearLocalDataTitle"), message: t("clearLocalDataText"), confirm: t("clear"), danger: true }))) return;
        preferences.clearLocal();
        try { sessionStorage.clear(); } catch { /* storage blocked */ }
        const { clearFiles } = await import("./effects.js");
        await clearFiles();
        toast(t("localDataCleared"), "success");
      }, { danger: true, iconName: "delete" })),
      app.signedIn ? settingRow(t("clearAccountData"), t("clearAccountDataHelp"), button(t("clear"), async () => {
        if (!(await confirmDialog({ title: t("clearAccountDataTitle"), message: t("clearAccountDataText"), confirm: t("clear"), danger: true }))) return;
        try { await api.clearData(); toast(t("accountDataCleared"), "success"); } catch { toast(t("errAccountUpdate"), "error"); }
      }, { danger: true, iconName: "delete_forever" })) : null,
    ];
  },
  accessibility() {
    return [
      el("h4", { class: "meet-settings-sub", text: t("captions") }),
      choice("accessibility", "captionLanguage", t("captionLanguage"), [{ value: "", label: t("sameAsInterface") }, ...languages().map(l => ({ value: l.code, label: l.name }))], t("captionLanguageHelp")),
      slider(t("captionSize"), { min: 18, max: 48, step: 2 }, p().accessibility.captionSize, set("accessibility", "captionSize"), v => `${v}px`),
      choice("accessibility", "captionBackground", t("captionBackground"), [{ value: "dark", label: t("captionBgDark") }, { value: "light", label: t("captionBgLight") }, { value: "glass", label: t("captionBgGlass") }]),
      choice("accessibility", "captionPosition", t("captionPosition"), [{ value: "bottom", label: t("bottom") }, { value: "top", label: t("top") }]),
      el("h4", { class: "meet-settings-sub", text: t("display") }),
      toggle("accessibility", "highContrast", t("highContrast"), t("highContrastHelp")),
      choice("appearance", "reducedMotion", t("reducedMotion"), [{ value: "system", label: t("followSystem") }, { value: "on", label: t("on") }, { value: "off", label: t("off") }]),
      el("h4", { class: "meet-settings-sub", text: t("interaction") }),
      toggle("accessibility", "shortcuts", t("keyboardShortcuts"), t("keyboardShortcutsHelp")),
      toggle("audio", "pushToTalk", t("pushToTalk"), t("pushToTalkHelp")),
      toggle("accessibility", "announcements", t("screenReaderAnnouncements"), t("screenReaderAnnouncementsHelp")),
      toggle("accessibility", "visualAlerts", t("visualAlerts"), t("visualAlertsHelp")),
      resetButton("accessibility"),
    ];
  },
  advanced() {
    const results = el("div", { class: "meet-network-results", role: "status" });
    const caps = el("ul", { class: "meet-info-list", role: "list" });
    void import("./diagnostics.js").then(({ capabilities }) => {
      const c = capabilities();
      const item = (ok, label) => el("li", {}, icon(ok ? "check_circle" : "cancel"), el("span", { text: `${label}: ${t(ok ? "supported" : "notSupported")}` }));
      caps.replaceChildren(item(c.webrtc, "WebRTC"), item(c.getUserMedia, t("cameraAndMic")), item(c.getDisplayMedia, t("screenSharing")), item(c.setSinkId, t("speakerSelection")), item(c.insertableStreams, t("efficientEffects")), item(c.mediaRecorder, t("recording")), item(c.speechRecognition, t("liveCaptions")), item(c.pictureInPicture, t("pictureInPicture")));
    });
    return [
      toggle("advanced", "lowBandwidth", t("lowBandwidthMode"), t("lowBandwidthHelp")),
      toggle("advanced", "audioOnly", t("audioOnlyMode"), t("audioOnlyHelp")),
      settingRow(t("networkDiagnostics"), t("networkDiagnosticsHelp"), button(t("runTest"), () => void runNetworkTest(results), { iconName: "network_check" })),
      results,
      settingRow(t("webrtcDiagnostics"), app.meeting?.active ? t("webrtcDiagnosticsHelp") : t("joinToSeeStats"), button(t("connectionStats"), () => void import("./diagnostics.js").then(m => m.showStats(app.meeting)), { iconName: "monitoring", disabled: !app.meeting?.active })),
      settingRow(t("downloadDiagnostics"), t("downloadDiagnosticsHelp"), button(t("download"), () => void import("./diagnostics.js").then(m => m.downloadDiagnostics()), { iconName: "download" })),
      el("h4", { class: "meet-settings-sub", text: t("browserSupport") }),
      caps,
      el("h4", { class: "meet-settings-sub", text: t("connectionSetup") }),
      el("ul", { class: "meet-info-list", role: "list" },
        el("li", {}, icon("hub"), el("span", { text: t("transportMeshDetail") })),
        el("li", {}, icon("router"), el("span", { text: app.config?.ice?.turn ? t("relayConfigured") : app.config?.ice?.configured ? t("stunOnly") : t("directOnly") }))),
      settingRow(t("resetAll"), t("resetAllHelp"), button(t("resetAll"), async () => {
        if (await confirmDialog({ title: t("resetAllTitle"), message: t("resetAllText"), confirm: t("reset"), danger: true, iconName: "restart_alt" })) { preferences.resetAll(); toast(t("settingsReset"), "success"); showSettingsAgain("advanced"); }
      }, { danger: true, iconName: "restart_alt" })),
    ];
  },
};

async function runNetworkTest(node) {
  node.replaceChildren(el("p", { class: "mu-muted", text: t("testingNetwork") }));
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    try { await fetch("/api/meet/v1/config", { cache: "no-store", credentials: "same-origin" }); times.push(performance.now() - start); } catch { /* unreachable */ }
  }
  const c = navigator.connection;
  if (!times.length) { node.replaceChildren(emptyState("cloud_off", t("errServerTitle"), t("errServerText"))); return; }
  const sorted = times.sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const jitter = sorted[sorted.length - 1] - sorted[0];
  node.replaceChildren(el("ul", { class: "meet-info-list", role: "list" },
    el("li", {}, icon("speed"), el("span", { text: t("serverRoundTrip", { ms: Math.round(median) }) })),
    el("li", {}, icon("show_chart"), el("span", { text: t("serverJitter", { ms: Math.round(jitter) }) })),
    c ? el("li", {}, icon("network_cell"), el("span", { text: t("connectionType", { type: c.effectiveType || "—", down: c.downlink ?? "—" }) })) : null,
    el("li", {}, icon(median < 150 ? "check_circle" : median < 400 ? "info" : "warning"), el("span", { text: t(median < 150 ? "networkGood" : median < 400 ? "networkFair" : "networkPoor") }))));
}
