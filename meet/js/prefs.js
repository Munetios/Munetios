// Munetios Meet preferences: saved on this device and, when signed in, synced to the Munetios Account
// (stored by the Meet API in munetios_meet_preferences). The newest copy wins.
import { api } from "./api.js";

const KEY = "munetiosMeet:prefs";
export const DEFAULTS = Object.freeze({
  general: { language: "system", timeFormat: "auto", dateFormat: "medium", muteOnJoin: false, cameraOffOnJoin: false, confirmLeave: true, linkFormat: "link", admission: "invited", guests: true },
  audio: { micId: "", speakerId: "", inputVolume: 100, outputVolume: 100, noiseSuppression: true, echoCancellation: true, autoGainControl: true, pushToTalk: false },
  video: { cameraId: "", sendResolution: "auto", receiveResolution: "auto", frameRate: 30, mirror: true, background: "none", backgroundImage: "", lighting: false, hardware: "auto", facingMode: "user" },
  sounds: { enabled: true, volume: 80, reduceOverlap: true, categories: { microphone: true, camera: true, screen: true, meeting: true, participants: true, activities: true, recording: true, chat: true, errors: true, invitations: true } },
  appearance: { theme: "system", accent: "", glass: 60, transparency: 50, density: "comfortable", fontSize: 18, reducedMotion: "system", background: "aurora", layout: "auto", controlBar: "bottom", tileSize: 50, hideSelf: false, hideNoVideo: false },
  notifications: { invitations: true, reminders: true, reminderMinutes: 5, chat: true, participants: true, activities: true, recording: true, desktop: false },
  privacy: { keepHistory: true, recordingRetention: "30", rememberName: true },
  accessibility: { captionLanguage: "", captionSize: 24, captionBackground: "dark", captionPosition: "bottom", highContrast: false, shortcuts: true, announcements: true, visualAlerts: true },
  advanced: { lowBandwidth: false, audioOnly: false, showStats: false },
});

const listeners = new Set();
let prefs = load();
let updatedAt = Number(localStorage.getItem(KEY + ":at")) || 0;
let syncTimer = null;
let signedIn = false;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function merge(base, extra) {
  const out = clone(base);
  for (const [section, values] of Object.entries(extra || {})) {
    if (!out[section] || typeof values !== "object" || !values) continue;
    for (const [key, value] of Object.entries(values)) {
      if (!(key in out[section])) continue;
      if (typeof out[section][key] === "object" && out[section][key] && typeof value === "object" && value) out[section][key] = { ...out[section][key], ...value };
      else if (typeof value === typeof out[section][key]) out[section][key] = value;
    }
  }
  return out;
}
function load() {
  try { return merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { return clone(DEFAULTS); }
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); localStorage.setItem(KEY + ":at", String(updatedAt)); } catch { /* storage blocked: preferences last for this visit */ }
}
function notify(section) { for (const listener of listeners) { try { listener(prefs, section); } catch (error) { console.error(error); } } }

export const preferences = {
  get: () => prefs,
  section: name => prefs[name],
  set(section, key, value) {
    if (!prefs[section] || !(key in prefs[section])) return;
    prefs[section][key] = typeof value === "object" && value ? { ...value } : value;
    updatedAt = Date.now();
    persist();
    notify(section);
    scheduleSync();
  },
  resetSection(section) {
    prefs[section] = clone(DEFAULTS[section]);
    updatedAt = Date.now();
    persist(); notify(section); scheduleSync();
  },
  resetAll() {
    prefs = clone(DEFAULTS);
    updatedAt = Date.now();
    persist(); notify("all"); scheduleSync();
  },
  onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  // Called once the account state is known.
  async connect(isSignedIn) {
    signedIn = isSignedIn;
    if (!signedIn) return;
    try {
      const remote = await api.preferences();
      if (remote?.prefs && remote.updatedAt > updatedAt) {
        prefs = merge(DEFAULTS, remote.prefs);
        updatedAt = remote.updatedAt;
        persist();
        notify("all");
      } else if (updatedAt > (remote?.updatedAt || 0)) scheduleSync(0);
    } catch { /* offline: the device copy is used */ }
  },
  clearLocal() {
    try { for (const key of Object.keys(localStorage)) if (key.startsWith("munetiosMeet:")) localStorage.removeItem(key); } catch { /* storage blocked */ }
  },
};

function scheduleSync(delay = 1200) {
  if (!signedIn) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try { await api.savePreferences(prefs); } catch { /* retried on the next change */ }
  }, delay);
}

// Small device-only values (guest name, recent codes) that never sync.
export const local = {
  get(name, fallback = null) { try { const v = localStorage.getItem("munetiosMeet:" + name); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(name, value) { try { localStorage.setItem("munetiosMeet:" + name, JSON.stringify(value)); } catch { /* storage blocked */ } },
  remove(name) { try { localStorage.removeItem("munetiosMeet:" + name); } catch { /* storage blocked */ } },
};
