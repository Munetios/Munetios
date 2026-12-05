// Shared local media for the pre-join screen and the meeting, device menus, and device toggles.
// Sounds play only for confirmed results: after a track starts, after it stops, or when access fails.
import { t } from "./i18n.js";
import { menu, toast, announce } from "./ui.js";
import { preferences } from "./prefs.js";
import { sounds } from "./sounds.js";
import { LocalMedia, mediaErrorReason } from "./media.js";

let media = null;
export function getMedia() {
  // A live view of the preferences, so a reset never leaves the media layer with stale values.
  media ||= new LocalMedia({
    get audio() { return preferences.get().audio; },
    get video() { return preferences.get().video; },
    get advanced() { return preferences.get().advanced; },
  });
  return media;
}
export function releaseMedia() {
  media?.destroy();
  media = null;
}

const busy = { mic: false, cam: false };
// Last failure per device, shown in the pre-join banner and the device menus.
export const deviceProblems = { mic: null, cam: null };

function micErrorMessage(reason) {
  return t({ denied: "errMicDenied", notFound: "errMicNotFound", inUse: "errMicInUse" }[reason] || "errMicFailed");
}
function camErrorMessage(reason) {
  return t({ denied: "errCamDenied", notFound: "errCamNotFound", inUse: "errCamInUse" }[reason] || "errCamFailed");
}

// Turns the microphone on or off. Returns the new state. Rapid presses are ignored while a change runs.
export async function setMic(on, { onChange = () => {}, quiet = false } = {}) {
  const m = getMedia();
  if (busy.mic) return m.micEnabled;
  busy.mic = true;
  try {
    if (on) {
      const firstStart = !m.micTrack;
      if (firstStart) {
        try { await m.startMic(); }
        catch (error) {
          const reason = mediaErrorReason(error);
          deviceProblems.mic = reason;
          if (!quiet) {
            void sounds.play(reason === "denied" ? "denied" : "micError");
            toast(micErrorMessage(reason), "error", { actions: reason === "denied" ? [{ label: t("howToAllow"), onClick: () => permissionHelp("microphone") }] : [{ label: t("tryAgain"), onClick: () => void setMic(true, { onChange }) }] });
            announce(micErrorMessage(reason), true);
          }
          onChange(false, reason);
          return false;
        }
        deviceProblems.mic = null;
        if (!quiet) void sounds.play("micStart");
      } else {
        m.setMicEnabled(true);
        if (!quiet) void sounds.play("unmute");
      }
      announce(t("micOnAnnounce"));
      onChange(true);
      return true;
    }
    if (!m.micTrack) { onChange(false); return false; }
    m.setMicEnabled(false);
    if (!quiet) void sounds.play("mute");
    announce(t("micOffAnnounce"));
    onChange(false);
    return false;
  } finally { busy.mic = false; }
}

export async function setCam(on, { onChange = () => {}, quiet = false } = {}) {
  const m = getMedia();
  if (busy.cam) return m.camEnabled;
  busy.cam = true;
  try {
    if (on) {
      try { await m.startCamera(); }
      catch (error) {
        const reason = mediaErrorReason(error);
        deviceProblems.cam = reason;
        if (!quiet) {
          void sounds.play(reason === "denied" ? "cameraDenied" : "error");
          toast(camErrorMessage(reason), "error", { actions: reason === "denied" ? [{ label: t("howToAllow"), onClick: () => permissionHelp("camera") }] : [{ label: t("tryAgain"), onClick: () => void setCam(true, { onChange }) }] });
          announce(camErrorMessage(reason), true);
        }
        onChange(false, reason);
        return false;
      }
      deviceProblems.cam = null;
      if (!quiet) void sounds.play("cameraOn");
      announce(t("camOnAnnounce"));
      onChange(true);
      return true;
    }
    const wasOn = Boolean(m.camTrack);
    m.stopCamera();
    if (wasOn && !quiet) void sounds.play("cameraOff");
    announce(t("camOffAnnounce"));
    onChange(false);
    return false;
  } finally { busy.cam = false; }
}

export function permissionHelp(device) {
  import("./ui.js").then(({ dialog, el, button }) => {
    const d = dialog({
      title: t(device === "camera" ? "allowCameraTitle" : "allowMicTitle"), iconName: device === "camera" ? "videocam_off" : "mic_off", size: "md",
      content: [
        el("p", { class: "meet-dialog-text", text: t("allowDeviceText") }),
        el("ol", { class: "meet-steps" }, el("li", { text: t("allowStep1") }), el("li", { text: t("allowStep2", { device: t(device === "camera" ? "camera" : "microphone") }) }), el("li", { text: t("allowStep3") })),
        el("p", { class: "mu-muted", text: t("joinWithoutDevice") }),
      ],
      actions: [button(t("done"), () => d.close(), { primary: true })],
    });
  });
}

function deviceLabel(device, index, kind) {
  return device.label || t(kind === "audioinput" ? "micNumber" : kind === "videoinput" ? "cameraNumber" : "speakerNumber", { number: index + 1 });
}

// The menu next to the microphone or camera button.
export async function openDeviceMenu(anchor, kind, { onSwitch = () => {}, extra = [] } = {}) {
  const m = getMedia();
  const devices = await m.refreshDevices();
  const p = preferences.get();
  const items = [];
  if (kind === "audio") {
    items.push({ heading: t("microphone") });
    if (!devices.audioinput.length || devices.audioinput.every(d => !d.label)) items.push({ icon: "mic", label: t("allowToChoose"), disabled: true });
    else devices.audioinput.forEach((d, i) => items.push({ icon: "mic", label: deviceLabel(d, i, "audioinput"), checked: (p.audio.micId || devices.audioinput[0].id) === d.id, action: () => void switchMic(d.id, onSwitch) }));
    items.push({ heading: t("speaker") });
    if (!sounds.canChooseOutput() && typeof HTMLMediaElement.prototype.setSinkId !== "function") items.push({ icon: "volume_up", label: t("speakerSystemDefault"), disabled: true });
    else if (!devices.audiooutput.length) items.push({ icon: "volume_up", label: t("speakerSystemDefault"), checked: true, disabled: true });
    else devices.audiooutput.forEach((d, i) => items.push({ icon: "volume_up", label: deviceLabel(d, i, "audiooutput"), checked: (p.audio.speakerId || "default") === d.id || (!p.audio.speakerId && i === 0), action: () => { preferences.set("audio", "speakerId", d.id); onSwitch("speaker", d.id); } }));
  } else {
    items.push({ heading: t("camera") });
    if (!devices.videoinput.length || devices.videoinput.every(d => !d.label)) items.push({ icon: "videocam", label: t("allowToChoose"), disabled: true });
    else devices.videoinput.forEach((d, i) => items.push({ icon: "videocam", label: deviceLabel(d, i, "videoinput"), checked: (p.video.cameraId || devices.videoinput[0].id) === d.id, action: () => void switchCamera(d.id, onSwitch) }));
  }
  items.push("sep", ...extra);
  menu(anchor, items.filter(Boolean), { label: t(kind === "audio" ? "audioDevices" : "videoDevices") });
}
async function switchMic(id, onSwitch) {
  preferences.set("audio", "micId", id);
  const m = getMedia();
  if (!m.micTrack) { onSwitch("mic", id); return; }
  const enabled = m.micEnabled;
  try {
    await m.startMic(id);
    m.setMicEnabled(enabled);
    toast(t("micSwitched"), "success");
    onSwitch("mic", id);
  } catch (error) {
    void sounds.play("micError");
    toast(micErrorMessage(mediaErrorReason(error)), "error");
  }
}
async function switchCamera(id, onSwitch) {
  preferences.set("video", "cameraId", id);
  const m = getMedia();
  if (!m.camTrack) { onSwitch("cam", id); return; }
  try {
    await m.startCamera(id);
    toast(t("cameraSwitched"), "success");
    onSwitch("cam", id);
  } catch (error) {
    void sounds.play("error");
    toast(camErrorMessage(mediaErrorReason(error)), "error");
  }
}
