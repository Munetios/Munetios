// Munetios Meet pre-join screen: preview, devices, tests, effects, and joining.
// Camera and microphone are requested only when the person turns them on (or already granted access).
import { app, openSettings } from "./app.js";
import { t, formatDateTime } from "./i18n.js";
import { el, icon, iconButton, button, toast, emptyState, field, announce, avatar } from "./ui.js";
import { api } from "./api.js";
import { preferences, local } from "./prefs.js";
import { sounds } from "./sounds.js";
import { mediaSupported, permissionState } from "./media.js";
import { getMedia, setMic, setCam, openDeviceMenu, deviceProblems, permissionHelp } from "./devices.js";

let meterFrame = 0;
let cleanup = [];
let joining = false;

function stopLoops() {
  cancelAnimationFrame(meterFrame);
  cleanup.forEach(fn => fn());
  cleanup = [];
}

export async function showPrejoin(code, params) {
  stopLoops();
  app.showView("prejoin");
  const view = document.getElementById("prejoinView");
  view.replaceChildren(el("div", { class: "meet-prejoin-loading", "aria-busy": "true" }, el("span", { class: "meet-spinner", "aria-hidden": "true" }), el("span", { class: "mu-visually-hidden", text: t("loading") })));
  let meeting;
  try {
    meeting = await api.meeting(code);
  } catch (error) {
    const expired = error.code === "expired";
    const offline = error.code === "offline" || error.code === "network";
    document.title = `${t(expired ? "meetingExpiredTitle" : offline ? "errServerTitle" : "meetingNotFoundTitle")} · Munetios Meet`;
    view.replaceChildren(el("section", { class: "meet-card mu-glass liquid-glass meet-card-center" },
      emptyState(expired ? "event_busy" : offline ? "cloud_off" : "link_off", t(expired ? "meetingExpiredTitle" : offline ? "errServerTitle" : error.code === "rateLimited" ? "errRateLimited" : "meetingNotFoundTitle"), t(expired ? "meetingExpiredText" : offline ? "errServerText" : "meetingNotFoundText"),
        el("div", { class: "meet-card-actions" }, offline ? button(t("tryAgain"), () => void showPrejoin(code, params), { iconName: "refresh" }) : null, button(t("backHome"), () => app.navigate("/meet/"), { primary: true, iconName: "home" })), "h1")));
    return;
  }
  document.title = `${meeting.title || t("untitledMeeting")} · Munetios Meet`;
  render(view, code, meeting, params);
}

function render(view, code, meeting, params) {
  const p = preferences.get();
  const m = getMedia();
  const invite = /^[A-Za-z0-9_-]{43}$/.test(params.get("invite") || "") ? params.get("invite") : null;
  const pass = /^[A-Za-z0-9_-]{43}$/.test(params.get("pass") || "") ? params.get("pass") : null;

  /* preview */
  const video = el("video", { class: "meet-preview-video", autoplay: true, playsinline: true, muted: true, "aria-label": t("cameraPreview") });
  video.muted = true;
  const name = app.account?.displayName || local.get("guestName", "") || "";
  const placeholder = el("div", { class: "meet-preview-placeholder" }, avatar(name || "?", { size: 120 }), el("p", { class: "meet-preview-status", id: "previewStatus", text: t("cameraIsOff") }));
  const meterBar = el("span", { class: "meet-meter-fill" });
  const meter = el("div", { class: "meet-meter", role: "meter", "aria-label": t("micLevel"), "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, meterBar);
  const micButton = el("button", { type: "button", class: "meet-round-btn", "aria-pressed": "false" });
  const camButton = el("button", { type: "button", class: "meet-round-btn", "aria-pressed": "false" });
  const micMenu = iconButton("expand_less", t("audioDevices"), event => void openDeviceMenu(event.currentTarget, "audio", { onSwitch: onDeviceSwitch }), { class: "meet-chevron", "aria-haspopup": "menu" });
  const camMenu = iconButton("expand_less", t("videoDevices"), event => void openDeviceMenu(event.currentTarget, "video", { onSwitch: onDeviceSwitch, extra: [{ icon: "background_replace", label: t("backgroundEffects"), action: () => void openEffects() }] }), { class: "meet-chevron", "aria-haspopup": "menu" });
  const effectsButton = iconButton("background_replace", t("backgroundEffects"), () => void openEffects(), { class: "meet-preview-tool" });
  const flipButton = iconButton("flip_camera_android", t("switchCamera"), async () => { try { await m.flipCamera(); updatePreview(); } catch { toast(t("errCamFailed"), "error"); } }, { class: "meet-preview-tool", hidden: true });
  const testAudio = button(t("testAudio"), () => { sounds.unlock(); void sounds.preview("testAudio"); announce(t("playingTestAudio")); }, { iconName: "volume_up", class: "meet-chip-btn" });
  const testMic = button(t("testMicrophone"), () => void micTest(testMic), { iconName: "graphic_eq", class: "meet-chip-btn" });
  const banner = el("div", { class: "meet-banner", role: "status", hidden: true });

  function renderToggle(buttonNode, kind, on) {
    const problem = deviceProblems[kind];
    const iconName = kind === "mic" ? (on ? "mic" : "mic_off") : (on ? "videocam" : "videocam_off");
    buttonNode.replaceChildren(icon(iconName), problem ? el("span", { class: "meet-device-alert", "aria-hidden": "true" }, icon("priority_high")) : null);
    buttonNode.classList.toggle("is-off", !on);
    buttonNode.setAttribute("aria-pressed", String(on));
    const label = kind === "mic" ? t(on ? "turnOffMic" : "turnOnMic") : t(on ? "turnOffCamera" : "turnOnCamera");
    buttonNode.setAttribute("aria-label", label);
    buttonNode.dataset.tooltip = label;
  }
  function updatePreview() {
    const track = m.camTrack;
    if (track) {
      const stream = new MediaStream([track]);
      if (video.srcObject?.getVideoTracks()[0] !== track) video.srcObject = stream;
      video.hidden = false;
      placeholder.hidden = true;
      if (video.paused) void video.play().catch(() => {});
    } else {
      video.srcObject = null;
      video.hidden = true;
      placeholder.hidden = false;
      placeholder.querySelector("#previewStatus").textContent = deviceProblems.cam ? t(deviceProblems.cam === "denied" ? "camBlockedShort" : "camUnavailableShort") : t("cameraIsOff");
    }
    video.classList.toggle("is-mirrored", preferences.get().video.mirror && preferences.get().video.facingMode !== "environment");
    flipButton.hidden = !(m.hasMultipleCameras() && /Android|iPhone|iPad/i.test(navigator.userAgent) && track);
    renderToggle(micButton, "mic", Boolean(m.micTrack && m.micEnabled));
    renderToggle(camButton, "cam", Boolean(track));
    renderBanner();
  }
  function renderBanner() {
    const problems = [];
    if (!mediaSupported()) problems.push(t("errUnsupportedBrowser"));
    if (deviceProblems.mic) problems.push(t({ denied: "errMicDenied", notFound: "errMicNotFound", inUse: "errMicInUse" }[deviceProblems.mic] || "errMicFailed"));
    if (deviceProblems.cam) problems.push(t({ denied: "errCamDenied", notFound: "errCamNotFound", inUse: "errCamInUse" }[deviceProblems.cam] || "errCamFailed"));
    banner.hidden = !problems.length;
    if (problems.length) {
      banner.replaceChildren(icon("warning"), el("div", {}, ...problems.map(text => el("p", { text })), el("p", { class: "mu-muted", text: t("joinWithoutDevice") })),
        deviceProblems.mic === "denied" || deviceProblems.cam === "denied" ? button(t("howToAllow"), () => permissionHelp(deviceProblems.cam === "denied" ? "camera" : "microphone")) : null);
    }
  }
  micButton.addEventListener("click", () => { sounds.unlock(); void setMic(!(m.micTrack && m.micEnabled), { onChange: updatePreview }); });
  camButton.addEventListener("click", () => { sounds.unlock(); void setCam(!m.camTrack, { onChange: updatePreview }); });
  function onDeviceSwitch(kind, id) { if (kind === "speaker") void sounds.setOutputDevice(id); updatePreview(); }
  const onCamTrack = () => updatePreview();
  m.addEventListener("camTrack", onCamTrack);
  cleanup.push(() => m.removeEventListener("camTrack", onCamTrack));
  const onLost = event => { toast(t(event.detail.kind === "videoinput" ? "camDisconnected" : "micDisconnected"), "warning"); if (event.detail.kind === "videoinput") m.stopCamera(); else m.stopMic(); updatePreview(); };
  m.addEventListener("deviceLost", onLost);
  cleanup.push(() => m.removeEventListener("deviceLost", onLost));

  const tick = () => {
    const level = m.micTrack && m.micEnabled ? m.level() : 0;
    meterBar.style.transform = `scaleX(${Math.max(0.02, level).toFixed(3)})`;
    meter.setAttribute("aria-valuenow", String(Math.round(level * 100)));
    meterFrame = requestAnimationFrame(tick);
  };
  meterFrame = requestAnimationFrame(tick);

  const preview = el("section", { class: "meet-preview mu-glass liquid-glass", "aria-label": t("preview") },
    el("div", { class: "meet-preview-stage" }, video, placeholder, el("div", { class: "meet-preview-tools" }, effectsButton, flipButton)),
    el("div", { class: "meet-preview-controls" },
      el("div", { class: "meet-split-btn" }, micButton, micMenu),
      el("div", { class: "meet-split-btn" }, camButton, camMenu),
      el("div", { class: "meet-preview-meter" }, icon("graphic_eq"), meter)),
    el("div", { class: "meet-chip-row" }, testAudio, testMic, button(t("deviceSettings"), () => void openSettings("audio"), { iconName: "tune", class: "meet-chip-btn" }), button(t("accessibility"), () => void openSettings("accessibility"), { iconName: "accessibility_new", class: "meet-chip-btn" })),
    banner);

  /* join card */
  const guest = !app.signedIn;
  const canJoinAsGuest = meeting.guests || meeting.isHost;
  const nameInput = el("input", { class: "mu-input", type: "text", maxlength: "60", autocomplete: "name", value: local.get("guestName", ""), placeholder: t("yourNamePlaceholder"), "aria-required": "true" });
  const networkNode = el("span", { class: "meet-network", "data-state": "checking" }, icon("network_check"), el("span", { text: t("checkingNetwork") }));
  const askToJoin = !meeting.isHost && (meeting.admission === "everyone" || (meeting.admission === "invited" && !invite && !pass));
  const joinButton = button(askToJoin ? t("askToJoin") : t("joinNow"), () => void join(), { primary: true, iconName: askToJoin ? "front_hand" : "login", class: "mu-btn-lg meet-join-now" });
  const status = meeting.live ? t("othersInMeeting") : meeting.isHost ? t("youAreHost") : t("noOneHereYet");
  const card = el("section", { class: "meet-join-card mu-glass liquid-glass", "aria-labelledby": "prejoinHeading" },
    el("p", { class: "meet-eyebrow", text: t("readyToJoin") }),
    el("h1", { class: "meet-join-title", id: "prejoinHeading", text: meeting.title || t("untitledMeeting") }),
    el("ul", { class: "meet-join-facts", role: "list" },
      meeting.organizer ? el("li", {}, icon("person"), el("span", { text: t("organizedBy", { name: meeting.organizer.name }) })) : null,
      meeting.nextStart ? el("li", {}, icon("schedule"), el("span", { text: formatDateTime(meeting.nextStart) })) : null,
      el("li", {}, icon(meeting.live ? "radio_button_checked" : "hourglass_empty"), el("span", { text: status })),
      el("li", {}, icon("lock"), el("span", { text: t("transportEncrypted") })),
      el("li", {}, networkNode)),
    meeting.locked ? el("div", { class: "meet-banner is-warning", role: "status" }, icon("lock"), el("p", { text: t("meetingLockedText") })) : null,
    guest ? (canJoinAsGuest
      ? [field(t("yourName"), nameInput, t("guestNameHelp")), el("p", { class: "mu-muted" }, el("a", { href: `/signin?continue=${encodeURIComponent(location.pathname + location.search)}`, text: t("signInInstead") }))]
      : el("div", { class: "meet-banner is-warning", role: "status" }, icon("no_accounts"), el("p", { text: t("guestsNotAllowedText") }), el("a", { class: "mu-btn mu-btn-primary", href: `/signin?continue=${encodeURIComponent(location.pathname + location.search)}`, text: t("signIn") })))
      : el("p", { class: "meet-joining-as" }, avatar(app.account.displayName || app.account.email, { size: 40 }), el("span", { text: t("joiningAs", { name: app.account.displayName || app.account.email }) })),
    el("div", { class: "meet-join-actions" }, guest && !canJoinAsGuest ? null : joinButton, button(t("cancel"), () => app.navigate("/meet/"), { ghost: true })),
    askToJoin ? el("p", { class: "mu-muted meet-join-note", text: t("askToJoinNote") }) : null);

  view.replaceChildren(el("div", { class: "meet-prejoin-grid" }, preview, card));
  updatePreview();
  void checkNetwork(networkNode);

  // Turn on devices that already have permission, as the person's preferences say. This never prompts.
  void (async () => {
    if (!mediaSupported()) return;
    const [micPerm, camPerm] = await Promise.all([permissionState("microphone"), permissionState("camera")]);
    if (micPerm === "denied") deviceProblems.mic = "denied";
    if (camPerm === "denied") deviceProblems.cam = "denied";
    if (micPerm === "granted" && !p.general.muteOnJoin && !m.micTrack) await setMic(true, { onChange: updatePreview, quiet: true });
    if (camPerm === "granted" && !p.general.cameraOffOnJoin && !m.camTrack && !p.advanced.audioOnly) await setCam(true, { onChange: updatePreview, quiet: true });
    updatePreview();
  })();

  async function join() {
    if (joining) return;
    sounds.unlock();
    let guestName;
    if (guest) {
      guestName = nameInput.value.trim();
      if (!guestName) { nameInput.setAttribute("aria-invalid", "true"); nameInput.focus(); toast(t("errNameRequired"), "error"); return; }
      if (preferences.get().privacy.rememberName) local.set("guestName", guestName);
    }
    joining = true;
    joinButton.disabled = true;
    try {
      let resume;
      try { resume = sessionStorage.getItem("munetiosMeet:resume:" + code) || undefined; } catch { resume = undefined; }
      const result = await api.join(code, { name: guestName, invite, pass, resume });
      stopLoops();
      const { startMeeting } = await import("./meeting.js");
      await startMeeting({ code, join: result, meeting, invite, pass });
    } catch (error) {
      const key = { guestsNotAllowed: "errGuestsNotAllowed", locked: "errMeetingLocked", invitationExpired: "errInvitationExpired", invitationInvalid: "errInvitationInvalid", notAllowed: "errJoinNotAllowed", rateLimited: "errRateLimited", nameRequired: "errNameRequired", expired: "errMeetingExpired", ended: "errMeetingEnded", notFound: "errMeetingNotFound", offline: "errOffline" }[error.code] || "errJoin";
      void sounds.play("error");
      toast(t(key), "error", { actions: ["network", "unavailable", "offline"].includes(error.code) ? [{ label: t("tryAgain"), onClick: () => void join() }] : [] });
      announce(t(key), true);
    } finally {
      joining = false;
      joinButton.disabled = false;
    }
  }
}

async function checkNetwork(node) {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    try { await fetch("/api/meet/v1/config", { cache: "no-store", credentials: "same-origin" }); samples.push(performance.now() - start); } catch { /* unreachable */ }
  }
  const connection = navigator.connection;
  let state = "good";
  if (!samples.length) state = "offline";
  else {
    const rtt = Math.min(...samples);
    if (rtt > 600 || connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g") state = "poor";
    else if (rtt > 250 || connection?.effectiveType === "3g") state = "fair";
  }
  node.dataset.state = state;
  node.replaceChildren(icon(state === "offline" ? "signal_disconnected" : state === "poor" ? "signal_cellular_1_bar" : state === "fair" ? "signal_cellular_3_bar" : "signal_cellular_4_bar"), el("span", { text: t("network_" + state) }));
  if (state === "poor") node.append(el("span", { class: "mu-muted", text: " · " + t("lowBandwidthSuggest") }));
}

// Records three seconds, shows whether sound came in, and plays it back.
async function micTest(buttonNode) {
  sounds.unlock();
  const m = getMedia();
  if (!m.micTrack) { const on = await setMic(true); if (!on) return; }
  buttonNode.disabled = true;
  const label = buttonNode.querySelector("span:last-child");
  const original = label.textContent;
  label.textContent = t("speakNow");
  announce(t("speakNow"));
  const raw = m.micRaw;
  let peak = 0;
  const sample = setInterval(() => { peak = Math.max(peak, m.level()); }, 60);
  let recorder;
  const chunks = [];
  try {
    recorder = new MediaRecorder(new MediaStream([raw]));
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.start();
  } catch { recorder = null; }
  await new Promise(resolve => setTimeout(resolve, 3000));
  clearInterval(sample);
  if (recorder && recorder.state !== "inactive") await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
  label.textContent = original;
  buttonNode.disabled = false;
  if (peak < 0.04) {
    void sounds.play("didntHear", { force: true });
    toast(t("micTestSilent"), "warning", { actions: [{ label: t("deviceSettings"), onClick: () => void openSettings("audio") }] });
    announce(t("micTestSilent"), true);
    return;
  }
  void sounds.play("success", { force: true });
  announce(t("micTestOk"));
  if (chunks.length) {
    const url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
    const audio = new Audio(url);
    const sink = preferences.get().audio.speakerId;
    if (sink && typeof audio.setSinkId === "function") { try { await audio.setSinkId(sink); } catch { /* default output */ } }
    audio.onended = () => URL.revokeObjectURL(url);
    toast(t("micTestPlayback"), "success");
    void audio.play().catch(() => URL.revokeObjectURL(url));
  }
}

export async function openEffects() {
  const { showEffectsDialog } = await import("./effects-ui.js");
  showEffectsDialog();
}
