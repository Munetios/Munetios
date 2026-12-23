/*!
 * SuperVidPlayer premiere countdown music (svp-premiere-music.js). Original music made live with Web Audio, so no
 * audio file ships: a calm four-chord loop (soft pad, plucked arpeggio, gentle pulse) at 84 BPM. In the last 10
 * seconds it opens up and ticks each second; at zero a bright chord rings out and fades.
 *   const music = SVPPremiereMusic.create()
 *   music.start()          starts (or waits for the first tap or key press if the browser blocks sound)
 *   music.final(on)        last-10-seconds mode: brighter, with a tick on each second
 *   music.tick()           one tick (called once a second in final mode)
 *   music.finale()         the start chord, then fades out by itself
 *   music.stop(fade)       fades out over `fade` seconds (default 0.6) and releases the audio
 *   SVPPremiereMusic.enabled() / setEnabled(on)   the viewer's choice, kept on this device (on by default)
 */
(function () {
  "use strict";
  if (window.SVPPremiereMusic) return;
  const KEY = "svp-premiere-music";
  const BPM = 84, BEAT = 60 / BPM, BAR = BEAT * 4;
  // Fmaj9 – Am7 – Dm9 – Bbmaj7(#11): MIDI notes (pad voicing, bass)
  const CHORDS = [
    { pad: [65, 69, 72, 76, 79], bass: 41 },
    { pad: [64, 67, 69, 72, 76], bass: 45 },
    { pad: [62, 65, 69, 72, 76], bass: 38 },
    { pad: [62, 65, 70, 74, 76], bass: 46 },
  ];
  const ARP = [0, 2, 4, 3, 1, 3, 4, 2];
  const freq = midi => 440 * Math.pow(2, (midi - 69) / 12);
  const storage = () => window.SVPStorage?.local || window.localStorage;

  function enabled() { try { return storage().getItem(KEY) !== "off"; } catch { return true; } }
  function setEnabled(on) { try { storage().setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ } }

  function create() {
    const Context = window.AudioContext || window.webkitAudioContext;
    let ctx = null, master = null, filter = null, scheduler = 0, nextBar = 0, bar = 0, isFinal = false, stopped = false, waiting = null;
    const listeners = new Set();
    const notify = () => listeners.forEach(fn => { try { fn(api.state()); } catch { /* listener */ } });

    function setup() {
      if (ctx || !Context) return Boolean(ctx);
      ctx = new Context();
      master = ctx.createGain();
      master.gain.value = 0;
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 1400;
      filter.Q.value = 0.6;
      // A little space: two short feedback delays read as a soft room
      const wet = ctx.createGain(); wet.gain.value = 0.22;
      for (const [time, amount] of [[0.23, 0.32], [0.37, 0.26]]) {
        const delay = ctx.createDelay(1); delay.delayTime.value = time;
        const feedback = ctx.createGain(); feedback.gain.value = amount;
        const tone = ctx.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 2400;
        filter.connect(delay); delay.connect(tone); tone.connect(feedback); feedback.connect(delay); tone.connect(wet);
      }
      filter.connect(master); wet.connect(master);
      master.connect(ctx.destination);
      ctx.addEventListener?.("statechange", notify);
      return true;
    }

    function voice(type, frequency, start, length, peak, { attack = 0.02, release = 0.4, detune = 0, to = filter } = {}) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = type; osc.frequency.value = frequency; osc.detune.value = detune;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + attack);
      gain.gain.setValueAtTime(peak, Math.max(start + attack, start + length - release));
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(gain); gain.connect(to);
      osc.start(start); osc.stop(start + length + 0.05);
    }

    function scheduleBar(time) {
      const chord = CHORDS[bar % CHORDS.length];
      // Pad: two slightly detuned triangles per note, slow swell
      for (const note of chord.pad) {
        voice("triangle", freq(note), time, BAR + 0.3, 0.035, { attack: 0.8, release: 0.9, detune: -6 });
        voice("triangle", freq(note), time, BAR + 0.3, 0.03, { attack: 0.9, release: 0.9, detune: 7 });
      }
      // Bass on beats 1 and 3
      voice("sine", freq(chord.bass), time, BEAT * 1.8, 0.16, { attack: 0.01, release: 0.5 });
      voice("sine", freq(chord.bass), time + BEAT * 2, BEAT * 1.8, 0.12, { attack: 0.01, release: 0.5 });
      // Plucked arpeggio in eighths, an octave up
      ARP.forEach((step, index) => {
        const note = chord.pad[step % chord.pad.length] + 12;
        voice("sine", freq(note), time + index * BEAT / 2, BEAT * 0.9, index % 2 ? 0.035 : 0.05, { attack: 0.005, release: 0.35 });
      });
      // Soft pulse on every beat (a muted, low thump)
      for (let beat = 0; beat < 4; beat++) {
        const start = time + beat * BEAT;
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.frequency.setValueAtTime(110, start); osc.frequency.exponentialRampToValueAtTime(45, start + 0.18);
        gain.gain.setValueAtTime(isFinal ? 0.22 : 0.12, start); gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain); gain.connect(master); osc.start(start); osc.stop(start + 0.25);
      }
      bar++;
    }

    function run() {
      while (nextBar < ctx.currentTime + 0.6) { scheduleBar(nextBar); nextBar += BAR; }
    }

    function begin() {
      if (stopped || scheduler) return;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0.5, now + 2.5);
      nextBar = now + 0.08;
      run();
      scheduler = setInterval(run, 120);
      notify();
    }

    // Browsers allow sound only after the viewer interacts with the page
    function waitForGesture() {
      if (waiting) return;
      waiting = () => {
        removeWaiting();
        ctx.resume().then(begin, () => {});
      };
      for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, waiting, { capture: true, once: true });
      notify();
    }
    function removeWaiting() {
      if (!waiting) return;
      for (const type of ["pointerdown", "keydown"]) document.removeEventListener(type, waiting, { capture: true });
      waiting = null;
    }

    const api = {
      supported: Boolean(Context),
      start() {
        stopped = false;
        if (!setup()) return;
        if (ctx.state === "running") begin();
        else ctx.resume().then(() => { if (ctx.state === "running") begin(); else waitForGesture(); }, waitForGesture);
        // Some browsers keep the promise pending while blocked
        setTimeout(() => { if (ctx && ctx.state !== "running" && !stopped) waitForGesture(); }, 300);
      },
      final(on) {
        if (isFinal === on) return;
        isFinal = on;
        if (!ctx) return;
        const now = ctx.currentTime;
        filter.frequency.cancelScheduledValues(now);
        filter.frequency.setValueAtTime(filter.frequency.value, now);
        filter.frequency.linearRampToValueAtTime(on ? 5200 : 1400, now + (on ? 8 : 1));
      },
      tick() {
        if (!ctx || ctx.state !== "running" || stopped) return;
        const now = ctx.currentTime + 0.01;
        voice("square", 1760, now, 0.06, 0.05, { attack: 0.002, release: 0.05, to: master });
        voice("sine", 880, now, 0.12, 0.08, { attack: 0.002, release: 0.1, to: master });
      },
      finale() {
        if (!ctx || ctx.state !== "running" || stopped) return;
        clearInterval(scheduler); scheduler = 0;
        const now = ctx.currentTime + 0.02;
        filter.frequency.cancelScheduledValues(now);
        filter.frequency.setValueAtTime(6000, now);
        // Fmaj9 spread wide, with a shimmer on top
        for (const note of [41, 53, 60, 65, 69, 72, 76, 79, 84]) voice("triangle", freq(note), now, 3.2, 0.05, { attack: 0.01, release: 2.6 });
        for (const note of [88, 91, 96]) voice("sine", freq(note), now + 0.05, 2.4, 0.025, { attack: 0.3, release: 1.8 });
        api.stop(3.4);
      },
      stop(fade = 0.6) {
        stopped = true;
        removeWaiting();
        clearInterval(scheduler); scheduler = 0;
        if (!ctx) { notify(); return; }
        const closing = ctx, gain = master;
        const now = closing.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + fade);
        setTimeout(() => closing.close().catch(() => {}), (fade + 0.2) * 1000);
        ctx = null; master = null; filter = null; bar = 0;
        notify();
      },
      // "playing", "blocked" (waiting for a tap) or "off"
      state() { return !ctx || stopped ? "off" : ctx.state === "running" && scheduler ? "playing" : "blocked"; },
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    return api;
  }

  window.SVPPremiereMusic = Object.freeze({ create, enabled, setEnabled });
})();
