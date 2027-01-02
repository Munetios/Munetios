/*!
 * New SuperVidPlayer Studio audio library (audio.js): original music, free to use in SuperVidPlayer videos.
 *   SONGS     the ten Recap songs (assets/recap-*.m4a, made by scripts/build-svp-recap-*.py), played and saved as they are
 *   COMPOSED  tracks Studio composes on this device with Web Audio (drums, bass, chords and a seeded melody): nothing is
 *             fetched, each one is rendered with an OfflineAudioContext the first time it's played, and saved as WAV
 * Search, filter by genre, mood and length, play and pause with a seek bar, and download.
 * The video editor's sounds use the same list (S.audioLibrary.tracks and fileFor).
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt } = S;
  const RATE = 44100;
  // name, genre, mood, bpm, file. Each is 3:05 long
  const SONGS = [
    ["Neon Drive", "electronic", "energetic", 100, "neon-drive"],
    ["Confetti", "pop", "happy", 124, "music"],
    ["Sunset Chill", "lofi", "chill", 80, "sunset-chill"],
    ["Island Breeze", "pop", "chill", 106, "island-breeze"],
    ["Big Bounce", "electronic", "happy", 150, "big-bounce"],
    ["Arcade Rush", "electronic", "energetic", 140, "arcade-rush"],
    ["Disco Lights", "funk", "happy", 117, "disco-lights"],
    ["Night Race", "electronic", "energetic", 174, "night-race"],
    ["Starlight", "cinematic", "dreamy", 72, "starlight"],
    ["Victory Lap", "cinematic", "inspiring", 92, "victory-lap"],
  ].map(([name, genre, mood, bpm, file]) => ({ id: name.toLowerCase().replace(/\W+/g, "-"), name, genre, mood, bpm, seconds: 185, file: S.SITE + "assets/recap-" + file + ".m4a" }));
  // name, genre, mood, bpm, root (MIDI), scale, seconds, seed, voicing
  const COMPOSED = [
    ["Glass Harbor", "ambient", "calm", 72, 57, "major", 96, 11, "pad"],
    ["Pinwheel Parade", "pop", "happy", 118, 60, "major", 64, 23, "pluck"],
    ["Late Tram", "lofi", "chill", 82, 62, "dorian", 120, 37, "keys"],
    ["Signal Fires", "cinematic", "dramatic", 90, 50, "minor", 132, 41, "pad"],
    ["Neon Errand", "electronic", "energetic", 128, 57, "minor", 88, 53, "saw"],
    ["Paper Lanterns", "acoustic", "calm", 96, 55, "pentatonic", 72, 67, "pluck"],
    ["Overpass Run", "electronic", "energetic", 140, 52, "phrygian", 60, 71, "saw"],
    ["Kitchen Window", "lofi", "happy", 88, 65, "major", 100, 83, "keys"],
    ["Tidewater", "ambient", "dreamy", 64, 53, "lydian", 150, 97, "pad"],
    ["Brass Compass", "cinematic", "inspiring", 100, 58, "major", 110, 101, "saw"],
    ["Rooftop Garden", "pop", "inspiring", 110, 62, "mixolydian", 76, 113, "pluck"],
    ["Quiet Circuit", "electronic", "dreamy", 100, 60, "dorian", 45, 127, "keys"],
    ["Hillside Letters", "acoustic", "sad", 76, 57, "minor", 98, 131, "pluck"],
    ["Slow Satellites", "ambient", "sad", 60, 48, "minor", 140, 139, "pad"],
    ["Corner Store Groove", "funk", "happy", 104, 55, "mixolydian", 70, 149, "saw"],
    ["Mirror Steps", "funk", "energetic", 112, 52, "dorian", 34, 151, "keys"],
  ].map(([name, genre, mood, bpm, root, scale, seconds, seed, voice]) => ({ id: name.toLowerCase().replace(/\W+/g, "-"), name, genre, mood, bpm, root, scale, seconds, seed, voice }));
  const TRACKS = [...SONGS, ...COMPOSED];
  // What's under a track's name, and what searching looks through
  const about = (track) => [track.file ? t("stRecapSong") : "", t("stGenre_" + track.genre), t("stMood_" + track.mood)].filter(Boolean);
  const matches = (track, words) => !words || [track.name, ...about(track)].some((text) => text.toLocaleLowerCase().includes(words));
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], pentatonic: [0, 2, 4, 7, 9] };
  const PROGRESSIONS = [[0, 5, 3, 4], [0, 3, 4, 3], [0, 4, 5, 3], [5, 3, 0, 4]];
  const GENRES = [...new Set(TRACKS.map((track) => track.genre))];
  const MOODS = [...new Set(TRACKS.map((track) => track.mood))];
  const freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
  function random(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  // ------------------------------------------------------------------ synthesis
  async function renderTrack(track) {
    const ctx = new OfflineAudioContext(2, Math.ceil(track.seconds * RATE), RATE);
    const master = ctx.createDynamicsCompressor();
    const gain = ctx.createGain();
    gain.gain.value = 0.8;
    master.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0.8, Math.max(0, track.seconds - 3));
    gain.gain.linearRampToValueAtTime(0, track.seconds);
    const rand = random(track.seed);
    const scale = SCALES[track.scale];
    const beat = 60 / track.bpm;
    const bar = beat * 4;
    const progression = PROGRESSIONS[track.seed % PROGRESSIONS.length];
    const degree = (step, octave = 0) => track.root + scale[((step % scale.length) + scale.length) % scale.length] + 12 * (octave + Math.floor(step / scale.length));
    const noise = ctx.createBuffer(1, RATE, RATE);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
    const pan = (value) => { const node = ctx.createStereoPanner(); node.pan.value = value; node.connect(master); return node; };
    const left = pan(-0.35), right = pan(0.35), center = pan(0);
    function tone(type, midi, start, length, level, out, { attack = 0.01, release = 0.2, cutoff = 6000 } = {}) {
      const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = freq(midi);
      const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = cutoff;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(level, start + attack);
      env.gain.setValueAtTime(level, Math.max(start + attack, start + length - release));
      env.gain.linearRampToValueAtTime(0, start + length);
      osc.connect(filter).connect(env).connect(out);
      osc.start(start); osc.stop(start + length + 0.05);
    }
    function kick(at) {
      const osc = ctx.createOscillator(); const env = ctx.createGain();
      osc.frequency.setValueAtTime(140, at); osc.frequency.exponentialRampToValueAtTime(42, at + 0.18);
      env.gain.setValueAtTime(0.9, at); env.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
      osc.connect(env).connect(center); osc.start(at); osc.stop(at + 0.32);
    }
    function hat(at, level, out) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const filter = ctx.createBiquadFilter(); filter.type = "highpass"; filter.frequency.value = 7000;
      const env = ctx.createGain(); env.gain.setValueAtTime(level, at); env.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
      src.connect(filter).connect(env).connect(out); src.start(at, rand() * 0.5); src.stop(at + 0.08);
    }
    function snare(at) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = 1800;
      const env = ctx.createGain(); env.gain.setValueAtTime(0.35, at); env.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
      src.connect(filter).connect(env).connect(center); src.start(at, rand() * 0.5); src.stop(at + 0.2);
    }
    const drums = !["ambient"].includes(track.genre);
    const soft = ["acoustic", "lofi"].includes(track.genre);
    const chordType = { pad: "triangle", pluck: "triangle", keys: "sine", saw: "sawtooth" }[track.voice];
    const melodyType = { pad: "sine", pluck: "triangle", keys: "triangle", saw: "square" }[track.voice];
    let melodyStep = 4;
    for (let start = 0, index = 0; start < track.seconds - 0.5; start += bar, index++) {
      const chord = progression[index % progression.length];
      const intro = index < 2, outro = start > track.seconds - bar * 2;
      // chords
      const chordLength = track.voice === "pluck" ? beat : bar;
      for (let hit = 0; hit < bar / chordLength; hit++) {
        for (const step of [0, 2, 4]) tone(chordType, degree(chord + step), start + hit * chordLength, chordLength, track.voice === "saw" ? 0.035 : 0.06, step === 2 ? left : right, { attack: track.voice === "pad" ? 0.6 : 0.01, release: track.voice === "pad" ? 0.8 : 0.25, cutoff: track.voice === "saw" ? 2200 : 5000 });
      }
      // bass
      if (!intro || track.genre === "ambient") for (let b = 0; b < 4; b += track.genre === "funk" ? 0.5 : track.genre === "ambient" ? 4 : 1) {
        const offbeat = track.genre === "funk" && b % 1 ? 7 : 0;
        tone(track.genre === "ambient" ? "sine" : "sawtooth", degree(chord, -2) + offbeat, start + b * beat, track.genre === "ambient" ? bar : beat * 0.45, 0.16, center, { cutoff: 500, release: 0.08 });
      }
      // drums
      if (drums && !intro && !outro) for (let b = 0; b < 4; b++) {
        const at = start + b * beat;
        if (b % 2 === 0 || track.genre === "electronic") kick(at);
        if (b % 2 === 1) snare(at + (soft ? 0.02 : 0));
        hat(at + beat / 2, soft ? 0.05 : 0.08, b % 2 ? left : right);
        if (track.bpm > 110) hat(at, 0.05, right);
      }
      // melody: a seeded walk on the scale, resting now and then
      if (!intro) for (let note = 0; note < 8; note++) {
        if (rand() < 0.3) continue;
        melodyStep += Math.round((rand() - 0.5) * 4);
        melodyStep = Math.max(0, Math.min(scale.length * 2, melodyStep));
        const length = rand() < 0.3 ? beat : beat / 2;
        tone(melodyType, degree(melodyStep, 1), start + note * beat / 2, length, 0.05, note % 2 ? left : right, { cutoff: 4200, release: 0.12 });
      }
    }
    return ctx.startRendering();
  }
  const rendered = new Map();
  function bufferFor(track) {
    if (!rendered.has(track.id)) rendered.set(track.id, renderTrack(track).catch((error) => { rendered.delete(track.id); throw error; }));
    return rendered.get(track.id);
  }
  function wav(buffer) {
    const channels = buffer.numberOfChannels, length = buffer.length, bytes = length * channels * 2;
    const view = new DataView(new ArrayBuffer(44 + bytes));
    const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
    write(0, "RIFF"); view.setUint32(4, 36 + bytes, true); write(8, "WAVE"); write(12, "fmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
    write(36, "data"); view.setUint32(40, bytes, true);
    const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
    let offset = 44;
    for (let i = 0; i < length; i++) for (let c = 0; c < channels; c++) { const sample = Math.max(-1, Math.min(1, data[c][i])); view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true); offset += 2; }
    return new Blob([view], { type: "audio/wav" });
  }

  /** The track as a file: a song as it is, a composed one as WAV. */
  async function fileFor(track) {
    if (!track.file) return new File([wav(await bufferFor(track))], track.name + ".wav", { type: "audio/wav" });
    const response = await fetch(track.file);
    if (!response.ok) throw new Error("audio_unavailable");
    return new File([await response.blob()], track.name + ".m4a", { type: "audio/mp4" });
  }

  // ------------------------------------------------------------------ playback (one track at a time)
  let audio = null; // { track, row, timer } with { element } for a song, or { ctx, source, startedAt } for a composed one
  function stop() {
    if (!audio) return;
    audio.element?.pause();
    try { audio.source?.stop(); } catch { /* already stopped */ }
    clearInterval(audio.timer);
    audio.row?.paint(false);
    void audio.ctx?.close();
    audio = null;
  }
  async function play(track, row, from = 0) {
    stop();
    if (track.file) return playSong(track, row, from);
    const ctx = new AudioContext();
    audio = { ctx, track, row };
    row.paint(true, true);
    let buffer;
    try { buffer = await bufferFor(track); }
    catch { if (audio?.track === track) stop(); S.toast(t("stErrAudioRender"), "error"); return; }
    if (audio?.track !== track || audio.ctx !== ctx) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0, from);
    audio.source = source;
    audio.startedAt = ctx.currentTime - from;
    source.onended = () => { if (audio?.source === source) { row.setProgress(0); stop(); } };
    audio.timer = setInterval(() => { if (audio?.source === source) row.setProgress(ctx.currentTime - audio.startedAt); }, 250);
    row.paint(true);
  }
  // A song starts as soon as enough of its file is here
  async function playSong(track, row, from) {
    const element = new Audio(track.file), mine = audio = { element, track, row };
    element.currentTime = from;
    row.paint(true, true);
    element.addEventListener("ended", () => { if (audio === mine) { audio.row.setProgress(0); stop(); } });
    try { await element.play(); }
    catch { if (audio === mine) { stop(); S.toast(t("stErrAudioRender"), "error"); } return; }
    if (audio !== mine) return;
    mine.timer = setInterval(() => mine.row.setProgress(element.currentTime), 250);
    mine.row.paint(true);
  }

  function render(ctx) {
    const { view, route } = ctx;
    const filters = { q: route.params.get("q") || "", genre: route.params.get("genre") || "", mood: route.params.get("mood") || "", length: route.params.get("length") || "" };
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stAudioTitle" }), h("p", { i18n: "stAudioBody" })])]));
    const setParam = (key, value) => { filters[key] = value; const url = new URL(location.href); if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); S.replaceUrl(url.pathname + url.search, ctx); paint(); };
    const search = S.textInput("stSearchAudio", { value: filters.q, type: "search" });
    let debounce = 0;
    search.input.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => setParam("q", search.input.value.trim()), 200); });
    ctx.onHide(() => { clearTimeout(debounce); search.input.value = filters.q; }); // a search that didn't start yet isn't for the next page
    const toolbar = h("div", { class: "st-toolbar" }, [
      search,
      S.select("stGenre", { value: filters.genre, items: [{ value: "", key: "stAllGenres" }, ...GENRES.map((value) => ({ value, key: "stGenre_" + value }))], onChange: (value) => setParam("genre", value) }),
      S.select("stMood", { value: filters.mood, items: [{ value: "", key: "stAllMoods" }, ...MOODS.map((value) => ({ value, key: "stMood_" + value }))], onChange: (value) => setParam("mood", value) }),
      S.select("stLength", { value: filters.length, items: [{ value: "", key: "stAnyLength" }, { value: "short", key: "stLengthShort" }, { value: "medium", key: "stLengthMedium" }, { value: "long", key: "stLengthLong" }], onChange: (value) => setParam("length", value) }),
    ]);
    const list = h("div", { class: "st-stack", style: "gap:4px", "aria-live": "polite" });
    view.append(h("section", { class: "st-card" }, [toolbar, list, h("p", { class: "st-muted", style: "margin:0", i18n: "stAudioLicense" })]));
    const lengthOf = (seconds) => (seconds < 60 ? "short" : seconds <= 120 ? "medium" : "long");
    function row(track) {
      const button = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-filled" });
      const seek = h("input", { type: "range", min: "0", max: String(track.seconds), step: "1", value: "0", "aria-label": t("stSeekTrack", { name: track.name }) });
      const time = h("span", { class: "st-muted", text: fmt.duration(track.seconds) });
      const download = h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stDownloadTrack", { name: track.name }) }, [icon("download")]);
      const node = h("div", { class: "st-track" }, [button, h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", text: track.name }), h("span", { class: "st-list-sub", text: [...about(track), t("stBpm", { n: fmt.number(track.bpm) })].join(" · ") })]), h("div", { class: "mx-slider st-track-meta" }, [seek]), time, download]);
      node.paint = (playing, loading) => {
        button.replaceChildren(...[icon(loading ? "loader" : playing ? "pause" : "play")].filter(Boolean));
        button.setAttribute("aria-label", t(loading ? "stPreparingTrack" : playing ? "stPauseTrack" : "stPlayTrack", { name: track.name }));
        button.setAttribute("aria-pressed", String(Boolean(playing)));
      };
      node.setProgress = (seconds) => { if (document.activeElement !== seek) seek.value = String(Math.floor(seconds)); seek.setAttribute("aria-valuetext", fmt.duration(seconds)); time.textContent = fmt.duration(seconds) + " / " + fmt.duration(track.seconds); };
      button.addEventListener("click", () => { if (audio?.track === track) stop(); else void play(track, node, Number(seek.value) || 0); });
      seek.addEventListener("change", () => { if (audio?.track === track) void play(track, node, Number(seek.value)); else node.setProgress(Number(seek.value)); });
      download.addEventListener("click", async () => {
        download.disabled = true;
        download.replaceChildren(icon("loader"));
        try {
          const file = await fileFor(track);
          const link = h("a", { href: URL.createObjectURL(file), download: file.name });
          document.body.append(link); link.click(); link.remove();
          setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        } catch { S.toast(t("stErrAudioDownload"), "error"); }
        finally { download.disabled = false; download.replaceChildren(icon("download")); }
      });
      node.paint(audio?.track === track);
      if (audio?.track === track) audio.row = node;
      return node;
    }
    function paint() {
      const q = filters.q.toLocaleLowerCase();
      const items = TRACKS.filter((track) => (!filters.genre || track.genre === filters.genre) && (!filters.mood || track.mood === filters.mood) && (!filters.length || lengthOf(track.seconds) === filters.length) && matches(track, q));
      if (!items.length) { list.replaceChildren(S.stateView({ icon: "search-x", title: "stNoTracks", body: "stNoTracksBody", headingLevel: "h2" })); return; }
      list.replaceChildren(...items.map(row));
    }
    paint();
    if (typeof AudioContext === "undefined" || typeof OfflineAudioContext === "undefined") list.prepend(h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrAudioUnsupported" })]));
    ctx.signal.addEventListener("abort", stop, { once: true });
    ctx.onHide(stop);
  }
  S.audioLibrary = { tracks: TRACKS, fileFor, about, matches };
  S.register("audio", { title: "stAudioLibrary", needsChannel: false, render });
})();
