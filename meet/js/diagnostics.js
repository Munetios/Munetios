// Connection statistics and a downloadable diagnostics report. The report contains no names, emails,
// meeting codes, or message content: only capabilities, settings, and connection numbers.
import { app } from "./app.js";
import { t, formatNumber } from "./i18n.js";
import { el, icon, button, dialog, downloadBlob } from "./ui.js";
import { preferences } from "./prefs.js";
import { sounds } from "./sounds.js";
import { gradeQuality } from "./rtc.js";

const kbps = bits => (bits === null || bits === undefined ? "—" : `${formatNumber(Math.round(bits / 1000))} kbps`);
const ms = seconds => (seconds === null || seconds === undefined ? "—" : `${formatNumber(Math.round(seconds * 1000))} ms`);
const pct = value => (value === null || value === undefined ? "—" : `${formatNumber(value * 100, { maximumFractionDigits: 1 })}%`);

export function capabilities() {
  return {
    webrtc: Boolean(window.RTCPeerConnection), getUserMedia: Boolean(navigator.mediaDevices?.getUserMedia), getDisplayMedia: Boolean(navigator.mediaDevices?.getDisplayMedia),
    setSinkId: typeof HTMLMediaElement.prototype.setSinkId === "function", insertableStreams: typeof MediaStreamTrackProcessor !== "undefined", mediaRecorder: typeof MediaRecorder !== "undefined",
    speechRecognition: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition), pictureInPicture: Boolean(document.pictureInPictureEnabled), webAudio: Boolean(window.AudioContext),
    connection: navigator.connection ? { effectiveType: navigator.connection.effectiveType, downlink: navigator.connection.downlink, rtt: navigator.connection.rtt } : null,
    cores: navigator.hardwareConcurrency || null, online: navigator.onLine,
  };
}

export function showStats(meeting) {
  const table = el("div", { class: "mu-table-wrap" });
  const summary = el("div", { class: "meet-stats-summary" });
  function render(stats) {
    const rows = [...stats.entries()].map(([pid, s]) => el("tr", {},
      el("td", { text: meeting.nameOf(pid) }), el("td", { text: s.ice || s.state || "—" }), el("td", { text: s.candidate || "—" }),
      el("td", { text: ms(s.rtt) }), el("td", { text: pct(s.loss) }), el("td", { text: ms(s.jitter) }),
      el("td", { text: kbps(s.incoming) }), el("td", { text: kbps(s.outgoing) }), el("td", { text: kbps(s.available) }),
      el("td", { text: [s.codecs.audioOut || s.codecs.audioIn, s.codecs.videoOut || s.codecs.videoIn].filter(Boolean).join(" / ") || "—" }),
      el("td", { text: t("connection_" + gradeQuality(s)) })));
    table.replaceChildren(el("table", { class: "mu-table meet-stats-table" },
      el("caption", { class: "mu-table-caption", text: t("perConnection") }),
      el("thead", {}, el("tr", {}, ...["participant", "iceState", "route", "roundTrip", "packetLoss", "jitter", "receiving", "sending", "available", "codecs", "quality"].map(key => el("th", { scope: "col", text: t("stat_" + key) })))),
      el("tbody", {}, rows.length ? rows : el("tr", {}, el("td", { colspan: "11", text: t("noConnectionsYet") })))));
    const sound = sounds.stats();
    summary.replaceChildren(
      el("p", {}, icon("hub"), el("span", { text: `${t("transport")}: ${t("transportMesh")}` })),
      el("p", {}, icon("router"), el("span", { text: app.config?.ice?.turn ? t("relayConfigured") : t("directOnly") })),
      el("p", {}, icon("network_check"), el("span", { text: `${t("lowBandwidthMode")}: ${preferences.get().advanced.lowBandwidth ? t("on") : t("off")}` })),
      el("p", {}, icon("graphic_eq"), el("span", { text: t("soundEngineStatus", { state: sound.state, voices: sound.voices, cached: sound.cached }) })));
  }
  meeting.statsListeners ||= new Set();
  const listener = stats => render(stats);
  meeting.statsListeners.add(listener);
  render(meeting.peerStats || new Map());
  const d = dialog({
    title: t("connectionStats"), iconName: "monitoring", size: "lg",
    content: [summary, table],
    actions: [button(t("downloadDiagnostics"), () => downloadDiagnostics(meeting), { iconName: "download" }), button(t("close"), () => d.close(), { primary: true })],
    onClose: () => meeting.statsListeners.delete(listener),
  });
}

export function downloadDiagnostics(meeting = app.meeting) {
  const peers = meeting?.peerStats ? [...meeting.peerStats.values()].map(s => ({ ice: s.ice, route: s.candidate, rtt: s.rtt, loss: s.loss, jitter: s.jitter, incoming: s.incoming, outgoing: s.outgoing, available: s.available, codecs: s.codecs })) : [];
  const p = preferences.get();
  const report = {
    app: "Munetios Meet", generatedAt: new Date().toISOString(), userAgent: navigator.userAgent,
    capabilities: capabilities(), server: { reachable: app.serverReachable, iceConfigured: app.config?.ice?.configured ?? null, turn: app.config?.ice?.turn ?? null },
    settings: { audio: { ...p.audio, micId: undefined, speakerId: undefined }, video: { ...p.video, cameraId: undefined, backgroundImage: undefined }, advanced: p.advanced },
    sounds: sounds.stats(), connections: peers,
  };
  downloadBlob(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }), "munetios-meet-diagnostics.json");
}
