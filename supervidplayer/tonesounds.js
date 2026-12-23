// Sounds need Web Audio. Without it (turned off for privacy, Lockdown Mode, some embedded browsers) they're skipped:
// callers use window.unlockAudio?.() and window.playDefaultMicSound?.(), which then do nothing.
if (typeof Tone !== "undefined" && (window.AudioContext || window.webkitAudioContext)) {
  const limiter = new Tone.Limiter(-1).toDestination();

  const compressor = new Tone.Compressor({
    threshold: -18,
    ratio: 3,
    attack: 0.01,
    release: 0.25,
  }).connect(limiter);

  const reverb = new Tone.Reverb({
    decay: 2.5,
    wet: 0.35,
  }).connect(compressor);

  const delay = new Tone.FeedbackDelay({
    delayTime: 0.12,
    feedback: 0.12,
    wet: 0.12,
  }).connect(reverb);

  const mainSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: {
      type: "triangle8",
    },
    envelope: {
      attack: 0.02,
      decay: 0.25,
      sustain: 0.2,
      release: 1.2,
    },
    volume: -11,
  }).connect(delay);

  const chimeSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: {
      type: "sine",
    },
    envelope: {
      attack: 0.005,
      decay: 0.2,
      sustain: 0,
      release: 1.5,
    },
    volume: -11,
  }).connect(delay);

  const bassSynth = new Tone.Synth({
    oscillator: {
      type: "sine",
    },
    envelope: {
      attack: 0.01,
      decay: 0.2,
      sustain: 0,
      release: 0.8,
    },
    volume: -10,
  }).connect(delay);

  const micSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: {
      type: "sine",
    },
    envelope: {
      attack: 0.003,
      decay: 0.08,
      sustain: 0,
      release: 0.25,
    },
    volume: -12,
  }).connect(delay);

  const clickSynth = new Tone.Synth({
    oscillator: {
      type: "triangle",
    },
    envelope: {
      attack: 0.001,
      decay: 0.03,
      sustain: 0,
      release: 0.05,
    },
    volume: -14,
  }).connect(delay);

  const cameraSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "triangle" },
    envelope: { attack: 0.003, decay: 0.1, sustain: 0, release: 0.3 },
    volume: -12,
  }).connect(delay);

  const shareSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "sine" },
    envelope: { attack: 0.003, decay: 0.12, sustain: 0, release: 0.35 },
    volume: -12,
  }).connect(delay);

  const connectingSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "sine4" },
    envelope: { attack: 0.006, decay: 0.16, sustain: 0.08, release: 0.42 },
    volume: -15,
  }).connect(delay);

  async function unlockAudio() {
    if (Tone.context.state !== "running") {
      await Tone.start();
    }
  }

  function stopOldSounds() {
    mainSynth.releaseAll();
    chimeSynth.releaseAll();
    bassSynth.triggerRelease();
    micSynth.releaseAll();
    clickSynth.triggerRelease();
    cameraSynth.releaseAll();
    shareSynth.releaseAll();
    connectingSynth.releaseAll();
  }

  async function playVoiceModeConnecting() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    connectingSynth.triggerAttackRelease("D5", "32n", now);
    connectingSynth.triggerAttackRelease("A5", "32n", now + 0.07);
    connectingSynth.triggerAttackRelease(["D6", "F6"], "16n", now + 0.16);
    chimeSynth.triggerAttackRelease("A6", "64n", now + 0.28);
  }

  async function playVoiceModeStart() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    mainSynth.triggerAttackRelease("C5", "16n", now);
    mainSynth.triggerAttackRelease("E5", "16n", now + 0.08);
    mainSynth.triggerAttackRelease("G5", "8n", now + 0.16);
    chimeSynth.triggerAttackRelease("C6", "16n", now + 0.24);
    chimeSynth.triggerAttackRelease("E6", "32n", now + 0.34);
  }

  async function playVoiceModeStop() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    mainSynth.triggerAttackRelease("G5", "16n", now);
    mainSynth.triggerAttackRelease("E5", "16n", now + 0.08);
    mainSynth.triggerAttackRelease("C5", "8n", now + 0.16);
    bassSynth.triggerAttackRelease("C3", "8n", now + 0.2);
  }

  async function playVoiceModeDenied() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    mainSynth.triggerAttackRelease("F4", "16n", now);
    mainSynth.triggerAttackRelease("D4", "8n", now + 0.1);
    chimeSynth.triggerAttackRelease("A4", "32n", now + 0.18);
  }

  async function playVoiceModeError() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();
    // common, clear error/alert: bright major arpeggio with low bass thud

    clickSynth.triggerAttackRelease("A5", "128n", now);

    mainSynth.triggerAttackRelease(["E5", "Bb5"], "32n", now + 0.02);

    mainSynth.triggerAttackRelease(["C5", "G5"], "16n", now + 0.12);

    cameraSynth.triggerAttackRelease(["Eb4", "C4"], "16n", now + 0.18);

    bassSynth.triggerAttackRelease("C3", "4n", now + 0.15);
  }
  const deniedMicNotes = [["F5", "32n", 0], ["D5", "32n", 0.05], ["B4", "16n", 0.1]];
  const micNotes = {
    start: [["C6", "64n", 0.04], ["E6", "32n", 0.09], ["G6", "32n", 0.14]],
    stop: [["G5", "64n", 0], ["C5", "32n", 0.06]],
    done: [[["C6", "G6"], "32n", 0], ["C7", "32n", 0.08]],
    denied: deniedMicNotes,
    error: deniedMicNotes,
  };

  async function playDefaultMicSound(cue) {
    await unlockAudio();
    const now = Tone.immediate();
    for (const name of Array.isArray(cue) ? cue : [cue]) {
      if (!micNotes[name]) continue;
      if (name === "start") clickSynth.triggerAttackRelease("G5", "64n", now);
      for (const [note, duration, offset] of micNotes[name]) micSynth.triggerAttackRelease(note, duration, now + offset);
    }
  }

  async function playCameraStart() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    cameraSynth.triggerAttackRelease("A4", "64n", now);
    cameraSynth.triggerAttackRelease("D5", "64n", now + 0.06);
    cameraSynth.triggerAttackRelease("A5", "32n", now + 0.12);
  }

  async function playCameraStop() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    cameraSynth.triggerAttackRelease("A5", "64n", now);
    cameraSynth.triggerAttackRelease("D5", "64n", now + 0.06);
    cameraSynth.triggerAttackRelease("A4", "32n", now + 0.12);
  }

  async function playCameraDenied() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    cameraSynth.triggerAttackRelease("E5", "32n", now);
    cameraSynth.triggerAttackRelease("C5", "32n", now + 0.06);
    bassSynth.triggerAttackRelease("A3", "16n", now + 0.1);
  }

  async function playShareStart() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    shareSynth.triggerAttackRelease("D5", "64n", now);
    shareSynth.triggerAttackRelease("A5", "64n", now + 0.05);
    shareSynth.triggerAttackRelease("D6", "32n", now + 0.11);
  }

  async function playShareStop() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    shareSynth.triggerAttackRelease("D6", "64n", now);
    shareSynth.triggerAttackRelease("A5", "64n", now + 0.05);
    shareSynth.triggerAttackRelease("D5", "32n", now + 0.11);
  }

  async function playShareDenied() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    shareSynth.triggerAttackRelease("F5", "32n", now);
    shareSynth.triggerAttackRelease("C5", "32n", now + 0.06);
    bassSynth.triggerAttackRelease("D3", "16n", now + 0.1);
  }
  async function playUnmute() {
    await unlockAudio();
    stopOldSounds();

    const now = Tone.now();

    micSynth.triggerAttackRelease("C5", "64n", now);
    micSynth.triggerAttackRelease("G5", "32n", now + 0.06);
  }
  // The same globals as before the Web Audio check (function declarations inside a block aren't globals)
  Object.assign(window, { unlockAudio, stopOldSounds, playVoiceModeConnecting, playVoiceModeStart, playVoiceModeStop, playVoiceModeDenied, playVoiceModeError, playDefaultMicSound, playCameraStart, playCameraStop, playCameraDenied, playShareStart, playShareStop, playShareDenied, playUnmute });
}
