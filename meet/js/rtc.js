// WebRTC transport for Munetios Meet.
//
// This build connects participants directly (mesh), with signaling through the Meet server and
// ICE servers (STUN/TURN) from the server's environment. Media is encrypted in transit by WebRTC
// (DTLS-SRTP); it is not end-to-end encrypted through a media server because none is used.
// The transport is isolated behind this class so an SFU can replace it without touching the UI.
//
// Each peer connection has four fixed transceivers: microphone, camera, screen, screen audio.
// Turning devices on or off, or switching them, uses replaceTrack and never renegotiates.
const ROLE = ["mic", "cam", "screen", "screenAudio"];
const KIND = ["audio", "video", "video", "audio"];
const PROFILES = {
  off: { active: false },
  low: { active: true, maxBitrate: 160_000, scaleResolutionDownBy: 4, maxFramerate: 15 },
  medium: { active: true, maxBitrate: 600_000, scaleResolutionDownBy: 2, maxFramerate: 24 },
  high: { active: true, maxBitrate: 1_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 },
};
const SCREEN = { active: true, maxBitrate: 2_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 };

class Peer {
  constructor(transport, remote, initiator) {
    this.transport = transport;
    this.remote = remote;
    this.polite = transport.selfId > remote;
    this.initiator = initiator;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.settingRemoteAnswer = false;
    this.pendingCandidates = [];
    this.streams = { mic: null, cam: null, screen: null, screenAudio: null };
    this.wantedFromMe = "high";   // what the remote side asked for (tile size, visibility)
    this.networkCap = Infinity;
    this.stats = { rtt: null, loss: 0, jitter: null, outgoing: null, incoming: null, codecs: {}, state: "new", candidate: "" };
    this.lastBytes = null;
    this.disconnectedAt = 0;
    this.closed = false;
    const pc = new RTCPeerConnection(transport.rtcConfig);
    this.pc = pc;
    if (initiator) {
      KIND.forEach(kind => pc.addTransceiver(kind, { direction: "sendrecv" }));
      this.channel = this.setupChannel(pc.createDataChannel("meet", { ordered: true }));
      void this.attachLocal();
    }
    pc.ondatachannel = event => { this.channel = this.setupChannel(event.channel); };
    pc.onnegotiationneeded = () => void this.negotiate();
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.signal({ candidate: candidate.toJSON() }); };
    pc.ontrack = event => this.onTrack(event);
    pc.oniceconnectionstatechange = () => this.onIceState();
    pc.onconnectionstatechange = () => { this.stats.state = pc.connectionState; transport.emit("peerState", { pid: remote, state: pc.connectionState }); };
  }
  signal(payload) { this.transport.sendSignal(this.remote, payload); }
  setupChannel(channel) {
    channel.onopen = () => this.sendPref();
    channel.onmessage = event => {
      let message; try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "pref" && PROFILES[message.video]) { this.wantedFromMe = message.video; this.applyEncodings(); }
    };
    return channel;
  }
  sendPref() {
    if (this.channel?.readyState !== "open") return;
    this.channel.send(JSON.stringify({ type: "pref", video: this.transport.wantedFrom(this.remote) }));
  }
  transceiver(role) { return this.pc.getTransceivers()[ROLE.indexOf(role)] || null; }
  async attachLocal() {
    const pending = [];
    for (const role of ROLE) {
      const t = this.transceiver(role);
      if (!t) continue;
      const track = this.transport.local[role] || null;
      if (t.sender.track !== track) pending.push(t.sender.replaceTrack(track).catch(error => this.transport.emit("peerError", { pid: this.remote, error })));
      if (t.direction !== "sendrecv" && !this.closed) { try { t.direction = "sendrecv"; } catch { /* closed */ } }
    }
    this.applyCodecPreferences();
    await Promise.all(pending);
    void this.applyEncodings();
  }
  applyCodecPreferences() {
    const preference = this.transport.hardware;
    if (preference === "auto" || !RTCRtpReceiver.getCapabilities) return;
    const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs || [];
    const first = preference === "prefer" ? ["video/H264"] : ["video/VP9", "video/VP8"];
    const sorted = [...codecs].sort((a, b) => Number(first.includes(b.mimeType)) - Number(first.includes(a.mimeType)));
    for (const role of ["cam", "screen"]) { try { this.transceiver(role)?.setCodecPreferences?.(sorted); } catch { /* not supported */ } }
  }
  async applyEncodings() {
    const cam = this.transceiver("cam")?.sender;
    const screen = this.transceiver("screen")?.sender;
    const low = this.transport.lowBandwidth;
    const cap = this.transport.sendCap;
    const base = PROFILES[low ? (this.wantedFromMe === "off" ? "off" : "low") : this.wantedFromMe] || PROFILES.high;
    const capped = { ...base };
    if (capped.active !== false) {
      if (PROFILES[cap] && PROFILES[cap].maxBitrate < capped.maxBitrate) Object.assign(capped, PROFILES[cap]);
      if (Number.isFinite(this.networkCap)) capped.maxBitrate = Math.max(100_000, Math.min(capped.maxBitrate, this.networkCap));
    }
    await setEncoding(cam, capped, "maintain-framerate");
    await setEncoding(screen, low ? { ...SCREEN, maxBitrate: 800_000, maxFramerate: 8 } : SCREEN, "maintain-resolution");
  }
  async negotiate() {
    if (this.closed) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      this.signal({ description: this.pc.localDescription.toJSON() });
    } catch (error) {
      this.transport.emit("peerError", { pid: this.remote, error });
    } finally {
      this.makingOffer = false;
    }
  }
  async onSignal(payload) {
    const pc = this.pc;
    try {
      if (payload.description) {
        const description = payload.description;
        const readyForOffer = !this.makingOffer && (pc.signalingState === "stable" || this.settingRemoteAnswer);
        const collision = description.type === "offer" && !readyForOffer;
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        this.settingRemoteAnswer = description.type === "answer";
        await pc.setRemoteDescription(description);
        this.settingRemoteAnswer = false;
        if (description.type === "offer") {
          this.attachLocal();
          await pc.setLocalDescription();
          this.signal({ description: pc.localDescription.toJSON() });
        }
        for (const candidate of this.pendingCandidates.splice(0)) await pc.addIceCandidate(candidate).catch(() => {});
      } else if (payload.candidate) {
        if (!pc.remoteDescription) { this.pendingCandidates.push(payload.candidate); return; }
        try { await pc.addIceCandidate(payload.candidate); } catch (error) { if (!this.ignoreOffer) throw error; }
      } else if (payload.restart) {
        this.restartIce();
      }
    } catch (error) {
      this.transport.emit("peerError", { pid: this.remote, error });
    }
  }
  onTrack(event) {
    const index = this.pc.getTransceivers().indexOf(event.transceiver);
    const role = ROLE[index];
    if (!role) return;
    const stream = new MediaStream([event.track]);
    this.streams[role] = stream;
    event.track.onunmute = () => this.transport.emit("remoteTrack", { pid: this.remote, role, stream, live: true });
    event.track.onmute = () => this.transport.emit("remoteTrack", { pid: this.remote, role, stream, live: false });
    this.transport.emit("remoteTrack", { pid: this.remote, role, stream, live: !event.track.muted });
  }
  onIceState() {
    const state = this.pc.iceConnectionState;
    if (state === "failed") this.restartIce();
    else if (state === "disconnected") {
      this.disconnectedAt = Date.now();
      setTimeout(() => { if (!this.closed && this.pc.iceConnectionState === "disconnected" && Date.now() - this.disconnectedAt >= 4000) this.restartIce(); }, 4200);
    }
  }
  restartIce() {
    if (this.closed) return;
    try { this.pc.restartIce(); } catch { /* closed */ }
    // The impolite side drives the restart; the polite side asks it to, in case its own offer loses.
    if (this.polite) this.signal({ restart: true });
  }
  audioLevel() {
    const receiver = this.transceiver("mic")?.receiver;
    if (!receiver?.getSynchronizationSources) return 0;
    const source = receiver.getSynchronizationSources()[0];
    return source && performance.timeOrigin + performance.now() - source.timestamp < 600 ? source.audioLevel || 0 : 0;
  }
  async collectStats() {
    if (this.closed) return this.stats;
    let report;
    try { report = await this.pc.getStats(); } catch { return this.stats; }
    let pair = null, lost = 0, received = 0, jitter = null, bytesIn = 0, bytesOut = 0;
    const codecs = {};
    report.forEach(s => {
      if (s.type === "candidate-pair" && (s.nominated || s.selected) && s.state === "succeeded") pair = s;
      if (s.type === "inbound-rtp") {
        lost += s.packetsLost || 0; received += s.packetsReceived || 0; bytesIn += s.bytesReceived || 0;
        if (s.kind === "audio" && typeof s.jitter === "number") jitter = s.jitter;
        if (s.codecId) { const c = report.get(s.codecId); if (c) codecs[s.kind + "In"] = c.mimeType.split("/")[1]; }
      }
      if (s.type === "outbound-rtp") {
        bytesOut += s.bytesSent || 0;
        if (s.codecId) { const c = report.get(s.codecId); if (c) codecs[s.kind + "Out"] = c.mimeType.split("/")[1]; }
      }
    });
    const now = performance.now();
    if (this.lastBytes) {
      const seconds = (now - this.lastBytes.at) / 1000;
      this.stats.incoming = Math.max(0, ((bytesIn - this.lastBytes.in) * 8) / seconds);
      this.stats.outgoing = Math.max(0, ((bytesOut - this.lastBytes.out) * 8) / seconds);
      const dLost = lost - this.lastBytes.lost, dReceived = received - this.lastBytes.received;
      this.stats.loss = dLost + dReceived > 0 ? Math.max(0, dLost / (dLost + dReceived)) : 0;
    }
    this.lastBytes = { at: now, in: bytesIn, out: bytesOut, lost, received };
    this.stats.rtt = pair?.currentRoundTripTime ?? null;
    this.stats.available = pair?.availableOutgoingBitrate ?? null;
    this.stats.jitter = jitter;
    this.stats.codecs = codecs;
    this.stats.ice = this.pc.iceConnectionState;
    if (pair?.localCandidateId) {
      const local = report.get(pair.localCandidateId);
      this.stats.candidate = local ? `${local.candidateType}/${local.protocol}` : "";
    }
    // Congestion: keep the camera under what the network can carry, with headroom for audio and screen.
    if (this.stats.available) {
      const target = this.stats.available * 0.8;
      const next = this.stats.loss > 0.08 ? Math.min(this.networkCap, target * 0.7) : target;
      if (!Number.isFinite(this.networkCap) || Math.abs(next - this.networkCap) / this.networkCap > 0.15) { this.networkCap = next; void this.applyEncodings(); }
    }
    return this.stats;
  }
  close() {
    this.closed = true;
    try { this.channel?.close(); } catch { /* closed */ }
    try { this.pc.getTransceivers().forEach(t => t.sender.replaceTrack(null).catch(() => {})); } catch { /* closed */ }
    try { this.pc.close(); } catch { /* closed */ }
  }
}

async function setEncoding(sender, profile, degradation) {
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    const e = params.encodings[0];
    e.active = profile.active !== false;
    if (profile.maxBitrate) e.maxBitrate = Math.round(profile.maxBitrate);
    if (profile.scaleResolutionDownBy) e.scaleResolutionDownBy = profile.scaleResolutionDownBy;
    if (profile.maxFramerate) e.maxFramerate = profile.maxFramerate;
    params.degradationPreference = degradation;
    await sender.setParameters(params);
  } catch { /* parameters can't change right now (for example during negotiation); the next update retries */ }
}

export class MeshTransport extends EventTarget {
  constructor({ selfId, rtcConfig, send }) {
    super();
    this.selfId = selfId;
    this.rtcConfig = rtcConfig;
    this.send = send;
    this.peers = new Map();
    this.local = { mic: null, cam: null, screen: null, screenAudio: null };
    this.lowBandwidth = false;
    this.sendCap = "high";
    this.hardware = "auto";
    this.wanted = new Map();   // remote pid -> profile we want them to send us
    this.statsTimer = null;
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  sendSignal(to, payload) { this.send(to, payload).catch(error => this.emit("signalError", { pid: to, error })); }
  // Called for every participant in the meeting. The lower ID creates the connection, so exactly one side does.
  ensurePeer(pid) {
    if (pid === this.selfId || this.peers.has(pid)) return this.peers.get(pid);
    const peer = new Peer(this, pid, this.selfId < pid);
    this.peers.set(pid, peer);
    return peer;
  }
  onSignal(from, payload) {
    let peer = this.peers.get(from);
    if (!peer) { peer = new Peer(this, from, false); this.peers.set(from, peer); }
    void peer.onSignal(payload);
  }
  removePeer(pid) {
    const peer = this.peers.get(pid);
    if (!peer) return;
    peer.close();
    this.peers.delete(pid);
    this.wanted.delete(pid);
    this.emit("peerClosed", { pid });
  }
  setLocalTrack(role, track) {
    this.local[role] = track || null;
    for (const peer of this.peers.values()) {
      const t = peer.transceiver(role);
      if (t && t.sender.track !== this.local[role]) t.sender.replaceTrack(this.local[role]).catch(error => this.emit("peerError", { pid: peer.remote, error }));
    }
    if (role === "cam" || role === "screen") for (const peer of this.peers.values()) void peer.applyEncodings();
  }
  setLowBandwidth(value) { this.lowBandwidth = value; for (const peer of this.peers.values()) { void peer.applyEncodings(); peer.sendPref(); } }
  setSendCap(profile) { this.sendCap = PROFILES[profile] ? profile : "high"; for (const peer of this.peers.values()) void peer.applyEncodings(); }
  setHardware(value) { this.hardware = value; for (const peer of this.peers.values()) peer.applyCodecPreferences(); }
  // What we want a remote participant to send us: "off" when their tile is hidden, "low" for small tiles.
  setWanted(pid, profile) {
    const value = this.lowBandwidth && profile !== "off" ? "low" : profile;
    if (this.wanted.get(pid) === value) return;
    this.wanted.set(pid, value);
    this.peers.get(pid)?.sendPref();
  }
  wantedFrom(pid) { return this.wanted.get(pid) || (this.lowBandwidth ? "low" : "high"); }
  levels() { const out = new Map(); for (const [pid, peer] of this.peers) out.set(pid, peer.audioLevel()); return out; }
  async stats() {
    const out = new Map();
    await Promise.all([...this.peers].map(async ([pid, peer]) => out.set(pid, { ...(await peer.collectStats()) })));
    return out;
  }
  startStats(interval = 2000, onStats = () => {}) {
    clearInterval(this.statsTimer);
    this.statsTimer = setInterval(async () => { onStats(await this.stats()); }, interval);
  }
  restartAll() { for (const peer of this.peers.values()) peer.restartIce(); }
  close() {
    clearInterval(this.statsTimer);
    for (const pid of [...this.peers.keys()]) this.removePeer(pid);
  }
}

// Turns raw connection stats into a quality grade.
export function gradeQuality(stats) {
  if (!stats || stats.state === "failed" || stats.ice === "failed") return "disconnected";
  if (stats.ice === "disconnected") return "poor";
  const rtt = stats.rtt ?? 0, loss = stats.loss ?? 0, jitter = stats.jitter ?? 0;
  if (loss > 0.1 || rtt > 0.6 || jitter > 0.08) return "poor";
  if (loss > 0.03 || rtt > 0.3 || jitter > 0.04) return "fair";
  if (loss > 0.01 || rtt > 0.15) return "good";
  return "excellent";
}
