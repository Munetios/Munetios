/*!
 * New SuperVidPlayer voice search. index.html loads it, so the microphone works in the fallback top bar too.
 * The microphone button opens a wrapper under the search bar. What you say appears as you speak, and is searched for
 * when you finish. The browser does the listening; nothing is recorded here.
 * The sounds come from scripts/build-svp-mic-sounds.py. Someone can use their own instead (micSounds, for the Settings page).
 */
import { bindTopbarButton } from "./svp-popover.js";

const ui = window.MunetiosExpressive;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const SPEECH = { "es-419": "es-MX", de: "de-DE", it: "it-IT", ko: "ko-KR", ar: "ar-SA", hi: "hi-IN", co: "fr-FR" };
const BARS = 14; // on each side of the microphone
const calm = { get matches() { return window.SVPSettings.calm(); } };
const t = (key) => ui.t(key);

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}

/* ------------------------------------------------------------- sounds */
const CUES = ["start", "stop", "denied", "success"];
let audio = null;
const buffers = {}; // ready to play, one for each
const files = {}; // SuperVidPlayer's own, downloaded once
const EDITION = 1; // raise it when the files change, since browsers keep them

// Someone's own sounds stay in this browser. The current SuperVidPlayer keeps them in the same place, where success is "done".
const slot = (cue) => (cue === "success" ? "done" : cue);
let database = null;
async function stored(mode, work) {
  database ||= new Promise((resolve, reject) => {
    const asked = indexedDB.open("svp-mic-sounds", 1);
    asked.onupgradeneeded = () => { if (!asked.result.objectStoreNames.contains("sounds")) asked.result.createObjectStore("sounds"); };
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
  database.catch(() => { database = null; });
  const change = (await database).transaction("sounds", mode);
  const result = work(change.objectStore("sounds"));
  return new Promise((resolve, reject) => {
    change.oncomplete = () => resolve(result.result);
    change.onerror = change.onabort = () => reject(change.error);
  });
}
const decode = (data) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(data);
export const micSounds = Object.freeze({
  cues: CUES,
  /** { name, size } of someone's own sound, or null. */
  async info(cue) {
    const saved = await stored("readonly", (sounds) => sounds.get(slot(cue))).catch(() => null);
    return saved?.blob instanceof Blob ? { name: saved.name, size: saved.size, blob: saved.blob } : null;
  },
  /** Rejects when this browser can't play the file. */
  async set(cue, file) {
    await decode(await file.arrayBuffer());
    await stored("readwrite", (sounds) => sounds.put({ name: file.name, type: file.type, size: file.size, updatedAt: new Date().toISOString(), blob: file }, slot(cue)));
    delete buffers[cue];
  },
  async clear(cue) {
    await stored("readwrite", (sounds) => sounds.delete(slot(cue)));
    delete buffers[cue];
  },
  async preview(cue) {
    wakeAudio();
    await loadSound(cue).catch(() => {});
    return play(cue);
  },
});

/** SuperVidPlayer's own sound. There's one request for each, and only one that failed is made again. */
function download(cue) {
  if (!files[cue]) {
    files[cue] = fetch(new URL(`assets/mic-${cue}.m4a?v=${EDITION}`, import.meta.url), { cache: "force-cache" })
      .then((response) => { if (!response.ok) throw new Error(`mic-${cue} returned ${response.status}`); return response.arrayBuffer(); });
    files[cue].catch(() => { delete files[cue]; });
  }
  return files[cue];
}
/** Someone's own sound, or SuperVidPlayer's. */
function loadSound(cue) {
  if (!buffers[cue]) {
    const sound = buffers[cue] = micSounds.info(cue).then((mine) => mine.blob.arrayBuffer()).then(decode)
      .catch(async () => decode((await download(cue)).slice(0))); // decoding empties what it's given
    sound.catch(() => { if (buffers[cue] === sound) delete buffers[cue]; }); // tried again next time
  }
  return buffers[cue];
}
const loadSounds = () => { for (const cue of CUES) loadSound(cue).catch(() => {}); };
function wakeAudio() {
  try {
    audio ||= new AudioContext({ latencyHint: "interactive" });
    if (audio.state !== "running") audio.resume().catch(() => {});
  } catch { /* no audio output: voice search works without sound */ }
}
async function play(cue) {
  const asked = performance.now();
  try {
    const buffer = await loadSound(cue);
    if (audio?.state !== "running" || performance.now() - asked > 600) return; // too late to make sense
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.start();
  } catch { /* voice search works without sound */ }
}

/* ------------------------------------------------------------- how loud the voice is */
// Computers whose microphone is already allowed show the real level. Elsewhere a second use of the microphone could
// ask again or interrupt the listening, so the bars follow what the browser says it hears.
async function openMeter() {
  if (!audio || !navigator.userAgentData || navigator.userAgentData.mobile || !navigator.mediaDevices) return null;
  try {
    if ((await navigator.permissions.query({ name: "microphone" })).state !== "granted") return null;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    return {
      read: () => { analyser.getByteFrequencyData(data); return data; },
      close: () => { source.disconnect(); for (const track of stream.getTracks()) track.stop(); },
    };
  } catch { return null; }
}

/* ------------------------------------------------------------- the wrapper */
function build(own, box) {
  const status = el("h2", "svp-voice-status");
  status.setAttribute("role", "status");
  const close = el("button", "mx-icon-btn svp-voice-close", ui.icon("x"));
  close.type = "button";
  close.setAttribute("aria-label", t("close"));
  close.addEventListener("click", () => own.close(true));

  const side = () => el("span", "svp-voice-bars", Array.from({ length: BARS }, () => el("span")));
  const left = side();
  const right = side();
  const face = el("span", "svp-voice-face");
  const stage = el("div", "svp-voice-stage", [left, el("span", "svp-voice-orb", [el("span", "svp-voice-ring"), el("span", "svp-voice-ring"), face]), right]);
  stage.setAttribute("aria-hidden", "true");
  const words = el("p", "svp-voice-words");
  words.dir = "auto";
  const action = el("button", "mx-btn svp-voice-action");
  action.type = "button";
  action.dataset.autofocus = "";
  const panel = el("div", "svp-popover svp-voice", [
    status, close, stage, words, action, el("p", "svp-voice-note", t("svpVoicePrivacy")),
  ]);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("voiceSearch"));

  let state = "";
  let recognition = null;
  let meter = null;
  let heard = "";
  let stopped = false; // the person chose Stop
  let closed = false;
  let frame = 0;
  let level = 0;
  let voice = 0; // how much the browser hears, without a meter

  const ICONS = { starting: "mic", listening: "mic", finishing: "mic", done: "check", problem: "mic-off" };
  function show(next, message) {
    state = next;
    panel.dataset.state = next;
    status.textContent = message;
    face.replaceChildren(ui.icon(ICONS[next]));
    const listening = next === "listening" || next === "starting" || next === "finishing";
    action.hidden = next === "done" || (next === "problem" && !Recognition);
    action.disabled = next === "finishing";
    action.replaceChildren(ui.icon(listening ? "square" : "mic"), el("span", "", t(listening ? "svpVoiceSearchStop" : "svpVoiceAgain")));
  }
  function write(sure, unsure) {
    words.replaceChildren(sure, ...(unsure ? [el("span", "svp-voice-unsure", unsure)] : []));
    words.hidden = !sure && !unsure;
  }

  /* The bars grow with the voice, from the microphone outward */
  function draw(now) {
    frame = requestAnimationFrame(draw);
    const data = meter?.read();
    let target = voice;
    if (data) {
      let sum = 0;
      for (let index = 2; index < 60; index++) sum += data[index];
      target = Math.min(1, sum / 58 / 130);
    }
    level += (target - level) * (target > level ? 0.35 : 0.1);
    voice *= 0.985;
    stage.style.setProperty("--level", level.toFixed(3));
    for (let index = 0; index < BARS; index++) {
      const tone = data ? data[2 + index * 4] / 255 : level * (0.6 + 0.4 * Math.sin(now / 95 + index * 1.7) * Math.sin(now / 170 - index * 0.9));
      const idle = 0.1 + 0.04 * Math.sin(now / 420 - index * 0.55);
      const height = Math.min(1, idle + tone * (1 - index / (BARS * 1.35)));
      right.children[index].style.scale = left.children[BARS - 1 - index].style.scale = `1 ${height.toFixed(3)}`;
    }
  }
  function rest() {
    cancelAnimationFrame(frame);
    frame = 0;
    meter?.close();
    meter = null;
    level = voice = 0;
    stage.style.setProperty("--level", 0);
  }

  function problem(key, cue) {
    recognition = null;
    rest();
    show("problem", t(key));
    if (cue) void play(cue);
  }

  function finish(query) {
    const input = box()?.querySelector("input");
    recognition = null;
    rest();
    write(query);
    show("done", t("svpVoiceDone"));
    void play("success");
    document.dispatchEvent(new CustomEvent("svp-voice-result", { detail: { query } })); // svp-search.js searches for it
    setTimeout(() => {
      if (closed) return;
      own.close(true);
      if (matchMedia("(pointer: fine)").matches) input?.focus({ preventScroll: true }); // on phones this would open the keyboard
    }, 900);
  }

  function listen() {
    heard = "";
    stopped = false;
    write("");
    if (!Recognition) return problem("svpVoiceUnsupported", "denied");
    show("starting", t("svpVoiceSearchStarting"));
    const mine = new Recognition();
    recognition = mine;
    const current = () => !closed && recognition === mine;
    mine.lang = SPEECH[ui.locale] || ui.locale;
    mine.interimResults = true;
    mine.onstart = async () => {
      if (!current()) return;
      if (!stopped) show("listening", t("svpVoiceSearchListening"));
      void play("start");
      if (calm.matches) return;
      frame ||= requestAnimationFrame(draw);
      const opened = await openMeter();
      if (current() && frame) meter = opened;
      else opened?.close();
    };
    mine.onsoundstart = () => { voice = Math.max(voice, 0.3); };
    mine.onspeechstart = () => { voice = Math.max(voice, 0.7); };
    mine.onresult = ({ results }) => {
      if (!current()) return;
      const join = (list) => list.map((result) => result[0].transcript).join(" ").replace(/\s+/g, " ").trim();
      const all = Array.from(results);
      const sure = join(all.filter((result) => result.isFinal));
      const unsure = join(all.filter((result) => !result.isFinal));
      heard = join(all);
      voice = 1;
      if (sure && !unsure) return finish(sure);
      write(sure && `${sure} `, unsure);
    };
    mine.onerror = ({ error }) => {
      if (!current() || error === "aborted") return;
      if (error === "no-speech") problem("svpVoiceNoSpeech", stopped ? null : "stop");
      else if (error === "not-allowed" || error === "service-not-allowed") problem("svpVoiceDenied", "denied");
      else problem(error === "audio-capture" ? "svpVoiceNoMic" : "svpVoiceFailed", "denied");
    };
    mine.onend = () => {
      if (!current()) return;
      if (heard) finish(heard); // some browsers never mark the last words as final
      else problem("svpVoiceNoSpeech", stopped ? null : "stop");
    };
    try { mine.start(); } catch { problem("svpVoiceFailed", "denied"); }
  }

  action.addEventListener("click", () => {
    wakeAudio();
    if (!recognition) return listen();
    if (state === "starting") return own.close(true); // nothing to finish yet
    stopped = true;
    show("finishing", t("svpVoiceSearchFinishing"));
    void play("stop");
    recognition.stop();
  });

  return {
    panel,
    onOpen() {
      wakeAudio();
      void loadSounds();
      listen();
    },
    onClose() {
      closed = true;
      if (state === "listening") void play("stop");
      const active = recognition;
      recognition = null;
      rest();
      try { active?.abort(); } catch { /* it has ended already */ }
    },
  };
}

/* ------------------------------------------------------------- the two microphone buttons */
function bind(buttonId, boxId) {
  const box = () => document.getElementById(boxId);
  return bindTopbarButton(buttonId, (own) => {
    const made = build(own, box);
    return {
      ...made,
      onOpen() {
        document.dispatchEvent(new Event("svp-voice-open"));
        box().setAttribute("data-mx-search-keep-open", ""); // the wrapper is outside the phone search bar
        made.onOpen();
      },
      onClose() {
        box()?.removeAttribute("data-mx-search-keep-open");
        made.onClose();
      },
    };
  }, { copies: false, under: box, keep: false }); // one microphone, so one wrapper
}
const voices = [bind("micBtn", "searchBox"), bind("mobileMicBtn", "mobileSearchBox")];
const closeVoice = () => voices.forEach((voice) => voice.close());

// Ready before anyone opens the microphone, once the page has loaded. Reaching for it only tries what failed again.
if (Recognition) {
  if (document.readyState === "complete") loadSounds(); else addEventListener("load", loadSounds, { once: true });
}
for (const type of ["pointerover", "focusin"]) {
  document.addEventListener(type, (event) => { if (event.target.closest?.("#micBtn, #mobileMicBtn")) loadSounds(); });
}
document.addEventListener("mx-search-close", closeVoice);
document.addEventListener("svp-search-open", closeVoice);
matchMedia("(width < 768px)").addEventListener("change", closeVoice); // the other search bar takes over
addEventListener("pagehide", closeVoice);
