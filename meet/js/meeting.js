// Munetios Meet meeting room: state, events, tiles, layouts, controls, and lifecycle.
// Sounds follow confirmed events (server events, started tracks), are never replayed for state that is
// restored after reconnecting, and never play for participants who were already there when you joined.
import { app, openSettings, openHelp } from "./app.js";
import { t, formatDuration, formatTime } from "./i18n.js";
import { el, icon, iconButton, button, dialog, confirmDialog, menu, toast, announce, avatar, copyText, switchControl, settingRow, select, segmented, slider } from "./ui.js";
import { MeetingSession, sendBeaconLeave, ApiError } from "./api.js";
import { preferences } from "./prefs.js";
import { sounds } from "./sounds.js";
import { MeshTransport, gradeQuality } from "./rtc.js";
import { getMedia, setMic, setCam, openDeviceMenu } from "./devices.js";
import { screenShareSupported, mediaErrorReason } from "./media.js";
import { absoluteLink, inviteDialog, shareText, desktopNotify } from "./home.js";

const REACTION_ICONS = { heart: "favorite", thumbsUp: "thumb_up", celebrate: "celebration", laugh: "sentiment_very_satisfied", wow: "sentiment_excited", clap: "sign_language", think: "psychology", sad: "sentiment_dissatisfied" };
const LAYOUTS = ["auto", "grid", "speaker", "spotlight", "sidebar", "presentation"];

export async function startMeeting(options) {
  const meeting = new Meeting(options);
  app.meeting = meeting;
  await meeting.start();
  return meeting;
}

class Meeting {
  constructor({ code, join, meeting, invite, pass }) {
    this.code = code;
    this.info = meeting;
    this.inviteToken = invite;   // not "invite": that name is the invite() method
    this.pass = pass;
    this.joinResult = join;
    this.media = getMedia();
    this.active = true;
    this.entered = false;
    this.state = { self: null, participants: new Map(), waiting: [], chat: [], pinned: [], activities: new Map(), recording: { status: "off" }, settings: {}, locked: false, startedAt: Date.now(), serverOffset: 0, title: meeting.title };
    this.tiles = new Map();
    this.remote = new Map();          // pid -> { mic, cam, screen, screenAudio } streams
    this.audioEls = new Map();        // pid:role -> <audio>
    this.volumes = new Map();         // pid -> 0..1 local playback volume
    this.levels = new Map();
    this.activeSpeaker = null;
    this.activeSince = 0;
    this.pinnedPid = null;
    this.page = 0;
    this.panelName = null;
    this.panels = {};
    this.unread = 0;
    this.quality = null;
    this.peerStats = new Map();
    this.timers = [];
    this.cleanups = [];
    this.connectionLostShown = false;
    this.lostTimer = null;
    this.mutedHintAt = 0;
    this.speakingMutedSince = 0;
    this.pttActive = false;
    this.layout = preferences.get().appearance.layout;
    this.captionsView = false;
    this.knownWaiting = new Set();
  }
  get self() { return this.state.self; }
  get selfPid() { return this.session?.participant.pid; }
  get isModerator() { return ["host", "cohost"].includes(this.self?.role); }
  get isHost() { return this.self?.role === "host"; }
  participant(pid) { return pid === this.selfPid ? { ...this.self, pid } : this.state.participants.get(pid); }
  nameOf(pid) { return this.participant(pid)?.name || t("someone"); }
  serverNow() { return Date.now() + this.state.serverOffset; }

  /* ================================================================ lifecycle */
  async start() {
    try { sessionStorage.setItem("munetiosMeet:resume:" + this.code, `${this.joinResult.pid}.${this.joinResult.secret}`); } catch { /* storage blocked */ }
    this.session = new MeetingSession(this.code, this.joinResult);
    this.session.on(event => this.onEvent(event));
    this.session.onConnection((connected, reason) => this.onConnection(connected, reason));
    if (this.joinResult.status === "waiting") this.showWaiting();
    const onPageHide = () => { if (this.active) sendBeaconLeave(this.session); };
    const onBeforeUnload = event => { if (this.active && this.entered && preferences.get().general.confirmLeave) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    this.cleanups.push(() => { window.removeEventListener("pagehide", onPageHide); window.removeEventListener("beforeunload", onBeforeUnload); });
    const onOnline = () => { this.session.reconnectNow(); this.transport?.restartAll(); };
    window.addEventListener("online", onOnline);
    this.cleanups.push(() => window.removeEventListener("online", onOnline));
    void this.session.open();
  }

  showWaiting() {
    app.showView("waiting");
    document.title = `${t("waitingTitle")} · Munetios Meet`;
    const view = document.getElementById("waitingView");
    const preview = el("video", { class: "meet-waiting-video", autoplay: true, playsinline: true, muted: true, "aria-hidden": "true" });
    preview.muted = true;
    if (this.media.camTrack) preview.srcObject = new MediaStream([this.media.camTrack]);
    preview.classList.toggle("is-mirrored", preferences.get().video.mirror);
    view.replaceChildren(el("section", { class: "meet-card mu-glass liquid-glass meet-card-center meet-waiting-card" },
      this.media.camTrack ? preview : avatar(app.account?.displayName || "?", { size: 120 }),
      el("span", { class: "meet-spinner", "aria-hidden": "true" }),
      el("h1", { id: "waitingHeading", text: t("askingToJoin") }),
      el("p", { class: "mu-muted", text: this.joinResult.hostPresent ? t("waitingForHost") : t("waitingNoHost") }),
      el("p", { class: "meet-waiting-title", text: this.info.title || t("untitledMeeting") }),
      button(t("cancel"), () => void this.leave({ toHome: true }), { iconName: "close" })));
    announce(t("askingToJoin"));
  }

  onConnection(connected) {
    if (!this.active) return;
    if (!connected) {
      clearTimeout(this.lostTimer);
      this.lostTimer = setTimeout(() => {
        if (this.session.connected || !this.active) return;
        this.connectionLostShown = true;
        if (this.entered) { void sounds.play("connectionLost"); this.setBanner("reconnecting", t("reconnecting"), "sync"); announce(t("reconnecting"), true); }
      }, 2500);
    } else {
      clearTimeout(this.lostTimer);
      if (this.connectionLostShown) {
        this.connectionLostShown = false;
        void sounds.play("connectionRestored");
        this.setBanner("reconnecting", null);
        announce(t("reconnected"));
      }
    }
  }

  onEvent(event) {
    if (!this.active) return;
    switch (event.type) {
      case "snapshot": return this.onSnapshot(event);
      case "participantJoined": return this.onParticipantJoined(event.participant);
      case "participantLeft": return this.onParticipantLeft(event.pid, event.reason);
      case "participantUpdated": return this.onParticipantUpdated(event.participant);
      case "waiting": return this.onWaiting(event.list);
      case "signal": return this.transport?.onSignal(event.from, event.payload);
      case "chat": case "chatUpdated": case "pinned": this.chatEvent(event); this.panels.chat?.onEvent?.(event); return;
      case "settings": this.state.settings = event.settings; this.state.locked = event.locked; this.renderHeader(); this.renderControls(); this.panels.people?.update(); this.panels.chat?.update(); return;
      case "meeting": this.state.title = event.title; this.renderHeader(); return;
      case "role": return this.onRole(event);
      case "request": return this.onRequest(event);
      case "muted": return this.onMutedByHost(event);
      case "stopScreen": toast(t("hostStoppedShare", { name: event.by }), "info"); return void this.stopScreen();
      case "reaction": return this.showReaction(event);
      case "caption": return this.captions?.onCaption(event);
      case "activity": return this.activitiesModule().then(m => m.onActivityEvent(this, event));
      case "recording": return this.onRecording(event.recording);
      case "invitationDeclined": void sounds.play("invitationDeclined"); toast(t("invitationDeclinedBy", { name: event.name }), "info"); return;
      case "breakout": return void this.goToBreakout(event);
      case "breakoutPasses": this.breakoutPasses = event.passes; return void this.activitiesModule().then(m => m.onBreakoutPasses?.(this, event));
      case "breakoutClosed": return void this.returnFromBreakout(event);
      case "denied": return void this.finish("denied");
      case "removed": return void this.finish("removed");
      case "ended": return void this.finish("ended", event.by);
      case "left": return;
      case "sessionGone": return void this.recoverSession();
      default: return;
    }
  }

  onSnapshot(snapshot) {
    this.state.self = snapshot.self;
    if (snapshot.meeting) { this.state.title = snapshot.meeting.title; this.state.startedAt = snapshot.meeting.startedAt; this.parentCode = snapshot.meeting.parentCode; }
    if (snapshot.self.status === "waiting") { if (app.view !== "waiting") this.showWaiting(); return; }
    if (typeof snapshot.serverNow === "number") this.state.serverOffset = snapshot.serverNow - Date.now();
    const restoring = this.entered;
    const before = new Set(this.state.participants.keys());
    this.state.participants = new Map(snapshot.participants.filter(p => p.pid !== this.selfPid).map(p => [p.pid, p]));
    this.state.waiting = snapshot.waiting || [];
    this.knownWaiting = new Set(this.state.waiting.map(w => w.pid));
    this.state.chat = snapshot.chat || [];
    this.state.pinned = snapshot.pinned || [];
    this.state.settings = snapshot.settings || {};
    this.state.locked = snapshot.locked;
    const previousRecording = this.state.recording;
    this.state.recording = snapshot.recording || { status: "off" };
    this.state.activities = new Map((snapshot.activities || []).map(a => [a.id, a]));
    if (!restoring) {
      void this.enter(snapshot);
      return;
    }
    // Reconnected: reconcile quietly. No join, leave, or recording sounds for restored state.
    for (const pid of before) if (!this.state.participants.has(pid)) this.dropParticipant(pid);
    for (const pid of this.state.participants.keys()) this.transport.ensurePeer(pid);
    if (previousRecording.status !== this.state.recording.status) this.recordingChanged(previousRecording, this.state.recording, { quiet: true });
    this.renderAll();
    void this.activitiesModule().then(m => m.onSnapshot(this));
  }

  async enter(snapshot) {
    this.entered = true;
    app.showView("meeting");
    document.title = `${this.state.title || t("untitledMeeting")} · Munetios Meet`;
    this.build();
    this.transport = new MeshTransport({
      selfId: this.selfPid, rtcConfig: snapshot.rtc || this.joinResult.rtc,
      send: (to, payload) => this.session.post("/signal", { to, payload }),
    });
    const p = preferences.get();
    this.transport.setLowBandwidth(p.advanced.lowBandwidth);
    this.transport.setSendCap(p.video.sendResolution === "360" ? "medium" : "high");
    this.transport.setHardware(p.video.hardware);
    this.transport.addEventListener("remoteTrack", event => this.onRemoteTrack(event.detail));
    this.transport.addEventListener("peerClosed", event => this.clearRemote(event.detail.pid));
    this.transport.addEventListener("peerState", event => { if (event.detail.state === "failed") this.updateTile(event.detail.pid); });
    // Devices: apply join preferences quietly, then publish.
    if ((p.general.muteOnJoin || (this.state.settings.muteOnEntry && !this.isModerator)) && this.media.micTrack) this.media.setMicEnabled(false);
    if (p.general.cameraOffOnJoin && this.media.camTrack) this.media.stopCamera();
    if (p.advanced.audioOnly && this.media.camTrack) this.media.stopCamera();
    this.transport.setLocalTrack("mic", this.media.micTrack);
    this.transport.setLocalTrack("cam", this.media.camTrack);
    const onMicTrack = e => this.transport?.setLocalTrack("mic", e.detail.track);
    const onCamTrack = e => { this.transport?.setLocalTrack("cam", e.detail.track); this.updateTile(this.selfPid); this.postState({ cam: Boolean(e.detail.track) }); };
    const onScreen = e => { if (!e.detail.active) void this.stopScreen({ fromBrowser: true }); };
    const onLost = e => this.onDeviceLost(e.detail.kind);
    const onDevices = e => { if (e.detail.added?.length) toast(t("newDeviceAvailable", { name: e.detail.added[0].label || t("device") }), "info", { actions: [{ label: t("useIt"), onClick: () => void this.useNewDevice(e.detail.added[0]) }] }); };
    this.media.addEventListener("micTrack", onMicTrack);
    this.media.addEventListener("camTrack", onCamTrack);
    this.media.addEventListener("screen", onScreen);
    this.media.addEventListener("deviceLost", onLost);
    this.media.addEventListener("devices", onDevices);
    this.cleanups.push(() => {
      this.media.removeEventListener("micTrack", onMicTrack);
      this.media.removeEventListener("camTrack", onCamTrack);
      this.media.removeEventListener("screen", onScreen);
      this.media.removeEventListener("deviceLost", onLost);
      this.media.removeEventListener("devices", onDevices);
    });
    for (const pid of this.state.participants.keys()) this.transport.ensurePeer(pid);
    this.postState({ mic: this.media.micLive, cam: Boolean(this.media.camTrack), audioOnly: p.advanced.audioOnly });
    this.renderAll();
    this.startLoops();
    this.bindKeys();
    const { Captions } = await import("./captions.js");
    this.captions = new Captions(this);
    void this.activitiesModule().then(m => m.onSnapshot(this));
    void sounds.play("meetJoin");
    announce(t("joinedMeeting", { title: this.state.title || t("untitledMeeting") }));
    if (this.state.recording.status !== "off") this.recordingNotice();
    if (this.state.settings.muteOnEntry && !this.isModerator && this.media.micTrack) toast(t("mutedOnEntry"), "info");
  }

  /* ================================================================ participants */
  onParticipantJoined(participant) {
    if (participant.pid === this.selfPid) return;
    const known = this.state.participants.has(participant.pid);
    this.state.participants.set(participant.pid, participant);
    this.transport?.ensurePeer(participant.pid);
    this.renderAll();
    if (!known && this.entered) {
      if (preferences.get().notifications.participants) void sounds.play("meetUserJoin", { key: participant.pid });
      announce(t("participantJoined", { name: participant.name }));
      this.visualEvent("person_add", t("participantJoined", { name: participant.name }));
    }
  }
  onParticipantLeft(pid, reason) {
    const participant = this.state.participants.get(pid);
    if (!participant) return;
    this.dropParticipant(pid);
    this.renderAll();
    if (preferences.get().notifications.participants) void sounds.play("meetUserLeft", { key: pid });
    announce(t(reason === "removed" ? "participantRemoved" : "participantLeft", { name: participant.name }));
    this.visualEvent("person_remove", t(reason === "removed" ? "participantRemoved" : "participantLeft", { name: participant.name }));
  }
  dropParticipant(pid) {
    this.state.participants.delete(pid);
    this.transport?.removePeer(pid);
    this.clearRemote(pid);
    this.removeTile(pid);
    this.removeTile("screen:" + pid);
    if (this.pinnedPid === pid || this.pinnedPid === "screen:" + pid) this.pinnedPid = null;
  }
  onParticipantUpdated(participant) {
    if (participant.pid === this.selfPid) {
      this.state.self = { ...this.state.self, ...participant };
      this.renderControls();
      this.updateTile(this.selfPid);
      return;
    }
    const before = this.state.participants.get(participant.pid);
    if (!before) return;
    this.state.participants.set(participant.pid, participant);
    if (!before.hand && participant.hand) {
      if (preferences.get().notifications.participants) void sounds.play("handRaised", { key: participant.pid });
      toast(t("handRaisedBy", { name: participant.name }), "info", this.isModerator ? { actions: [{ label: t("lowerHand"), onClick: () => void this.hostAction("lowerHand", participant.pid) }] } : {});
      announce(t("handRaisedBy", { name: participant.name }));
    }
    if (before.screen !== participant.screen) { this.renderLayout(); if (participant.screen) announce(t("presentingNow", { name: participant.name })); }
    this.updateTile(participant.pid);
    this.panels.people?.update();
    this.renderHeader();
  }
  onWaiting(list) {
    const fresh = list.filter(w => !this.knownWaiting.has(w.pid));
    this.state.waiting = list;
    this.knownWaiting = new Set(list.map(w => w.pid));
    this.panels.people?.update();
    this.renderControls();
    if (fresh.length && this.isModerator) {
      void sounds.play("admissionRequest");
      const first = fresh[0];
      toast(fresh.length > 1 ? t("manyWantToJoin", { count: list.length }) : t("wantsToJoin", { name: first.name }), "info", {
        actions: fresh.length > 1 ? [{ label: t("view"), onClick: () => this.openPanel("people") }] : [
          { label: t("deny"), onClick: () => void this.hostAction("deny", first.pid) },
          { label: t("admit"), onClick: () => void this.hostAction("admit", first.pid) },
        ],
      });
      announce(t("wantsToJoin", { name: first.name }), true);
      desktopNotify(t("admissionTitle"), t("wantsToJoin", { name: first.name }));
    }
  }
  onRole(event) {
    const was = this.self.role;
    this.state.self = { ...this.state.self, role: event.role };
    if (event.waiting) this.state.waiting = event.waiting;
    if (was !== event.role) { toast(t(event.role === "cohost" ? "youAreCohost" : "youAreNoLongerCohost"), "info"); announce(t(event.role === "cohost" ? "youAreCohost" : "youAreNoLongerCohost")); }
    this.renderAll();
  }
  async onRequest(event) {
    const camera = event.kind === "camera";
    const ok = await confirmDialog({ title: t(camera ? "requestCameraTitle" : "requestUnmuteTitle"), message: t(camera ? "requestCameraText" : "requestUnmuteText", { name: event.by }), confirm: t(camera ? "turnOnCamera" : "unmute"), cancel: t("notNow"), iconName: camera ? "videocam" : "mic" });
    if (!ok || !this.active) return;
    if (camera) await this.toggleCam(true); else await this.toggleMic(true);
  }
  onMutedByHost(event) {
    if (this.media.micTrack && this.media.micEnabled) {
      this.media.setMicEnabled(false);
      void sounds.play("mute");
    }
    this.state.self = { ...this.state.self, mic: false };
    toast(t("mutedBy", { name: event.by }), "info");
    announce(t("mutedBy", { name: event.by }), true);
    this.renderControls();
    this.updateTile(this.selfPid);
  }
  onDeviceLost(kind) {
    if (kind === "audioinput") {
      void sounds.play("micError");
      toast(t("micDisconnected"), "warning", { actions: [{ label: t("tryAgain"), onClick: () => void this.toggleMic(true) }] });
      this.media.stopMic();
      this.postState({ mic: false });
    } else {
      void sounds.play("error");
      toast(t("camDisconnected"), "warning", { actions: [{ label: t("tryAgain"), onClick: () => void this.toggleCam(true) }] });
      this.media.stopCamera();
    }
    this.renderControls();
    this.updateTile(this.selfPid);
  }
  async useNewDevice(device) {
    const kind = this.media.devices.audioinput.some(d => d.id === device.id) ? "audio" : this.media.devices.videoinput.some(d => d.id === device.id) ? "video" : "output";
    if (kind === "audio") { preferences.set("audio", "micId", device.id); if (this.media.micTrack) { const on = this.media.micEnabled; await this.media.startMic(device.id); this.media.setMicEnabled(on); } }
    else if (kind === "video") { preferences.set("video", "cameraId", device.id); if (this.media.camTrack) await this.media.startCamera(device.id); }
    else { preferences.set("audio", "speakerId", device.id); this.applySpeaker(); }
  }

  postState(changes) {
    this.state.self = { ...this.state.self, ...changes };
    this.session.post("/state", changes).catch(error => {
      if (error.code === "screenShareRestricted" || error.code === "someoneIsPresenting") return;
      if (error.code !== "notJoined") console.warn("Couldn't update meeting state.", error.code);
    });
    this.renderControls();
    this.updateTile(this.selfPid);
  }

  /* ================================================================ remote media */
  onRemoteTrack({ pid, role, stream, live }) {
    const entry = this.remote.get(pid) || {};
    entry[role] = live ? stream : null;
    this.remote.set(pid, entry);
    if (role === "mic" || role === "screenAudio") this.playAudio(pid, role, live ? stream : null);
    else { this.renderLayout(); this.updateTile(role === "screen" ? "screen:" + pid : pid); }
  }
  playAudio(pid, role, stream) {
    const key = pid + ":" + role;
    let audio = this.audioEls.get(key);
    if (!stream) { if (audio) { audio.srcObject = null; audio.remove(); this.audioEls.delete(key); } return; }
    if (!audio) {
      audio = el("audio", { autoplay: true, "data-pid": pid, hidden: true });
      document.body.append(audio);
      this.audioEls.set(key, audio);
    }
    if (audio.srcObject !== stream) audio.srcObject = stream;
    audio.volume = this.playbackVolume(pid);
    this.applySinkTo(audio);
    audio.play().catch(() => this.showAudioUnlock());
  }
  playbackVolume(pid) { return Math.max(0, Math.min(1, (preferences.get().audio.outputVolume / 100) * (this.volumes.get(pid) ?? 1))); }
  applyVolumes() { for (const [key, audio] of this.audioEls) audio.volume = this.playbackVolume(key.split(":")[0]); }
  applySinkTo(audio) {
    const sink = preferences.get().audio.speakerId;
    if (sink && typeof audio.setSinkId === "function" && audio.sinkId !== sink) audio.setSinkId(sink).catch(() => {});
  }
  applySpeaker() { for (const audio of this.audioEls.values()) this.applySinkTo(audio); void sounds.setOutputDevice(preferences.get().audio.speakerId); }
  showAudioUnlock() {
    if (this.audioUnlockShown) return;
    this.audioUnlockShown = true;
    toast(t("clickToHear"), "info", { actions: [{ label: t("turnOnSound"), onClick: () => { this.audioUnlockShown = false; for (const audio of this.audioEls.values()) audio.play().catch(() => {}); } }] });
  }
  clearRemote(pid) {
    for (const role of ["mic", "screenAudio"]) this.playAudio(pid, role, null);
    this.remote.delete(pid);
  }

  /* ================================================================ DOM */
  build() {
    const view = document.getElementById("meetingView");
    this.header = el("header", { class: "meet-room-topbar" });
    this.mainArea = el("div", { class: "meet-main-area" });
    this.strip = el("div", { class: "meet-strip", role: "list", "aria-label": t("participants") });
    this.pager = el("div", { class: "meet-pager", hidden: true });
    this.floating = el("div", { class: "meet-floating-self", hidden: true });
    this.activityStage = el("div", { class: "meet-activity-stage mu-glass liquid-glass", hidden: true });
    this.reactionsLayer = el("div", { class: "meet-reactions", "aria-hidden": "true" });
    this.captionsLayer = el("div", { class: "meet-captions", hidden: true });
    this.banners = el("div", { class: "meet-banners" });
    this.stage = el("div", { class: "meet-stage", id: "meetStage" }, this.activityStage, this.mainArea, this.strip, this.pager, this.floating, this.reactionsLayer, this.captionsLayer, this.banners);
    this.panelHost = el("aside", { class: "meet-panel mu-glass liquid-glass", hidden: true, "aria-label": t("sidePanel") });
    this.controls = el("nav", { class: "meet-call-controls mu-glass liquid-glass", role: "toolbar", "aria-label": t("meetingControls") });
    this.shell = el("div", { class: "meet-room-shell" }, el("div", { class: "meet-room-body" }, this.stage, this.panelHost), this.header, this.controls);
    view.replaceChildren(this.shell);
    this.makeFloatingDraggable();
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const tile = entry.target;
        tile.dataset.visible = entry.isIntersecting ? "1" : "0";
        this.updateWanted(tile.dataset.key);
      }
    }, { root: this.stage, threshold: 0.05 });
    this.resizeObserver = new ResizeObserver(() => { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = requestAnimationFrame(() => this.renderLayout()); });
    this.resizeObserver.observe(this.stage);
    this.controlsObserver = new ResizeObserver(() => { cancelAnimationFrame(this.controlsFrame); this.controlsFrame = requestAnimationFrame(() => this.fitControls()); });
    this.controlsObserver.observe(this.controls);
  }
  renderAll() {
    if (!this.entered || !this.header) return;
    this.renderHeader();
    this.renderControls();
    this.renderLayout();
    for (const key of this.tiles.keys()) this.updateTile(key);
    this.panels.people?.update();
  }

  renderHeader() {
    if (!this.header) return;
    const count = this.state.participants.size + 1;
    const rec = this.state.recording;
    this.durationNode ||= el("span", { class: "meet-duration", "aria-label": t("meetingDuration") });
    this.recordingNode ||= el("span", { class: "meet-recording-pill", role: "status" });
    this.qualityNode ||= el("span", { class: "meet-quality-indicator" });
    const quality = this.quality || "good";
    this.qualityNode.replaceChildren(icon(quality === "poor" ? "signal_cellular_1_bar" : quality === "fair" ? "signal_cellular_3_bar" : quality === "disconnected" ? "signal_disconnected" : "signal_cellular_4_bar"));
    this.qualityNode.dataset.state = quality;
    this.qualityNode.setAttribute("aria-label", t("connection_" + quality));
    this.qualityNode.dataset.tooltip = t("connection_" + quality);
    this.recordingNode.hidden = rec.status === "off";
    if (rec.status !== "off") this.recordingNode.replaceChildren(el("span", { class: "meet-rec-dot", "aria-hidden": "true" }), el("span", { class: "meet-rec-text", text: rec.status === "paused" ? t("recordingPaused") : t("recording") }), el("span", { class: "meet-rec-time" }));
    const copied = this.codeCopiedUntil > Date.now();
    const copyCode = async () => {
      const ok = await copyText(absoluteLink({ code: this.code, link: `/meet/${this.code}` }));
      if (ok === false) return;
      this.codeCopiedUntil = Date.now() + 2000;
      this.renderHeader();
      setTimeout(() => this.renderHeader(), 2100);
    };
    this.header.replaceChildren(
      el("div", { class: "meet-invite-code mu-glass liquid-glass" },
        el("button", { type: "button", class: "meet-invite-code-icon", "aria-label": t("copyInviteLink"), "data-tooltip": t("copyInviteLink"), onclick: () => void copyCode() }, icon(copied ? "check" : "link")),
        el("div", { class: "meet-invite-code-text" },
          el("h1", { class: "meet-room-title", text: this.state.title || t("untitledMeeting") }),
          el("span", { class: "meet-invite-code-meta" }, el("span", { class: "meet-room-code", translate: "no", text: copied ? t("copied") : this.code }), this.durationNode)),
        el("button", { type: "button", class: "meet-security", "aria-label": t("securityInfo"), "data-tooltip": t("securityInfo"), onclick: () => this.showInfo("security") }, icon(this.state.locked ? "lock" : "shield_lock"))),
      el("div", { class: "meet-room-topbar-right mu-glass liquid-glass" },
        this.recordingNode, this.qualityNode,
        el("button", { type: "button", class: "meet-count", id: "ctlPeople", "aria-label": t("participantCount", { count }), "aria-expanded": String(this.panelName === "people"), "data-tooltip": t("participants"), onclick: () => this.togglePanel("people") },
          icon("group"), el("span", { class: "meet-count-label", text: t("participants") }), el("span", { class: "meet-count-number", text: String(count) }),
          this.isModerator && this.state.waiting.length ? el("span", { class: "meet-ctl-badge", "aria-hidden": "true", text: String(this.state.waiting.length) }) : null),
        iconButton("settings", t("settings"), () => void openSettings())));
    this.tickClock();
  }
  tickClock() {
    if (!this.durationNode) return;
    this.durationNode.textContent = formatDuration(this.serverNow() - this.state.startedAt);
    const rec = this.state.recording;
    const node = this.recordingNode?.querySelector(".meet-rec-time");
    if (node && rec.status !== "off") node.textContent = formatDuration(rec.activeMs + (rec.status === "recording" ? this.serverNow() - (rec.serverNow ?? this.serverNow()) : 0));
  }

  controlButton(id, iconName, label, onClick, { pressed, danger = false, optional = false, badge = 0, off = false } = {}) {
    const node = el("button", {
      type: "button", class: `meet-ctl${danger ? " is-danger" : ""}${off ? " is-off" : ""}${optional ? " meet-ctl-optional" : ""}`, id, "aria-label": label, "data-tooltip": label,
      "aria-pressed": pressed === undefined ? undefined : String(pressed), onclick: onClick,
    }, icon(iconName, pressed === true), badge ? el("span", { class: "meet-ctl-badge", "aria-hidden": "true", text: badge > 99 ? "99+" : String(badge) }) : null);
    return node;
  }
  renderControls() {
    if (!this.controls) return;
    const micOn = this.media.micLive || (this.pttActive && Boolean(this.media.micTrack));
    const ptt = preferences.get().audio.pushToTalk;
    const camOn = Boolean(this.media.camTrack);
    const sharing = Boolean(this.media.screenStream);
    const hand = Boolean(this.self?.hand);
    const rec = this.state.recording;
    const micLabel = ptt ? t("pushToTalkHold") : t(micOn ? "turnOffMic" : "turnOnMic");
    const mic = el("div", { class: "meet-split-ctl" },
      this.controlButton("ctlMic", micOn ? "mic" : "mic_off", micLabel, () => void this.toggleMic(), { pressed: micOn, off: !micOn }),
      iconButton("expand_less", t("audioDevices"), e => void openDeviceMenu(e.currentTarget, "audio", { onSwitch: kind => { if (kind === "speaker") this.applySpeaker(); }, extra: [{ icon: "settings", label: t("audioSettings"), action: () => void openSettings("audio") }] }), { class: "meet-ctl-chevron", "aria-haspopup": "menu" }));
    const cam = el("div", { class: "meet-split-ctl" },
      this.controlButton("ctlCam", camOn ? "videocam" : "videocam_off", t(camOn ? "turnOffCamera" : "turnOnCamera"), () => void this.toggleCam(), { pressed: camOn, off: !camOn }),
      iconButton("expand_less", t("videoDevices"), e => void openDeviceMenu(e.currentTarget, "video", { extra: [
        this.media.hasMultipleCameras() ? { icon: "flip_camera_android", label: t("switchCamera"), action: () => void this.media.flipCamera().catch(() => toast(t("errCamFailed"), "error")) } : null,
        { icon: "background_replace", label: t("backgroundEffects"), action: () => void import("./effects-ui.js").then(m => m.showEffectsDialog()) },
        { icon: "settings", label: t("videoSettings"), action: () => void openSettings("video") }] }), { class: "meet-ctl-chevron", "aria-haspopup": "menu" }));
    const screenBlocked = this.state.settings.screenShare === "hosts" && !this.isModerator;
    this.controls.replaceChildren(
      mic, cam,
      screenShareSupported() ? this.controlButton("ctlShare", sharing ? "stop_screen_share" : "screen_share", t(sharing ? "stopPresenting" : screenBlocked ? "shareRestricted" : "presentScreen"), () => void (sharing ? this.stopScreen() : this.startScreen()), { pressed: sharing, optional: true }) : null,
      this.controlButton("ctlChat", "chat", t("chat"), () => this.togglePanel("chat"), { pressed: this.panelName === "chat", badge: this.unread }),
      this.controlButton("ctlActivities", "extension", t("activities"), () => this.togglePanel("activities"), { pressed: this.panelName === "activities", optional: true, badge: this.state.activities.size }),
      this.controlButton("ctlReact", hand ? "front_hand" : "favorite", t("reactionsAndHand"), e => this.reactionMenu(e.currentTarget), { pressed: hand || Boolean(this.reactionsPicker), optional: true }),
      this.controlButton("ctlRecord", rec.status === "off" ? "fiber_manual_record" : "stop_circle", rec.status === "off" ? t("record") : t("recordingOptions"), e => void this.recordingAction(e.currentTarget), { pressed: rec.status !== "off", optional: true }),
      this.controlButton("ctlMore", "more_vert", t("moreOptions"), e => this.moreMenu(e.currentTarget)),
      this.controlButton("ctlLeave", "call_end", t("leaveMeeting"), e => void this.leaveAction(e.currentTarget), { danger: true }));
    this.fitControls();
    if (sharing) this.setBanner("presenting", t("youArePresenting"), "present_to_all", [button(t("stopPresenting"), () => void this.stopScreen(), { danger: true })]);
    else this.setBanner("presenting", null);
  }
  // The control pill never scrolls or overflows: on narrow screens lower-priority buttons move
  // into the More menu one by one. Microphone, camera, chat, More, and Leave always stay.
  fitControls() {
    const bar = this.controls;
    if (!bar || !bar.isConnected) return;
    const order = ["ctlRecord", "ctlActivities", "ctlShare", "ctlReact"].map(id => document.getElementById(id)).filter(Boolean);
    order.forEach(node => node.classList.remove("is-overflow"));
    bar.querySelectorAll(".meet-ctl-chevron").forEach(node => node.classList.remove("is-overflow"));
    const overlaps = () => bar.scrollWidth > bar.clientWidth + 1 || bar.getBoundingClientRect().width > document.documentElement.clientWidth - 16;
    for (const node of order) { if (!overlaps()) break; node.classList.add("is-overflow"); }
    if (overlaps()) bar.querySelectorAll(".meet-ctl-chevron").forEach(node => node.classList.add("is-overflow"));
  }
  setBanner(id, text, iconName = "info", actions = []) {
    if (!this.banners) return;
    let node = this.banners.querySelector(`[data-banner="${id}"]`);
    if (!text) { node?.remove(); return; }
    if (!node) { node = el("div", { class: "meet-banner meet-stage-banner mu-glass", "data-banner": id, role: "status" }); this.banners.append(node); }
    node.replaceChildren(icon(iconName), el("span", { text }), ...actions);
  }

  /* ---------------------------------------------------------------- tiles */
  tileFor(key) {
    let tile = this.tiles.get(key);
    if (tile) return tile;
    const screen = key.startsWith("screen:");
    const pid = screen ? key.slice(7) : key;
    const video = el("video", { class: "meet-tile-video", autoplay: true, playsinline: true, muted: true });
    video.muted = true;
    const root = el("div", { class: "meet-tile" + (screen ? " is-screen" : ""), role: "listitem", tabindex: "0", "data-key": key, "data-pid": pid },
      video,
      el("div", { class: "meet-tile-avatar" }),
      el("div", { class: "meet-tile-badges" }),
      el("div", { class: "meet-tile-footer" }, el("span", { class: "meet-tile-mic" }), el("span", { class: "meet-tile-name" }), el("span", { class: "meet-tile-quality" })),
      iconButton("more_vert", t("participantOptions"), event => { event.stopPropagation(); this.tileMenu(event.currentTarget, key); }, { class: "meet-tile-menu mu-icon-btn-soft", "aria-haspopup": "menu" }));
    root.addEventListener("dblclick", () => this.togglePin(key));
    root.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === root) this.togglePin(key); if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && event.target === root) { event.preventDefault(); this.tileMenu(root.querySelector(".meet-tile-menu"), key); } });
    root.addEventListener("contextmenu", event => { event.preventDefault(); this.tileMenu(root.querySelector(".meet-tile-menu"), key); });
    if (pid === this.selfPid && !screen) {
      root.append(el("button", { type: "button", class: "meet-camera-actions-trigger mu-glass liquid-glass", "aria-haspopup": "menu", onclick: event => { event.stopPropagation(); this.cameraActions(event.currentTarget); } }, icon("video_settings"), el("span", { text: t("cameraActions") })));
    }
    tile = { key, pid, screen, root, video, avatarSrc: null };
    this.tiles.set(key, tile);
    this.observer?.observe(root);
    this.updateTile(key);
    return tile;
  }
  cameraActions(anchor) {
    menu(anchor, [
      { icon: "background_replace", label: t("backgroundEffects"), action: () => void import("./effects-ui.js").then(m => m.showEffectsDialog()) },
      { icon: "closed_caption", label: t("liveCaptions"), checked: Boolean(this.captionsView), action: () => void this.toggleCaptions() },
      this.media.hasMultipleCameras() ? { icon: "flip_camera_android", label: t("switchCamera"), action: () => void this.media.flipCamera().catch(() => toast(t("errCamFailed"), "error")) } : null,
      { icon: "settings", label: t("videoSettings"), action: () => void openSettings("video") },
    ].filter(Boolean), { label: t("cameraActions") });
  }
  removeTile(key) {
    const tile = this.tiles.get(key);
    if (!tile) return;
    this.observer?.unobserve(tile.root);
    tile.video.srcObject = null;
    if (tile.avatarSrc) URL.revokeObjectURL(tile.avatarSrc);
    tile.root.remove();
    this.tiles.delete(key);
  }
  streamFor(key) {
    if (key === this.selfPid) return this.media.camTrack ? new MediaStream([this.media.camTrack]) : null;
    if (key === "screen:" + this.selfPid) return this.media.screenVideo ? new MediaStream([this.media.screenVideo]) : null;
    if (key.startsWith("screen:")) return this.remote.get(key.slice(7))?.screen || null;
    const p = this.state.participants.get(key);
    return p?.cam ? this.remote.get(key)?.cam || null : null;
  }
  updateTile(key) {
    const tile = this.tiles.get(key);
    if (!tile) return;
    const p = this.participant(tile.pid);
    if (!p) return;
    const self = tile.pid === this.selfPid;
    const stream = this.streamFor(key);
    const track = stream?.getVideoTracks()[0] || null;
    const current = tile.video.srcObject?.getVideoTracks?.()[0] || null;
    if (track !== current) {
      tile.video.srcObject = stream;
      if (stream) tile.video.play().catch(() => {});
    }
    tile.root.classList.toggle("has-video", Boolean(track));
    tile.root.classList.toggle("is-self", self);
    tile.root.classList.toggle("is-mirrored", self && !tile.screen && preferences.get().video.mirror && preferences.get().video.facingMode !== "environment");
    tile.root.classList.toggle("is-pinned", this.pinnedPid === key);
    tile.root.classList.toggle("is-speaking", !tile.screen && this.isSpeaking(tile.pid));
    tile.root.classList.toggle("is-disconnected", !self && p.connected === false);
    const name = tile.screen ? t("presentationBy", { name: self ? t("you") : p.name }) : self ? t("youName", { name: p.name }) : p.name;
    tile.root.setAttribute("aria-label", `${name}${!tile.screen && !p.mic ? ", " + t("muted") : ""}${p.hand ? ", " + t("handRaised") : ""}`);
    tile.root.querySelector(".meet-tile-name").textContent = name;
    const mic = tile.root.querySelector(".meet-tile-mic");
    mic.replaceChildren(tile.screen ? icon(p.screenAudio ? "volume_up" : "present_to_all") : icon(p.mic ? "mic" : "mic_off"));
    mic.classList.toggle("is-muted", !tile.screen && !p.mic);
    const quality = self ? this.quality : this.peerQuality(tile.pid);
    const q = tile.root.querySelector(".meet-tile-quality");
    q.hidden = !quality || quality === "excellent" || quality === "good";
    if (!q.hidden) { q.replaceChildren(icon(quality === "poor" ? "signal_cellular_1_bar" : quality === "disconnected" ? "signal_disconnected" : "signal_cellular_3_bar")); q.setAttribute("aria-label", t("connection_" + quality)); q.dataset.tooltip = t("connection_" + quality); }
    const badges = tile.root.querySelector(".meet-tile-badges");
    badges.replaceChildren(
      !tile.screen && p.role === "host" ? el("span", { class: "meet-badge", text: t("host") }) : null,
      !tile.screen && p.role === "cohost" ? el("span", { class: "meet-badge", text: t("cohost") }) : null,
      !tile.screen && p.hand ? el("span", { class: "meet-badge is-hand", "aria-label": t("handRaised") }, icon("front_hand", true)) : null,
      !tile.screen && p.screen ? el("span", { class: "meet-badge", "aria-label": t("presenting") }, icon("present_to_all")) : null,
      !self && p.connected === false ? el("span", { class: "meet-badge is-warning", text: t("reconnectingShort") }) : null,
      this.pinnedPid === key ? el("span", { class: "meet-badge", "aria-label": t("pinned") }, icon("push_pin", true)) : null);
    const avatarHost = tile.root.querySelector(".meet-tile-avatar");
    if (!avatarHost.firstChild || avatarHost.dataset.name !== p.name) {
      avatarHost.dataset.name = p.name;
      const ownPicture = self && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(app.account?.picture || "") ? app.account.picture : null;
      avatarHost.replaceChildren(avatar(p.name, { size: 96, src: self ? ownPicture : tile.avatarSrc }));
      if (!self && p.hasPicture && !tile.avatarSrc) {
        this.session.pictureUrl(tile.pid).then(url => { if (!this.tiles.has(key)) { URL.revokeObjectURL(url); return; } tile.avatarSrc = url; avatarHost.replaceChildren(avatar(p.name, { size: 96, src: url })); }).catch(() => {});
      }
    }
  }
  peerQuality(pid) {
    const stats = this.peerStats.get(pid);
    const reported = this.state.participants.get(pid)?.quality;
    const local = stats ? gradeQuality(stats) : null;
    const rank = { excellent: 0, good: 1, fair: 2, poor: 3, disconnected: 4 };
    return [local, reported].filter(Boolean).sort((a, b) => rank[b] - rank[a])[0] || null;
  }
  isSpeaking(pid) { return (this.levels.get(pid) || 0) > (pid === this.selfPid ? 0.08 : 0.03); }

  /* ---------------------------------------------------------------- layout */
  effectiveLayout() {
    const presenting = this.presentationKeys().length > 0;
    const activity = this.activityStage && !this.activityStage.hidden;
    if (activity) return "presentation";
    if (this.layout !== "auto") return this.layout === "presentation" && !presenting ? "speaker" : this.layout;
    if (presenting) return "presentation";
    if (this.pinnedPid) return "spotlight";
    if (this.state.participants.size === 1) return "speaker";
    return "grid";
  }
  presentationKeys() {
    const keys = [];
    if (this.media.screenStream) keys.push("screen:" + this.selfPid);
    for (const p of this.state.participants.values()) if (p.screen) keys.push("screen:" + p.pid);
    return keys;
  }
  cameraKeys() {
    const p = preferences.get().appearance;
    const keys = [];
    for (const participant of this.state.participants.values()) {
      if (p.hideNoVideo && !participant.cam && participant.pid !== this.activeSpeaker && this.pinnedPid !== participant.pid) continue;
      keys.push(participant.pid);
    }
    return keys;
  }
  renderLayout() {
    if (!this.stage) return;
    const layout = this.effectiveLayout();
    const prefs = preferences.get().appearance;
    this.stage.dataset.layout = layout;
    const selfKey = this.selfPid;
    const cameras = this.cameraKeys();
    const screens = this.presentationKeys();
    const floatingSelf = !prefs.hideSelf && (layout !== "grid" || this.state.participants.size === 1) && !(layout === "spotlight" && this.pinnedPid === selfKey);
    let main = [], strip = [];
    const pick = () => this.pinnedPid && (this.tiles.has(this.pinnedPid) || this.participant(this.pinnedPid.replace(/^screen:/, ""))) ? this.pinnedPid : this.activeSpeaker && this.activeSpeaker !== selfKey && this.state.participants.has(this.activeSpeaker) ? this.activeSpeaker : cameras[0] || selfKey;
    switch (layout) {
      case "grid": {
        const all = [...screens, ...cameras];
        if (!prefs.hideSelf && !floatingSelf) all.push(selfKey);
        const capacity = this.gridCapacity();
        const pages = Math.max(1, Math.ceil(all.length / capacity));
        this.page = Math.min(this.page, pages - 1);
        main = all.slice(this.page * capacity, (this.page + 1) * capacity);
        this.renderPager(pages);
        break;
      }
      case "speaker": case "sidebar": {
        const focus = pick();
        main = [focus];
        strip = [...screens, ...cameras].filter(k => k !== focus);
        this.renderPager(1);
        break;
      }
      case "spotlight": {
        main = [pick()];
        this.renderPager(1);
        break;
      }
      case "presentation": {
        const focus = this.pinnedPid && screens.includes(this.pinnedPid) ? this.pinnedPid : screens[0];
        main = focus && !(this.activityStage && !this.activityStage.hidden) ? [focus] : [];
        strip = [...screens.filter(k => k !== focus), ...cameras];
        this.renderPager(1);
        break;
      }
      default: break;
    }
    if (floatingSelf) main = main.filter(k => k !== selfKey);
    strip = strip.filter(k => k !== selfKey && !main.includes(k));
    if (!main.length && !(this.activityStage && !this.activityStage.hidden)) main = floatingSelf ? [] : [selfKey];
    // Remove tiles that aren't shown anywhere.
    const shown = new Set([...main, ...strip, ...(floatingSelf ? [selfKey] : [])]);
    for (const key of [...this.tiles.keys()]) if (!shown.has(key)) {
      const stillExists = key.startsWith("screen:") ? screens.includes(key) : key === selfKey || this.state.participants.has(key);
      if (!stillExists) this.removeTile(key); else this.tiles.get(key).root.remove();
    }
    this.mainArea.dataset.count = String(main.length);
    this.mainArea.replaceChildren(...main.map(k => this.tileFor(k).root));
    this.strip.hidden = !strip.length;
    this.strip.replaceChildren(...strip.map(k => this.tileFor(k).root));
    this.floating.hidden = !floatingSelf;
    if (floatingSelf) this.floating.replaceChildren(this.tileFor(selfKey).root);
    else this.floating.replaceChildren();
    if (!main.length && !floatingSelf && this.state.participants.size === 0) this.mainArea.replaceChildren(el("div", { class: "meet-alone mu-glass" }, icon("person"), el("p", { text: t("aloneInMeeting") }), button(t("invitePeople"), () => this.invite(), { iconName: "person_add" })));
    else if (this.state.participants.size === 0 && floatingSelf && !main.length) this.mainArea.replaceChildren(el("div", { class: "meet-alone mu-glass" }, icon("group_add"), el("p", { text: t("aloneInMeeting") }), button(t("invitePeople"), () => this.invite(), { iconName: "person_add" }), button(t("copyLink"), () => void copyText(absoluteLink({ code: this.code, link: `/meet/${this.code}` })), { iconName: "content_copy" })));
    for (const tile of this.tiles.values()) {
      tile.root.dataset.area = main.includes(tile.key) ? "main" : strip.includes(tile.key) ? "strip" : "floating";
      this.updateWanted(tile.key);
      if (tile.video.srcObject && tile.video.paused) tile.video.play().catch(() => {});
    }
  }
  gridCapacity() {
    const rect = this.mainArea.getBoundingClientRect();
    const min = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--meet-tile-min")) || 280;
    const cols = Math.max(1, Math.floor((rect.width + 12) / (Math.min(min, rect.width) + 12)));
    const rows = Math.max(1, Math.floor((rect.height + 12) / ((Math.min(min, rect.width) * 9) / 16 + 12)));
    return Math.max(1, cols * rows);
  }
  renderPager(pages) {
    this.pager.hidden = pages <= 1;
    if (pages <= 1) { this.pager.replaceChildren(); return; }
    this.pager.replaceChildren(
      iconButton("chevron_left", t("previousPage"), () => { this.page = Math.max(0, this.page - 1); this.renderLayout(); }, { disabled: this.page === 0 }),
      el("span", { text: t("pageOf", { page: this.page + 1, pages }) }),
      iconButton("chevron_right", t("nextPage"), () => { this.page = Math.min(pages - 1, this.page + 1); this.renderLayout(); }, { disabled: this.page >= pages - 1 }));
  }
  // Tells each sender what we need: nothing for hidden tiles, a small stream for small tiles.
  updateWanted(key) {
    if (!this.transport || !key || key === this.selfPid || key.startsWith("screen:")) return;
    const tile = this.tiles.get(key);
    const receive = preferences.get().video.receiveResolution;
    let profile = "off";
    if (tile && tile.root.isConnected && tile.root.dataset.visible !== "0" && document.visibilityState === "visible") {
      const width = tile.root.getBoundingClientRect().width;
      profile = receive === "low" ? "low" : width > 640 ? "high" : width > 320 ? "medium" : "low";
      if (receive === "medium" && profile === "high") profile = "medium";
    }
    this.transport.setWanted(key, profile);
  }
  togglePin(key) {
    this.pinnedPid = this.pinnedPid === key ? null : key;
    announce(this.pinnedPid ? t("pinnedName", { name: this.nameOf(key.replace(/^screen:/, "")) }) : t("unpinned"));
    this.renderLayout();
    for (const k of this.tiles.keys()) this.updateTile(k);
  }
  setLayout(layout) {
    this.layout = LAYOUTS.includes(layout) ? layout : "auto";
    preferences.set("appearance", "layout", this.layout);
    this.renderLayout();
    announce(t("layoutChanged", { layout: t("layout_" + this.layout) }));
  }
  makeFloatingDraggable() {
    let start = null;
    this.floating.addEventListener("pointerdown", event => {
      if (event.target.closest("button")) return;
      start = { x: event.clientX, y: event.clientY, left: this.floating.offsetLeft, top: this.floating.offsetTop };
      this.floating.setPointerCapture(event.pointerId);
    });
    this.floating.addEventListener("pointermove", event => {
      if (!start) return;
      const stage = this.stage.getBoundingClientRect();
      const left = Math.max(8, Math.min(stage.width - this.floating.offsetWidth - 8, start.left + event.clientX - start.x));
      const top = Math.max(8, Math.min(stage.height - this.floating.offsetHeight - 8, start.top + event.clientY - start.y));
      Object.assign(this.floating.style, { left: left + "px", top: top + "px", right: "auto", bottom: "auto" });
    });
    this.floating.addEventListener("pointerup", () => { start = null; });
  }

  tileMenu(anchor, key) {
    const screen = key.startsWith("screen:");
    const pid = screen ? key.slice(7) : key;
    const p = this.participant(pid);
    if (!p) return;
    const self = pid === this.selfPid;
    const tile = this.tiles.get(key);
    const outranks = this.isModerator && !self && p.role !== "host" && !(p.role === "cohost" && !this.isHost);
    menu(anchor, [
      { icon: this.pinnedPid === key ? "keep_off" : "push_pin", label: t(this.pinnedPid === key ? "unpin" : "pin"), action: () => this.togglePin(key) },
      { icon: "fullscreen", label: t("fullscreenTile"), action: () => void tile?.root.requestFullscreen?.().catch(() => toast(t("errFullscreen"), "error")) },
      document.pictureInPictureEnabled && tile?.video.srcObject ? { icon: "picture_in_picture_alt", label: t("pictureInPicture"), action: () => void tile.video.requestPictureInPicture().catch(() => toast(t("errPip"), "error")) } : null,
      !self && !screen ? { icon: "volume_up", label: t("adjustVolume"), action: () => this.volumeDialog(pid) } : null,
      !self && !screen && (this.state.settings.privateChat || this.isModerator || p.role !== "participant") ? { icon: "chat", label: t("sendPrivateMessage"), action: () => this.openPanel("chat", { to: pid }) } : null,
      outranks && !screen ? "sep" : null,
      outranks && !screen && p.mic ? { icon: "mic_off", label: t("muteParticipant"), action: () => void this.hostAction("mute", pid) } : null,
      this.isModerator && !self && !screen && !p.mic ? { icon: "mic", label: t("askToUnmute"), action: () => void this.hostAction("askUnmute", pid) } : null,
      this.isModerator && !self && !screen && !p.cam ? { icon: "videocam", label: t("askToTurnOnCamera"), action: () => void this.hostAction("askCamera", pid) } : null,
      outranks && p.screen ? { icon: "stop_screen_share", label: t("stopTheirPresentation"), action: () => void this.hostAction("stopScreen", pid) } : null,
      this.isModerator && p.hand && !self ? { icon: "front_hand", label: t("lowerHand"), action: () => void this.hostAction("lowerHand", pid) } : null,
      this.isHost && !self && !screen && p.role === "participant" && p.signedIn ? { icon: "shield_person", label: t("makeCohost"), action: () => void this.hostAction("cohost", pid) } : null,
      this.isHost && !self && !screen && p.role === "cohost" ? { icon: "remove_moderator", label: t("removeCohost"), action: () => void this.hostAction("uncohost", pid) } : null,
      outranks && !screen ? { icon: "person_remove", label: t("removeFromMeeting"), danger: true, action: () => void this.removeParticipant(pid) } : null,
      app.signedIn && !self && !screen && p.signedIn ? { icon: "block", label: t("blockPerson"), danger: true, action: () => void this.blockParticipant(pid) } : null,
    ].filter(Boolean), { label: t("optionsFor", { name: p.name }) });
  }
  volumeDialog(pid) {
    const d = dialog({
      title: t("volumeFor", { name: this.nameOf(pid) }), iconName: "volume_up", size: "sm",
      content: [slider(t("volume"), { min: 0, max: 100 }, Math.round((this.volumes.get(pid) ?? 1) * 100), value => { this.volumes.set(pid, value / 100); this.applyVolumes(); }, v => `${v}%`), el("p", { class: "mu-muted", text: t("volumeLocalOnly") })],
      actions: [button(t("done"), () => d.close(), { primary: true })],
    });
  }
  async removeParticipant(pid) {
    const ok = await confirmDialog({ title: t("removeTitle", { name: this.nameOf(pid) }), message: t("removeText"), confirm: t("remove"), danger: true, iconName: "person_remove" });
    if (ok) await this.hostAction("remove", pid);
  }
  async blockParticipant(pid) {
    const ok = await confirmDialog({ title: t("blockTitle", { name: this.nameOf(pid) }), message: t("blockText"), confirm: t("block"), danger: true, iconName: "block" });
    if (!ok) return;
    try { const { api } = await import("./api.js"); await api.block({ code: this.code, pid }); toast(t("blocked"), "success"); }
    catch (error) { this.errorToast(error, "errBlock"); }
  }

  async hostAction(action, pid, value) {
    try { await this.session.post("/host", { action, pid, value }); return true; }
    catch (error) { this.errorToast(error, "errHostAction"); return false; }
  }
  errorToast(error, fallback) {
    const map = { notAllowed: "errNotAllowed", rateLimited: "errRateLimited", offline: "errOffline", network: "errServer", gone: "errParticipantGone", chatRestricted: "errChatRestricted", reactionsRestricted: "errReactionsRestricted", activitiesRestricted: "errActivitiesRestricted", recordingRestricted: "errRecordingRestricted", screenShareRestricted: "errShareRestricted", privateChatRestricted: "errPrivateChatRestricted", guestCannotCohost: "errGuestCohost", tooLarge: "errTooLarge", fileTypeNotAllowed: "errFileType", alreadyRecording: "errAlreadyRecording" };
    toast(t(map[error?.code] || fallback, { name: error?.data?.by || error?.data?.name || "" }), "error");
  }

  /* ================================================================ controls */
  async toggleMic(force) {
    const on = force ?? !this.media.micLive;
    await setMic(on, { onChange: value => { this.postState({ mic: value }); } });
  }
  async toggleCam(force) {
    const on = force ?? !this.media.camTrack;
    await setCam(on, { onChange: value => { this.postState({ cam: value }); this.updateTile(this.selfPid); this.renderLayout(); } });
  }
  async startScreen() {
    if (this.state.settings.screenShare === "hosts" && !this.isModerator) { void sounds.play("screenShareDenied"); toast(t("errShareRestricted"), "error"); return; }
    let stream;
    try { stream = await this.media.startScreen({ audio: true, quality: preferences.get().advanced.lowBandwidth ? "detail" : this.screenQuality || "detail" }); }
    catch (error) {
      const systemDenied = error?.name === "NotAllowedError" && /system/i.test(error.message || "");
      if (systemDenied || error?.name === "SecurityError" || (error?.name !== "NotAllowedError" && error?.name !== "AbortError")) {
        void sounds.play("screenShareDenied");
        toast(t(systemDenied || error?.name === "SecurityError" ? "errShareDenied" : "errShareFailed"), "error");
      }
      return;
    }
    try {
      await this.session.post("/state", { screen: true, screenAudio: Boolean(stream.getAudioTracks()[0]) });
    } catch (error) {
      this.media.stopScreen(false);
      void sounds.play("screenShareDenied");
      toast(error.code === "someoneIsPresenting" ? t("errSomeoneIsPresenting", { name: error.data?.name || t("someone") }) : t(error.code === "screenShareRestricted" ? "errShareRestricted" : "errShareFailed"), "error");
      return;
    }
    this.state.self = { ...this.state.self, screen: true };
    this.transport.setLocalTrack("screen", this.media.screenVideo);
    this.transport.setLocalTrack("screenAudio", this.media.screenAudio);
    void sounds.play("screenShareStart");
    announce(t("youArePresenting"));
    this.renderControls();
    this.renderLayout();
  }
  async stopScreen({ fromBrowser = false } = {}) {
    const wasSharing = Boolean(this.state.self?.screen) || Boolean(this.media.screenStream);
    if (!wasSharing) return;
    if (!fromBrowser) this.media.stopScreen(false);
    this.transport?.setLocalTrack("screen", null);
    this.transport?.setLocalTrack("screenAudio", null);
    this.state.self = { ...this.state.self, screen: false };
    this.session.post("/state", { screen: false }).catch(() => {});
    void sounds.play("screenShareStop");
    announce(t("presentationStopped"));
    this.removeTile("screen:" + this.selfPid);
    this.renderControls();
    this.renderLayout();
  }
  toggleHand() {
    const raise = !this.self?.hand;
    this.session.post("/state", { hand: raise }).then(() => announce(t(raise ? "handRaisedSelf" : "handLoweredSelf"))).catch(error => this.errorToast(error, "errGeneric"));
  }
  reactionMenu() {
    if (this.reactionsPicker) { this.closeReactions(); return; }
    const allowed = this.state.settings.reactions !== false || this.isModerator;
    const hand = Boolean(this.self?.hand);
    const close = iconButton("close", t("close"), () => this.closeReactions());
    const picker = el("aside", { class: "meet-status-picker mu-glass liquid-glass", role: "dialog", "aria-label": t("reactionsAndHand") },
      el("header", {}, el("h2", { text: t("reactionsAndHand") }), close),
      el("button", { type: "button", class: "meet-status-hand" + (hand ? " is-active" : ""), "aria-pressed": String(hand), onclick: () => { this.toggleHand(); this.closeReactions(); } }, icon("front_hand", hand), el("span", { text: t(hand ? "lowerYourHand" : "raiseHand") })),
      allowed
        ? el("div", { class: "meet-status-emoji-grid", role: "group", "aria-label": t("sendReaction") }, Object.entries(REACTION_ICONS).map(([kind, iconName]) => el("button", {
            type: "button", "aria-label": t("reaction_" + kind), "data-tooltip": t("reaction_" + kind),
            onclick: () => this.session.post("/reaction", { kind }).catch(error => this.errorToast(error, "errGeneric")),
          }, icon(iconName, true))))
        : el("p", { class: "mu-muted", text: t("errReactionsRestricted") }));
    picker.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); this.closeReactions(); } });
    this.reactionsPicker = picker;
    this.shell.append(picker);
    this.renderControls();
    picker.querySelector(".meet-status-hand").focus();
  }
  closeReactions() {
    if (!this.reactionsPicker) return;
    this.reactionsPicker.remove();
    this.reactionsPicker = null;
    this.renderControls();
    document.getElementById("ctlReact")?.focus();
  }
  showReaction(event) {
    if (!this.reactionsLayer) return;
    const reduce = document.documentElement.dataset.meetMotion === "reduced";
    const node = el("div", { class: "meet-reaction" + (reduce ? " is-static" : ""), style: { "--x": `${10 + Math.random() * 70}%` } }, el("span", { class: "meet-reaction-icon" }, icon(REACTION_ICONS[event.kind] || "favorite", true)), el("span", { class: "meet-reaction-name", text: event.pid === this.selfPid ? t("you") : event.name }));
    this.reactionsLayer.append(node);
    setTimeout(() => node.remove(), reduce ? 2600 : 4200);
    if (preferences.get().accessibility.announcements) announce(t("reactedWith", { name: event.pid === this.selfPid ? t("you") : event.name, reaction: t("reaction_" + event.kind) }));
  }
  async toggleCaptions() {
    if (!this.captions) return;
    this.captionsView = !this.captionsView;
    this.captionsLayer.hidden = !this.captionsView;
    if (this.captionsView) await this.captions.enable();
    else this.captions.disable();
    this.renderControls();
  }
  activitiesModule() { this.activitiesPromise ||= import("./activities-ui.js"); return this.activitiesPromise; }

  togglePanel(name) { if (this.panelName === name) this.closePanel(); else this.openPanel(name); }
  async openPanel(name, options = {}) {
    if (this.panelName && this.panelName !== name) this.panels[this.panelName]?.hide?.();
    this.panelName = name;
    if (!this.panels[name]) {
      const loaders = { chat: () => import("./chat.js").then(m => m.createChatPanel(this)), people: () => import("./people.js").then(m => m.createPeoplePanel(this)), activities: () => this.activitiesModule().then(m => m.createActivitiesPanel(this)) };
      this.panels[name] = await loaders[name]();
    }
    const panel = this.panels[name];
    this.panelHost.replaceChildren(panel.node);
    this.panelHost.hidden = false;
    this.shell.dataset.panel = name;
    panel.show?.(options);
    if (name === "chat") { this.unread = 0; }
    this.renderHeader();
    this.renderControls();
    this.renderLayout();
  }
  closePanel() {
    const name = this.panelName;
    this.panels[name]?.hide?.();
    this.panelName = null;
    this.panelHost.hidden = true;
    this.shell.dataset.panel = "";
    this.renderHeader();
    this.renderControls();
    this.renderLayout();
    document.getElementById(name === "chat" ? "ctlChat" : name === "people" ? "ctlPeople" : "ctlActivities")?.focus();
  }
  chatEvent(event) {
    // Chat arrives even while the chat panel was never opened.
    if (event.type === "chat") {
      this.state.chat.push(event.message);
      if (event.message.from !== this.selfPid) this.onIncomingChat(event.message);
    } else if (event.type === "chatUpdated") {
      const index = this.state.chat.findIndex(m => m.id === event.message.id);
      if (index >= 0) this.state.chat[index] = event.message;
    } else if (event.type === "pinned") this.state.pinned = event.pinned;
  }
  onIncomingChat(message) {
    const open = this.panelName === "chat" && document.visibilityState === "visible";
    if (!open) { this.unread++; this.renderControls(); }
    const mentioned = message.mentions?.includes(this.selfPid);
    if (!open || mentioned) {
      if (preferences.get().notifications.chat) void sounds.play("chatMessage");
      const text = message.announcement ? t("announcementFrom", { name: message.name }) : message.to ? t("privateMessageFrom", { name: message.name }) : mentioned ? t("mentionedBy", { name: message.name }) : t("messageFrom", { name: message.name });
      if (!open) toast(`${text}: ${(message.text || t("attachment")).slice(0, 120)}`, "info", { actions: [{ label: t("open"), onClick: () => this.openPanel("chat") }] });
      desktopNotify(text, (message.text || "").slice(0, 160));
    }
    if (preferences.get().accessibility.announcements) announce(`${message.name}: ${(message.text || t("attachment")).slice(0, 200)}`);
  }

  moreMenu(anchor) {
    const p = preferences.get();
    const hidden = id => { const node = document.getElementById(id); return !node || node.offsetParent === null; };
    menu(anchor, [
      hidden("ctlShare") && screenShareSupported() ? { icon: "present_to_all", label: t(this.media.screenStream ? "stopPresenting" : "presentScreen"), action: () => void (this.media.screenStream ? this.stopScreen() : this.startScreen()) } : null,
      hidden("ctlReact") ? { icon: "favorite", label: t("reactionsAndHand"), action: () => this.reactionMenu() } : null,
      { icon: "front_hand", label: t(this.self?.hand ? "lowerYourHand" : "raiseHand"), action: () => this.toggleHand() },
      { icon: "closed_caption", label: t(this.captionsView ? "turnOffCaptions" : "turnOnCaptions"), action: () => void this.toggleCaptions() },
      hidden("ctlActivities") ? { icon: "interests", label: t("activities"), action: () => this.openPanel("activities") } : null,
      hidden("ctlRecord") ? { icon: "radio_button_checked", label: this.state.recording.status === "off" ? t("record") : t("recordingOptions"), action: () => void this.recordingAction(anchor) } : null,
      { icon: "info", label: t("meetingInfo"), action: () => this.showInfo() },
      { icon: "dashboard", label: t("changeLayout"), action: () => this.layoutDialog() },
      { icon: document.fullscreenElement ? "fullscreen_exit" : "fullscreen", label: t(document.fullscreenElement ? "exitFullscreen" : "fullscreen"), action: () => void this.toggleFullscreen() },
      { icon: "background_replace", label: t("backgroundEffects"), action: () => void import("./effects-ui.js").then(m => m.showEffectsDialog()) },
      { icon: "network_check", label: t("lowBandwidthMode"), checked: p.advanced.lowBandwidth, action: () => { preferences.set("advanced", "lowBandwidth", !p.advanced.lowBandwidth); this.transport.setLowBandwidth(!p.advanced.lowBandwidth); toast(t(!p.advanced.lowBandwidth ? "lowBandwidthOn" : "lowBandwidthOff"), "info"); } },
      { icon: "headphones", label: t("audioOnlyMode"), checked: p.advanced.audioOnly, action: () => void this.setAudioOnly(!p.advanced.audioOnly) },
      this.isModerator ? "sep" : null,
      this.isModerator ? { icon: "admin_panel_settings", label: t("hostControls"), action: () => this.hostControls() } : null,
      this.isModerator ? { icon: "person_add", label: t("invitePeople"), action: () => this.invite() } : null,
      "sep",
      { icon: "monitoring", label: t("connectionStats"), action: () => void import("./diagnostics.js").then(m => m.showStats(this)) },
      { icon: "keyboard", label: t("keyboardShortcuts"), action: () => openHelp() },
      { icon: "settings", label: t("settings"), action: () => void openSettings() },
    ].filter(Boolean), { label: t("moreOptions") });
  }
  async setAudioOnly(on) {
    preferences.set("advanced", "audioOnly", on);
    if (on && this.media.camTrack) await this.toggleCam(false);
    for (const pid of this.state.participants.keys()) this.transport.setWanted(pid, on ? "off" : "low");
    if (!on) for (const key of this.tiles.keys()) this.updateWanted(key);
    this.postState({ audioOnly: on });
    toast(t(on ? "audioOnlyOn" : "audioOnlyOff"), "info");
  }
  layoutDialog() {
    const p = preferences.get().appearance;
    const d = dialog({
      title: t("changeLayout"), iconName: "dashboard", size: "md",
      content: [
        el("div", { class: "meet-layout-options", role: "radiogroup", "aria-label": t("layout") }, LAYOUTS.map(layout => el("button", {
          type: "button", role: "radio", "aria-checked": String(this.layout === layout), class: "meet-layout-option" + (this.layout === layout ? " is-selected" : ""),
          onclick: event => { this.setLayout(layout); event.currentTarget.parentElement.querySelectorAll("button").forEach(b => { b.classList.toggle("is-selected", b === event.currentTarget); b.setAttribute("aria-checked", String(b === event.currentTarget)); }); },
        }, icon({ auto: "auto_awesome_mosaic", grid: "grid_view", speaker: "featured_video", spotlight: "center_focus_strong", sidebar: "view_sidebar", presentation: "slideshow" }[layout]), el("span", { text: t("layout_" + layout) })))),
        slider(t("tileSize"), { min: 0, max: 100, step: 5 }, p.tileSize, value => { preferences.set("appearance", "tileSize", value); this.renderLayout(); }, v => `${v}%`),
        settingRow(t("hideSelfView"), null, switchControl(t("hideSelfView"), p.hideSelf, value => { preferences.set("appearance", "hideSelf", value); this.renderLayout(); })),
        settingRow(t("hideNoVideo"), null, switchControl(t("hideNoVideo"), p.hideNoVideo, value => { preferences.set("appearance", "hideNoVideo", value); this.renderLayout(); })),
      ],
      actions: [button(t("done"), () => d.close(), { primary: true })],
    });
  }
  hostControls() {
    const s = this.state.settings;
    const set = (key, value) => void this.hostAction("settings", null, { [key]: value });
    const d = dialog({
      title: t("hostControls"), iconName: "admin_panel_settings", size: "lg",
      content: [
        settingRow(t("lockMeeting"), t("lockMeetingHelp"), switchControl(t("lockMeeting"), this.state.locked, value => void this.hostAction("lock", null, value))),
        settingRow(t("admissionSetting"), null, select(t("admissionSetting"), [{ value: "open", label: t("admission_open") }, { value: "invited", label: t("admission_invited") }, { value: "everyone", label: t("admission_everyone") }], s.admission, v => set("admission", v))),
        settingRow(t("allowGuests"), t("allowGuestsHelp"), switchControl(t("allowGuests"), s.guests, v => set("guests", v))),
        settingRow(t("screenShareSetting"), null, select(t("screenShareSetting"), [{ value: "everyone", label: t("everyone") }, { value: "hosts", label: t("hostsOnly") }], s.screenShare, v => set("screenShare", v))),
        settingRow(t("multiplePresenters"), null, switchControl(t("multiplePresenters"), s.multiplePresenters, v => set("multiplePresenters", v))),
        settingRow(t("chatSetting"), null, select(t("chatSetting"), [{ value: "everyone", label: t("everyone") }, { value: "hosts", label: t("hostsOnly") }, { value: "off", label: t("off") }], s.chat, v => set("chat", v))),
        settingRow(t("privateChat"), t("privateChatHelp"), switchControl(t("privateChat"), s.privateChat, v => set("privateChat", v))),
        settingRow(t("reactionsSetting"), null, switchControl(t("reactionsSetting"), s.reactions, v => set("reactions", v))),
        settingRow(t("activitiesSetting"), null, select(t("activitiesSetting"), [{ value: "everyone", label: t("everyone") }, { value: "hosts", label: t("hostsOnly") }], s.activities, v => set("activities", v))),
        settingRow(t("recordingSetting"), t("recordingSettingHelp"), select(t("recordingSetting"), [{ value: "hosts", label: t("hostsOnly") }, { value: "everyone", label: t("everyone") }], s.recording, v => set("recording", v))),
        settingRow(t("chatHistory"), t("chatHistoryHelp"), select(t("chatHistory"), [{ value: "meeting", label: t("chatHistory_meeting") }, { value: "30days", label: t("chatHistory_30days") }], s.chatHistory, v => set("chatHistory", v))),
        settingRow(t("chatExportSetting"), null, select(t("chatExportSetting"), [{ value: "hosts", label: t("hostsOnly") }, { value: "everyone", label: t("everyone") }], s.chatExport, v => set("chatExport", v))),
        settingRow(t("muteOnEntry"), null, switchControl(t("muteOnEntry"), s.muteOnEntry, v => set("muteOnEntry", v))),
      ],
      actions: [
        button(t("muteAll"), () => void this.hostAction("muteAll"), { iconName: "mic_off" }),
        button(t("lowerAllHands"), () => void this.hostAction("lowerAllHands"), { iconName: "front_hand" }),
        button(t("endForEveryone"), async () => { d.close(); await this.endForEveryone(); }, { danger: true, iconName: "call_end" }),
      ],
    });
  }
  invite() { inviteDialog({ code: this.code, title: this.state.title, link: `/meet/${this.code}` }); }
  showInfo(focus) {
    const link = absoluteLink({ code: this.code, link: `/meet/${this.code}` });
    const turn = app.config?.ice?.turn;
    dialog({
      title: t("meetingInfo"), iconName: "info", size: "md",
      content: [
        el("p", { class: "meet-dialog-title-text", text: this.state.title || t("untitledMeeting") }),
        el("div", { class: "mu-copy-field meet-copy-field" }, el("input", { class: "mu-input", value: link, readonly: true, "aria-label": t("meetingLink") }), iconButton("content_copy", t("copyLink"), () => void copyText(link))),
        el("p", { class: "mu-muted", text: t("meetingCodeIs", { code: this.code }) }),
        el("h3", { class: "meet-section-title", id: "infoSecurity", text: t("securityTitle") }),
        el("ul", { class: "meet-info-list", role: "list" },
          el("li", {}, icon("shield_lock"), el("span", { text: t("securityTransport") })),
          el("li", {}, icon("info"), el("span", { text: t("securityNotE2ee") })),
          el("li", {}, icon(this.state.locked ? "lock" : "lock_open"), el("span", { text: t(this.state.locked ? "meetingIsLocked" : "meetingIsOpen") })),
          el("li", {}, icon("hub"), el("span", { text: t(turn ? "relayConfigured" : "directOnly") }))),
      ],
      actions: [
        navigator.share ? button(t("share"), () => navigator.share({ title: this.state.title || "Munetios Meet", text: shareText({ code: this.code, title: this.state.title, link: `/meet/${this.code}` }) }).catch(() => {}), { iconName: "share" }) : null,
        this.isModerator ? button(t("invitePeople"), () => this.invite(), { iconName: "person_add", primary: true }) : null,
      ].filter(Boolean),
    });
    if (focus === "security") setTimeout(() => document.getElementById("infoSecurity")?.scrollIntoView({ block: "center" }), 80);
  }
  async toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await this.shell.requestFullscreen();
    } catch { toast(t("errFullscreen"), "error"); }
    this.renderHeader();
  }

  /* ================================================================ recording */
  onRecording(recording) {
    const before = this.state.recording;
    this.state.recording = { ...recording, serverNow: recording.serverNow ?? this.serverNow() };
    this.recordingChanged(before, this.state.recording, { quiet: false });
  }
  recordingChanged(before, after, { quiet }) {
    if (!quiet && preferences.get().notifications.recording) {
      if (before.status === "off" && after.status !== "off") void sounds.play("recordingStart");
      if (before.status !== "off" && after.status === "off") void sounds.play("recordingStop");
    }
    if (before.status === "off" && after.status !== "off") { this.recordingNotice(); }
    if (before.status !== "off" && after.status === "off") {
      announce(t("recordingStopped"), true);
      if (this.recorder && after.reason !== "stopped") void this.recorder.stop({ reason: after.reason });
    }
    if (before.status !== after.status && after.status !== "off" && before.status !== "off") {
      announce(t(after.status === "paused" ? "recordingPausedAnnounce" : "recordingResumedAnnounce"));
      if (this.recorder && after.by === this.selfPid) this.recorder.syncPause(after.status === "paused");
    }
    this.renderHeader();
    this.renderControls();
  }
  recordingNotice() {
    const by = this.state.recording.by === this.selfPid ? t("you") : this.state.recording.byName || t("someone");
    toast(t("recordingNotice", { name: by }), "warning");
    announce(t("recordingNotice", { name: by }), true);
    this.visualEvent("fiber_manual_record", t("recordingNotice", { name: by }));
  }
  async recordingAction(anchor) {
    const { recordingMenu } = await import("./recorder.js");
    recordingMenu(this, anchor);
  }

  /* ================================================================ breakout rooms */
  async goToBreakout(event) {
    toast(t("movingToBreakout", { name: event.name || t("breakoutRoom") }), "info");
    await this.switchMeeting(event.code, event.pass);
  }
  async returnFromBreakout(event) {
    toast(t("returningToMain"), "info");
    await this.switchMeeting(event.code, event.pass);
  }
  async switchMeeting(code, pass) {
    // Keep camera and microphone; leave this room and join the other with the server-issued pass.
    this.active = false;
    await this.session.leave();
    this.teardown({ keepMedia: true });
    app.meeting = null;
    history.pushState({}, "", `/meet/${code}`);
    const { api } = await import("./api.js");
    try {
      const join = await api.join(code, { pass });
      const info = await api.meeting(code);
      await startMeeting({ code, join, meeting: info, pass });
    } catch (error) {
      void sounds.play("error");
      toast(t("errJoin"), "error");
      app.navigate(`/meet/${code}`, { replace: true });
    }
  }

  /* ================================================================ loops */
  startLoops() {
    // One fast loop for speaking indicators and push-to-talk; one slow loop for clocks and stats.
    let lastSpeakerRender = 0;
    const fast = setInterval(() => {
      if (!this.active || !this.transport) return;
      const levels = this.transport.levels();
      levels.set(this.selfPid, this.media.micLive ? this.media.level() : 0);
      const previous = this.levels;
      this.levels = levels;
      let loudest = null, max = 0;
      for (const [pid, level] of levels) {
        const speaking = this.isSpeaking(pid);
        if (speaking !== ((previous.get(pid) || 0) > (pid === this.selfPid ? 0.08 : 0.03))) {
          this.tiles.get(pid)?.root.classList.toggle("is-speaking", speaking);
          this.panels.people?.updateSpeaking?.(pid, speaking);
        }
        if (pid !== this.selfPid && level > max && level > 0.03) { max = level; loudest = pid; }
      }
      const now = performance.now();
      if (loudest && loudest !== this.activeSpeaker && now - this.activeSince > 1500) {
        this.activeSpeaker = loudest;
        this.activeSince = now;
        if (now - lastSpeakerRender > 1500 && ["speaker", "spotlight", "sidebar"].includes(this.effectiveLayout()) && !this.pinnedPid) { lastSpeakerRender = now; this.renderLayout(); }
      }
      // "You're muted" hint when speaking with the microphone off.
      if (this.media.micTrack && !this.media.micLive && !preferences.get().audio.pushToTalk) {
        const raw = this.media.level();
        if (raw > 0.12) { this.speakingMutedSince ||= now; if (now - this.speakingMutedSince > 1200 && now - this.mutedHintAt > 30000) { this.mutedHintAt = now; toast(t("youAreMuted"), "info", { actions: [{ label: t("unmute"), onClick: () => void this.toggleMic(true) }] }); } }
        else this.speakingMutedSince = 0;
      }
    }, 200);
    const slow = setInterval(() => { if (this.active) this.tickClock(); }, 1000);
    this.timers.push(fast, slow);
    this.transport.startStats(3000, stats => {
      this.peerStats = stats;
      const grades = [...stats.values()].map(gradeQuality);
      const rank = { excellent: 0, good: 1, fair: 2, poor: 3, disconnected: 4 };
      const worst = grades.sort((a, b) => rank[b] - rank[a])[0] || (navigator.onLine ? "excellent" : "disconnected");
      if (worst !== this.quality) {
        const before = this.quality;
        this.quality = worst;
        this.session.post("/state", { quality: worst }).catch(() => {});
        this.renderHeader();
        if (worst === "poor" && before !== "poor" && !preferences.get().advanced.lowBandwidth) toast(t("poorConnection"), "warning", { actions: [{ label: t("lowBandwidthMode"), onClick: () => { preferences.set("advanced", "lowBandwidth", true); this.transport.setLowBandwidth(true); } }] });
      }
      for (const pid of stats.keys()) this.updateTile(pid);
      this.statsListeners?.forEach(fn => fn(stats));
    });
    const onVisibility = () => { for (const key of this.tiles.keys()) this.updateWanted(key); if (document.visibilityState === "visible" && this.panelName === "chat") { this.unread = 0; this.renderControls(); } };
    document.addEventListener("visibilitychange", onVisibility);
    const onFullscreen = () => this.renderHeader();
    document.addEventListener("fullscreenchange", onFullscreen);
    const onPrefs = (type, section) => {
      if (type !== "prefs") return;
      if (section === "audio" || section === "all") { this.applyVolumes(); this.applySpeaker(); this.media.applyMicGate(); }
      if (section === "video" || section === "all") { this.transport?.setHardware(preferences.get().video.hardware); for (const key of this.tiles.keys()) { this.updateTile(key); this.updateWanted(key); } }
      if (section === "advanced" || section === "all") this.transport?.setLowBandwidth(preferences.get().advanced.lowBandwidth);
      if (section === "appearance" || section === "all") this.renderLayout();
      this.renderControls();
    };
    const offPrefs = app.on(onPrefs);
    this.cleanups.push(() => { document.removeEventListener("visibilitychange", onVisibility); document.removeEventListener("fullscreenchange", onFullscreen); offPrefs(); });
  }
  bindKeys() {
    const typing = target => target.closest?.("input, textarea, select, [contenteditable], .mu-select-button");
    const onKey = event => {
      if (!this.active) return;
      const p = preferences.get();
      if (p.audio.pushToTalk && event.code === "Space" && !typing(event.target) && !event.repeat) {
        event.preventDefault();
        if (!this.media.micTrack) { void setMic(true, { quiet: true }).then(on => { if (on) { this.media.setMicEnabled(false); this.media.setPushToTalk(true); this.pttActive = true; this.postState({ mic: true }); } }); return; }
        this.media.setPushToTalk(true); this.pttActive = true; this.postState({ mic: true });
        return;
      }
      if (!p.accessibility.shortcuts) return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && !event.altKey && event.key.toLowerCase() === "d") { event.preventDefault(); void this.toggleMic(); }
      else if (ctrl && !event.altKey && event.key.toLowerCase() === "e") { event.preventDefault(); void this.toggleCam(); }
      else if (ctrl && event.altKey) {
        const key = event.key.toLowerCase();
        const actions = { h: () => this.toggleHand(), c: () => this.togglePanel("chat"), p: () => this.togglePanel("people"), s: () => void (this.media.screenStream ? this.stopScreen() : this.startScreen()), a: () => void this.toggleCaptions() };
        if (actions[key]) { event.preventDefault(); actions[key](); }
      } else if (event.key === "Escape" && this.panelName && !document.querySelector(".mu-modal:not([hidden])") && !document.querySelector(".meet-menu")) { this.closePanel(); }
    };
    const onKeyUp = event => {
      if (preferences.get().audio.pushToTalk && event.code === "Space" && this.pttActive) {
        this.media.setPushToTalk(false); this.pttActive = false; this.postState({ mic: false });
      }
    };
    const onBlur = () => { if (this.pttActive) { this.media.setPushToTalk(false); this.pttActive = false; this.postState({ mic: false }); } };
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    this.cleanups.push(() => { document.removeEventListener("keydown", onKey); document.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", onBlur); });
  }
  visualEvent(iconName, text) {
    if (!preferences.get().accessibility.visualAlerts) return;
    const cue = document.getElementById("visualCue");
    cue.replaceChildren(icon(iconName), el("span", { text }));
    cue.classList.remove("is-visible");
    void cue.offsetWidth;
    cue.classList.add("is-visible");
    clearTimeout(this.cueTimer);
    this.cueTimer = setTimeout(() => cue.classList.remove("is-visible"), 2600);
  }

  /* ================================================================ leaving */
  async confirmLeave() {
    if (!preferences.get().general.confirmLeave || !this.entered) return true;
    return confirmDialog({ title: t("leaveTitle"), message: t("leaveText"), confirm: t("leave"), danger: true, iconName: "call_end" });
  }
  async leaveAction(anchor) {
    if (this.isModerator) {
      menu(anchor, [
        { icon: "logout", label: t("leaveMeeting"), action: () => void this.leaveWithConfirm() },
        { icon: "call_end", label: t("endForEveryone"), danger: true, action: () => void this.endForEveryone() },
      ], { label: t("leaveMeeting") });
      return;
    }
    await this.leaveWithConfirm();
  }
  async leaveWithConfirm() { if (await this.confirmLeave()) await this.leave(); }
  async endForEveryone() {
    const ok = await confirmDialog({ title: t("endTitle"), message: t("endText"), confirm: t("endForEveryone"), danger: true, iconName: "call_end" });
    if (!ok) return;
    if (await this.hostAction("end")) await this.finish("endedByYou");
  }
  async leave({ toHome = false, silentNavigation = false } = {}) {
    if (!this.active) return;
    const wasIn = this.entered;
    this.active = false;
    if (wasIn) void sounds.play("meetLeft");
    if (this.recorder) await this.recorder.stop({ reason: "left" });
    await this.session.leave();
    this.teardown();
    try { sessionStorage.removeItem("munetiosMeet:resume:" + this.code); } catch { /* storage blocked */ }
    if (silentNavigation) return;
    if (toHome || !wasIn) { app.navigate("/meet/"); return; }
    this.showEnded("left");
  }
  async finish(reason, by) {
    if (!this.active && reason !== "endedByYou") return;
    const wasIn = this.entered;
    this.active = false;
    if (reason === "denied") void sounds.play("error");
    else if (wasIn) void sounds.play("meetLeft");
    if (this.recorder) await this.recorder.stop({ reason });
    this.session.close();
    this.teardown();
    try { sessionStorage.removeItem("munetiosMeet:resume:" + this.code); } catch { /* storage blocked */ }
    this.showEnded(reason, by);
  }
  async recoverSession() {
    // The server no longer knows this participant (for example after a long network outage). Rejoin once.
    if (!this.active || this.recovering) return;
    this.recovering = true;
    const { api } = await import("./api.js");
    try {
      const join = await api.join(this.code, { name: this.state.self?.name, invite: this.inviteToken, pass: this.pass });
      this.session.close();
      const wasIn = this.entered;
      this.joinResult = join;
      this.session = new MeetingSession(this.code, join);
      this.session.on(event => this.onEvent(event));
      this.session.onConnection(connected => this.onConnection(connected));
      try { sessionStorage.setItem("munetiosMeet:resume:" + this.code, `${join.pid}.${join.secret}`); } catch { /* storage blocked */ }
      if (wasIn && join.status === "waiting") {
        this.transport?.close();
        this.transport = null;
        this.entered = false;
        this.showWaiting();
      } else if (wasIn) {
        // New identity: rebuild peer connections without replaying join sounds.
        this.transport?.close();
        this.transport = new MeshTransport({ selfId: join.pid, rtcConfig: join.rtc, send: (to, payload) => this.session.post("/signal", { to, payload }) });
        this.transport.addEventListener("remoteTrack", event => this.onRemoteTrack(event.detail));
        this.transport.addEventListener("peerClosed", event => this.clearRemote(event.detail.pid));
        this.transport.setLocalTrack("mic", this.media.micTrack);
        this.transport.setLocalTrack("cam", this.media.camTrack);
        this.transport.setLowBandwidth(preferences.get().advanced.lowBandwidth);
        for (const key of [...this.tiles.keys()]) this.removeTile(key);
        this.state.participants.clear();
      }
      void this.session.open();
    } catch (error) {
      this.active = false;
      this.teardown();
      this.showEnded(error instanceof ApiError && error.code === "locked" ? "locked" : "disconnected");
    } finally { this.recovering = false; }
  }
  teardown({ keepMedia = false } = {}) {
    this.timers.forEach(clearInterval);
    this.timers = [];
    clearTimeout(this.lostTimer);
    this.cleanups.forEach(fn => { try { fn(); } catch { /* listener already removed */ } });
    this.cleanups = [];
    this.observer?.disconnect();
    this.resizeObserver?.disconnect();
    this.controlsObserver?.disconnect();
    this.transport?.close();
    this.transport = null;
    for (const audio of this.audioEls.values()) { audio.srcObject = null; audio.remove(); }
    this.audioEls.clear();
    for (const key of [...this.tiles.keys()]) this.removeTile(key);
    this.captions?.destroy();
    Object.values(this.panels).forEach(panel => panel.destroy?.());
    this.panels = {};
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    if (!keepMedia) { this.media.stopAll(); }
    else this.media.stopScreen(false);
    if (app.meeting === this) app.meeting = null;
  }
  showEnded(reason, by) {
    app.showView("ended");
    document.title = "Munetios Meet";
    const view = document.getElementById("endedView");
    const titles = { left: "youLeft", denied: "deniedTitle", removed: "removedTitle", ended: "endedTitle", endedByYou: "endedByYouTitle", disconnected: "disconnectedTitle", locked: "errMeetingLocked" };
    const details = { left: "youLeftText", denied: "deniedText", removed: "removedText", ended: "endedText", endedByYou: "endedByYouText", disconnected: "disconnectedText", locked: "meetingLockedText" };
    const canRejoin = ["left", "disconnected"].includes(reason);
    view.replaceChildren(el("section", { class: "meet-card mu-glass liquid-glass meet-card-center" },
      el("span", { class: "mu-icon-circle meet-ended-icon" }, icon(reason === "left" || reason === "endedByYou" ? "waving_hand" : reason === "disconnected" ? "wifi_off" : "info")),
      el("h1", { id: "endedHeading", text: t(titles[reason] || "youLeft") }),
      el("p", { class: "mu-muted", text: t(details[reason] || "youLeftText", { name: by || t("theHost") }) }),
      el("div", { class: "meet-card-actions" },
        canRejoin ? button(t("rejoin"), () => app.navigate(`/meet/${this.code}`), { iconName: "replay" }) : null,
        button(t("returnHome"), () => app.navigate("/meet/"), { primary: true, iconName: "home" }))));
    announce(t(titles[reason] || "youLeft"), true);
    view.querySelector(".mu-btn-primary")?.focus();
  }
}

export { REACTION_ICONS };
