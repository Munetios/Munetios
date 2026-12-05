/*
 * Munetios Meet · Ganetios Glass Audio — sound definitions.
 *
 * The authoritative source is meet-server/sound-reference/munetios-meet-ganetios-glass-audio.html.
 * Every original sound below repeats its play…() function call for call: same notes, durations,
 * scheduling offsets, volumes, noise sweeps, warning buzzes, and shimmer layers. The only change is
 * that `now` is passed in instead of read from Tone.now(), so each sound can be rendered offline.
 * meet-server/sound-definitions.test.js checks this file against the original HTML.
 *
 * buildGlassAudio(Tone) recreates the original processing graph and synthesizers exactly
 * (limiter, compressor, both reverbs, three delays, four volume buses, FM glass, triangle warm,
 * metallic shimmer, pink noise sweep, warning buzz).
 */

/* ------------------------------------------------------------------ the original 21 sounds */
export const ORIGINAL = {
  micStart(now, k) {
    k.softNoiseSweep(now, "up", -17);
    k.glassPing("C6", now + 0.02, "32n", -3);
    k.glassPing("G6", now + 0.09, "32n", -2);
    k.glassPing("C7", now + 0.18, "16n", -4);
    k.glassShimmer(now + 0.2, -5);
  },
  didntHear(now, k) {
    k.glassPing("E5", now, "16n", -2);
    k.glassPing("C5", now + 0.13, "16n", -4);
    k.glassPing("A4", now + 0.27, "8n", -5);
    k.softNoiseSweep(now + 0.04, "down", -16);
  },
  denied(now, k) {
    k.glassPing("F4", now, "16n", 0);
    k.glassPing("C4", now + 0.09, "16n", -1);
    k.glassPing("F3", now + 0.2, "8n", -4);
    k.warningBuzz(now + 0.03, -10);
    k.softNoiseSweep(now + 0.06, "down", -18);
  },
  micError(now, k) {
    k.glassPing("E4", now, "32n", -2);
    k.glassPing("B3", now + 0.1, "32n", -3);
    k.glassPing("E3", now + 0.22, "16n", -5);
    k.glassShimmer(now + 0.08, -8);
    k.softNoiseSweep(now + 0.04, "down", -18);
  },
  success(now, k) {
    k.glassPing("G5", now, "32n", -3);
    k.glassPing("C6", now + 0.08, "32n", -2);
    k.glassPing("E6", now + 0.16, "32n", -2);
    k.glassPing("G6", now + 0.27, "8n", -4);
    k.glassShimmer(now + 0.28, -5);
  },
  error(now, k) {
    k.warningBuzz(now, -6);
    k.glassPing("C4", now + 0.02, "32n", -1);
    k.glassPing("G3", now + 0.11, "32n", -2);
    k.glassPing("C3", now + 0.22, "8n", -5);
    k.softNoiseSweep(now + 0.03, "down", -15);
  },
  mute(now, k) {
    k.glassPing("D5", now, "32n", -2);
    k.glassPing("A4", now + 0.08, "32n", -3);
    k.glassPing("D4", now + 0.18, "16n", -5);
    k.softNoiseSweep(now + 0.03, "down", -18);
  },
  unmute(now, k) {
    k.softNoiseSweep(now, "up", -18);
    k.glassPing("D5", now + 0.02, "32n", -3);
    k.glassPing("A5", now + 0.1, "32n", -2);
    k.glassPing("D6", now + 0.19, "16n", -4);
    k.glassShimmer(now + 0.21, -6);
  },
  cameraOn(now, k) {
    k.softNoiseSweep(now, "up", -18);
    k.glassPing("E5", now + 0.02, "32n", -3);
    k.glassPing("B5", now + 0.1, "32n", -2);
    k.glassPing("E6", now + 0.18, "16n", -4);
    k.glassShimmer(now + 0.19, -6);
  },
  cameraOff(now, k) {
    k.glassPing("E5", now, "32n", -2);
    k.glassPing("B4", now + 0.09, "32n", -3);
    k.glassPing("E4", now + 0.19, "16n", -5);
    k.softNoiseSweep(now + 0.04, "down", -18);
  },
  cameraDenied(now, k) {
    k.warningBuzz(now, -8);
    k.glassPing("G4", now + 0.02, "32n", -1);
    k.glassPing("D4", now + 0.11, "32n", -2);
    k.glassPing("G3", now + 0.22, "8n", -5);
    k.softNoiseSweep(now + 0.04, "down", -16);
  },
  screenShareStart(now, k) {
    k.warmPing("C4", now, "16n", -2);
    k.glassPing("G5", now + 0.07, "32n", -3);
    k.glassPing("C6", now + 0.15, "32n", -2);
    k.glassPing("G6", now + 0.26, "8n", -4);
    k.glassShimmer(now + 0.28, -5);
    k.softNoiseSweep(now + 0.02, "up", -18);
  },
  screenShareStop(now, k) {
    k.glassPing("G5", now, "32n", -2);
    k.glassPing("C5", now + 0.1, "32n", -3);
    k.glassPing("G4", now + 0.22, "16n", -5);
    k.warmPing("C4", now + 0.24, "16n", -5);
    k.softNoiseSweep(now + 0.04, "down", -18);
  },
  screenShareDenied(now, k) {
    k.warningBuzz(now, -7);
    k.glassPing("A4", now + 0.02, "32n", -1);
    k.glassPing("E4", now + 0.11, "32n", -2);
    k.glassPing("A3", now + 0.22, "8n", -5);
    k.softNoiseSweep(now + 0.05, "down", -16);
  },
  testAudio(now, k) {
    k.glassPing("C5", now, "32n", -3);
    k.glassPing("E5", now + 0.12, "32n", -3);
    k.glassPing("G5", now + 0.24, "32n", -3);
    k.glassPing("C6", now + 0.38, "16n", -4);
    k.glassShimmer(now + 0.39, -6);
  },
  meetJoin(now, k) {
    k.warmPing("C4", now, "16n", -3);
    k.glassPing("E5", now + 0.08, "32n", -3);
    k.glassPing("G5", now + 0.16, "32n", -2);
    k.glassPing("C6", now + 0.26, "32n", -2);
    k.glassPing("E6", now + 0.38, "8n", -4);
    k.glassShimmer(now + 0.39, -5);
    k.softNoiseSweep(now + 0.03, "up", -18);
  },
  meetLeft(now, k) {
    k.glassPing("E6", now, "32n", -2);
    k.glassPing("C6", now + 0.11, "32n", -3);
    k.glassPing("G5", now + 0.23, "32n", -4);
    k.glassPing("C5", now + 0.36, "8n", -6);
    k.warmPing("C4", now + 0.38, "16n", -6);
    k.softNoiseSweep(now + 0.05, "down", -18);
  },
  meetUserJoin(now, k) {
    k.glassPing("A5", now, "32n", -4);
    k.glassPing("C6", now + 0.08, "32n", -3);
    k.glassPing("E6", now + 0.18, "16n", -4);
    k.glassShimmer(now + 0.19, -7);
  },
  meetUserLeft(now, k) {
    k.glassPing("E6", now, "32n", -3);
    k.glassPing("C6", now + 0.11, "32n", -4);
    k.glassPing("A5", now + 0.23, "16n", -6);
    k.softNoiseSweep(now + 0.04, "down", -19);
  },
  activityStarted(now, k) {
    k.warmPing("G3", now, "16n", -5);
    k.glassPing("D5", now + 0.07, "32n", -4);
    k.glassPing("G5", now + 0.16, "32n", -3);
    k.glassPing("B5", now + 0.26, "32n", -4);
    k.glassPing("D6", now + 0.38, "8n", -6);
    k.glassShimmer(now + 0.39, -7);
    k.softNoiseSweep(now + 0.02, "up", -19);
  },
  activityEnded(now, k) {
    k.glassPing("D6", now, "32n", -4);
    k.glassPing("B5", now + 0.11, "32n", -5);
    k.glassPing("G5", now + 0.23, "32n", -6);
    k.glassPing("D5", now + 0.36, "16n", -8);
    k.warmPing("G3", now + 0.38, "16n", -8);
    k.softNoiseSweep(now + 0.05, "down", -19);
  },
};

/* ------------------------------------------------------------------ sounds already in the original pack beyond the 21 */
export const ORIGINAL_EXTRA = {
  activityUserJoined(now, k) {
    k.warmPing("A3", now, "32n", -6);
    k.glassPing("E5", now + 0.06, "32n", -5);
    k.glassPing("A5", now + 0.15, "32n", -4);
    k.glassPing("C6", now + 0.25, "16n", -6);
    k.glassShimmer(now + 0.26, -8);
    k.softNoiseSweep(now + 0.03, "up", -20);
  },
  activityUserLeft(now, k) {
    k.glassPing("C6", now, "32n", -4);
    k.glassPing("A5", now + 0.1, "32n", -5);
    k.glassPing("E5", now + 0.22, "16n", -7);
    k.warmPing("A3", now + 0.24, "16n", -8);
    k.softNoiseSweep(now + 0.04, "down", -20);
  },
  activityError(now, k) {
    k.glassPing("B4", now, "32n", -3);
    k.glassPing("F4", now + 0.1, "32n", -4);
    k.glassPing("D4", now + 0.22, "16n", -6);
    k.glassShimmer(now + 0.09, -8);
    k.softNoiseSweep(now + 0.04, "down", -18);
  },
  recordingStart(now, k) {
    k.warmPing("C4", now, "16n", -5);
    k.glassPing("C5", now + 0.06, "32n", -4);
    k.glassPing("G5", now + 0.15, "32n", -3);
    k.glassPing("C6", now + 0.26, "16n", -5);
    k.glassShimmer(now + 0.27, -7);
    k.softNoiseSweep(now + 0.03, "up", -19);
  },
  recordingStop(now, k) {
    k.glassPing("C6", now, "32n", -4);
    k.glassPing("G5", now + 0.1, "32n", -5);
    k.glassPing("C5", now + 0.22, "16n", -7);
    k.warmPing("C4", now + 0.24, "16n", -8);
    k.softNoiseSweep(now + 0.04, "down", -19);
  },
};

/* ------------------------------------------------------------------ new sounds in the same glass identity */
export const ADDITIONAL = {
  // F major lift: someone invites you to a meeting.
  invitationIncoming(now, k) {
    k.warmPing("F4", now, "16n", -5);
    k.glassPing("A5", now + 0.07, "32n", -4);
    k.glassPing("C6", now + 0.16, "32n", -3);
    k.glassPing("F6", now + 0.27, "16n", -5);
    k.glassShimmer(now + 0.28, -7);
    k.softNoiseSweep(now + 0.02, "up", -19);
  },
  // The same chord falling back: an invitation was declined.
  invitationDeclined(now, k) {
    k.glassPing("F6", now, "32n", -4);
    k.glassPing("C6", now + 0.1, "32n", -5);
    k.glassPing("A5", now + 0.21, "16n", -7);
    k.warmPing("F4", now + 0.23, "16n", -8);
    k.softNoiseSweep(now + 0.04, "down", -20);
  },
  // Two glass knocks and a lift: someone is asking to join.
  admissionRequest(now, k) {
    k.glassPing("B5", now, "32n", -4);
    k.glassPing("B5", now + 0.14, "32n", -5);
    k.glassPing("E6", now + 0.27, "16n", -5);
    k.glassShimmer(now + 0.28, -8);
  },
  connectionLost(now, k) {
    k.warningBuzz(now, -10);
    k.glassPing("F#5", now + 0.02, "32n", -3);
    k.glassPing("C#5", now + 0.12, "32n", -4);
    k.glassPing("F#4", now + 0.24, "8n", -6);
    k.softNoiseSweep(now + 0.05, "down", -17);
  },
  connectionRestored(now, k) {
    k.softNoiseSweep(now, "up", -18);
    k.glassPing("F#5", now + 0.02, "32n", -3);
    k.glassPing("C#6", now + 0.1, "32n", -3);
    k.glassPing("F#6", now + 0.19, "16n", -5);
    k.glassShimmer(now + 0.2, -7);
  },
  handRaised(now, k) {
    k.glassPing("G5", now, "32n", -5);
    k.glassPing("D6", now + 0.09, "16n", -5);
    k.glassShimmer(now + 0.1, -9);
  },
  chatMessage(now, k) {
    k.glassPing("A6", now, "32n", -8);
    k.glassPing("E6", now + 0.07, "16n", -9);
  },
};

export const ALL_SOUNDS = { ...ORIGINAL, ...ORIGINAL_EXTRA, ...ADDITIONAL };

// The original function name of each sound, for tests and the Sounds settings page.
export const ORIGINAL_FUNCTION = {
  micStart: "playMicStart", mute: "playMute", unmute: "playUnmute", didntHear: "playDidntHear", denied: "playDenied",
  micError: "playMicError", success: "playSuccess", cameraOn: "playCameraOn", cameraOff: "playCameraOff",
  cameraDenied: "playCameraDenied", screenShareStart: "playScreenShareStart", screenShareStop: "playScreenShareStop",
  screenShareDenied: "playScreenShareDenied", testAudio: "playTestAudio", meetJoin: "playMeetJoin", meetLeft: "playMeetLeft",
  meetUserJoin: "playMeetUserJoin", meetUserLeft: "playMeetUserLeft", error: "playError", activityStarted: "playActivityStarted",
  activityEnded: "playActivityEnded", activityUserJoined: "playActivityUserJoined", activityUserLeft: "playActivityUserLeft",
  activityError: "playActivityError", recordingStart: "playRecordingStart", recordingStop: "playRecordingStop",
};

/* ------------------------------------------------------------------ the original processing graph and synthesizers */
// Builds the graph in Tone's current context (an OfflineContext while rendering). `track` receives every
// temporary synthesizer so it can be disposed after rendering instead of with real-time timers.
export function buildGlassAudio(Tone, track = () => {}) {
  const limiter = new Tone.Limiter(-1).toDestination();

  const compressor = new Tone.Compressor({
    threshold: -12,
    ratio: 4,
    attack: 0.003,
    release: 0.12,
  }).connect(limiter);

  const glassReverb = new Tone.Reverb({
    decay: 2.65,
    preDelay: 0.016,
    wet: 0.36,
  }).connect(compressor);

  const brightReverb = new Tone.Reverb({
    decay: 3.2,
    preDelay: 0.022,
    wet: 0.32,
  }).connect(compressor);

  const glassDelay = new Tone.FeedbackDelay({
    delayTime: "32n",
    feedback: 0.14,
    wet: 0.12,
  }).connect(glassReverb);

  const shimmerDelay = new Tone.PingPongDelay({
    delayTime: "16n",
    feedback: 0.12,
    wet: 0.13,
  }).connect(brightReverb);

  const bassDelay = new Tone.FeedbackDelay({
    delayTime: "64n",
    feedback: 0.08,
    wet: 0.08,
  }).connect(glassReverb);

  const masterVolume = new Tone.Volume(0).connect(glassDelay);
  const shimmerVolume = new Tone.Volume(-4).connect(shimmerDelay);
  const bassVolume = new Tone.Volume(-3).connect(bassDelay);
  const noiseVolume = new Tone.Volume(-12).connect(glassReverb);

  const graph = [limiter, compressor, glassReverb, brightReverb, glassDelay, shimmerDelay, bassDelay, masterVolume, shimmerVolume, bassVolume, noiseVolume];

  function disposeLater(nodes) {
    track(nodes);
  }

  function createGlassSynth(volume = -1) {
    const synth = new Tone.FMSynth({
      harmonicity: 3.8,
      modulationIndex: 10,
      oscillator: {
        type: "sine",
      },
      envelope: {
        attack: 0.002,
        decay: 0.34,
        sustain: 0,
        release: 0.3,
      },
      modulation: {
        type: "sine",
      },
      modulationEnvelope: {
        attack: 0.001,
        decay: 0.14,
        sustain: 0,
        release: 0.17,
      },
    }).connect(masterVolume);

    synth.volume.value = volume;
    return synth;
  }

  function createWarmSynth(volume = -2) {
    const synth = new Tone.Synth({
      oscillator: {
        type: "triangle",
      },
      envelope: {
        attack: 0.006,
        decay: 0.2,
        sustain: 0.08,
        release: 0.24,
      },
    }).connect(bassVolume);

    synth.volume.value = volume;
    return synth;
  }

  function createShimmerSynth(volume = -4) {
    const synth = new Tone.MetalSynth({
      frequency: 820,
      envelope: {
        attack: 0.001,
        decay: 0.26,
        release: 0.12,
      },
      harmonicity: 7.5,
      modulationIndex: 20,
      resonance: 3200,
      octaves: 1.9,
    }).connect(shimmerVolume);

    synth.volume.value = volume;
    return synth;
  }

  function glassPing(note, time, duration = "16n", volume = -2) {
    const synth = createGlassSynth(volume);
    synth.triggerAttackRelease(note, duration, time);
    disposeLater([synth], 1900);
  }

  function warmPing(note, time, duration = "16n", volume = -3) {
    const synth = createWarmSynth(volume);
    synth.triggerAttackRelease(note, duration, time);
    disposeLater([synth], 1600);
  }

  function glassShimmer(time, volume = -5) {
    const shimmer = createShimmerSynth(volume);
    shimmer.triggerAttackRelease("32n", time);
    disposeLater([shimmer], 1500);
  }

  function softNoiseSweep(time, type = "up", volume = -16) {
    const noise = new Tone.NoiseSynth({
      noise: {
        type: "pink",
      },
      envelope: {
        attack: 0.008,
        decay: 0.18,
        sustain: 0,
        release: 0.08,
      },
    });

    const filter = new Tone.Filter({
      type: "bandpass",
      frequency: type === "up" ? 950 : 680,
      Q: 8,
    }).connect(noiseVolume);

    noise.volume.value = volume;
    noise.connect(filter);
    noise.triggerAttackRelease("16n", time);

    filter.frequency.rampTo(type === "up" ? 4400 : 180, 0.24, time);
    disposeLater([noise, filter], 1400);
  }

  function warningBuzz(time, volume = -8) {
    const synth = new Tone.MonoSynth({
      oscillator: {
        type: "square",
      },
      filter: {
        Q: 3,
        type: "lowpass",
        rolloff: -24,
      },
      envelope: {
        attack: 0.004,
        decay: 0.12,
        sustain: 0,
        release: 0.08,
      },
      filterEnvelope: {
        attack: 0.002,
        decay: 0.08,
        sustain: 0,
        release: 0.06,
        baseFrequency: 180,
        octaves: 2.2,
      },
    }).connect(bassVolume);

    synth.volume.value = volume;
    synth.triggerAttackRelease("C3", "32n", time);
    synth.triggerAttackRelease("B2", "32n", time + 0.08);
    disposeLater([synth], 1300);
  }

  return {
    ready: Promise.all([glassReverb.ready, brightReverb.ready]),
    kit: { glassPing, warmPing, glassShimmer, softNoiseSweep, warningBuzz },
    dispose() { graph.forEach(node => node.dispose()); },
  };
}

// Seconds rendered per sound: the longest pattern plus the bright reverb's 3.2 s decay, so tails are kept.
export const RENDER_SECONDS = 4.4;
