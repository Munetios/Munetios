// Munetios Meet: application shell, routing, and shared services.
import { t, setLanguage } from "./i18n.js";
import { el, dialog, button, toast, menu } from "./ui.js";
import { api } from "./api.js";
import { preferences } from "./prefs.js";
import { sounds } from "./sounds.js";
import { applyAppearance } from "./appearance.js";

const A = window.MunetiosAccount;
const CODE_PATH = /^\/meet\/([a-z]{3}-?[a-z]{4}-?[a-z]{3})\/?$/i;

export const app = {
  account: null,
  config: null,
  view: "loading",
  online: navigator.onLine,
  serverReachable: true,
  meeting: null,             // the active meeting controller, if any
  listeners: new Set(),
  get signedIn() { return Boolean(this.account); },
  on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); },
  emit(type, detail) { for (const listener of this.listeners) { try { listener(type, detail); } catch (error) { console.error(error); } } },
  navigate(path, { replace = false } = {}) {
    if (location.pathname + location.search === path) { void route(); return; }
    history[replace ? "replaceState" : "pushState"]({}, "", path);
    void route();
  },
  showView(name) {
    this.view = name;
    document.body.dataset.view = name;
    for (const id of ["homeView", "historyView", "prejoinView", "waitingView", "meetingView", "endedView"]) {
      const node = document.getElementById(id);
      const visible = id === name + "View";
      node.hidden = !visible;
    }
    document.getElementById("loadingView").hidden = name !== "loading";
    document.getElementById("homeHeader").hidden = name === "meeting";
    const historyButton = document.getElementById("historyButton");
    if (name === "history") historyButton.setAttribute("aria-current", "page"); else historyButton.removeAttribute("aria-current");
  },
};

/* ---------------------------------------------------------------- routing */
let routing = Promise.resolve();
async function route() {
  routing = routing.then(async () => {
    const match = location.pathname.match(CODE_PATH);
    if (app.meeting && app.meeting.active) {
      // Already in a meeting: stay there unless the address points at another meeting.
      if (match && normalize(match[1]) === app.meeting.code) return;
      const leave = await app.meeting.confirmLeave();
      if (!leave) { history.pushState({}, "", `/meet/${app.meeting.code}`); return; }
      await app.meeting.leave({ silentNavigation: true });
    }
    if (!match && /^\/meet\/history\/?$/.test(location.pathname)) {
      const { showHistory } = await import("./home.js");
      await showHistory();
    } else if (match) {
      const { showPrejoin } = await import("./prejoin.js");
      await showPrejoin(normalize(match[1]), new URLSearchParams(location.search));
    } else {
      if (location.pathname !== "/meet/") history.replaceState({}, "", "/meet/");
      const { showHome } = await import("./home.js");
      await showHome();
    }
  }).catch(error => {
    console.error(error);
    toast(t("errGeneric"), "error");
  });
  return routing;
}
export function normalize(code) {
  const letters = String(code).toLowerCase().replace(/[^a-z]/g, "");
  return `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7, 10)}`;
}
window.addEventListener("popstate", () => void route());

/* ---------------------------------------------------------------- header: clock, connection, launcher, help, settings */

async function checkServer() {
  try { app.config = await api.config(); app.serverReachable = true; }
  catch { app.serverReachable = false; }
  renderConnection();
}
function renderConnection() {
  const node = document.getElementById("connectionStatus");
  const text = document.getElementById("connectionText");
  const state = !navigator.onLine ? "offline" : app.serverReachable ? "online" : "serverDown";
  node.dataset.state = state;
  node.hidden = state === "online";
  node.querySelector(".mu-icon").textContent = state === "online" ? "wifi" : state === "offline" ? "wifi_off" : "cloud_off";
  text.textContent = t(state === "online" ? "online" : state === "offline" ? "offline" : "serverUnreachable");
}
window.addEventListener("online", () => { app.online = true; void checkServer(); app.emit("online"); });
window.addEventListener("offline", () => { app.online = false; renderConnection(); app.emit("offline"); });

export function openLauncher() {
  const content = navigator.onLine
    ? el("iframe", { class: "meet-launcher-frame", src: "https://www.munetios.com/apps/", title: t("appLauncher"), loading: "lazy", referrerpolicy: "no-referrer" })
    : el("p", { class: "mu-muted", text: t("appLauncherOffline") });
  dialog({ title: t("appLauncher"), iconName: "apps", className: "meet-launcher-dialog", content: [content] });
}

// Help menu in the top bar, like the rest of Munetios: help center, shortcuts, diagnostics.
export function openHelpMenu(anchor) {
  menu(anchor, [
    { icon: "help_center", label: t("helpCenter"), action: () => openHelp() },
    { icon: "keyboard", label: t("keyboardShortcuts"), action: () => openHelp("shortcuts") },
    { icon: "download", label: t("downloadDiagnostics"), action: async () => { const { downloadDiagnostics } = await import("./diagnostics.js"); downloadDiagnostics(); } },
  ], { label: t("helpFeedback") });
}

export function openHelp(focus) {
  const shortcuts = [
    ["Ctrl + D", t("shortcutMic")], ["Ctrl + E", t("shortcutCamera")], ["Ctrl + Alt + H", t("shortcutHand")],
    ["Ctrl + Alt + C", t("shortcutChat")], ["Ctrl + Alt + P", t("shortcutPeople")], ["Ctrl + Alt + S", t("shortcutShare")],
    ["Ctrl + Alt + A", t("shortcutCaptions")], [t("keySpace"), t("shortcutPushToTalk")], ["Shift + ?", t("shortcutHelp")],
  ];
  const topics = [
    ["videocam", t("helpJoinTitle"), t("helpJoinText")],
    ["lock", t("helpPrivacyTitle"), t("helpPrivacyText")],
    ["mic_off", t("helpDevicesTitle"), t("helpDevicesText")],
    ["fiber_manual_record", t("helpRecordingTitle"), t("helpRecordingText")],
  ];
  const d = dialog({
    title: t("helpFeedback"), iconName: "help", size: "lg",
    content: [
      el("div", { class: "meet-help-topics" }, topics.map(([iconName, title, text]) => el("article", { class: "meet-help-topic" }, el("span", { class: "mu-icon-circle" }, el("span", { class: "mu-icon", "aria-hidden": "true", text: iconName })), el("h3", { text: title }), el("p", { class: "mu-muted", text })))),
      el("h3", { class: "meet-section-title", id: "helpShortcuts", text: t("keyboardShortcuts") }),
      el("dl", { class: "meet-shortcuts" }, shortcuts.map(([keys, label]) => [el("dt", {}, el("kbd", { class: "mu-kbd", text: keys })), el("dd", { text: label })])),
      el("h3", { class: "meet-section-title", text: t("feedbackTitle") }),
      el("p", { class: "mu-muted", text: t("feedbackText") }),
    ],
    actions: [
      button(t("downloadDiagnostics"), async () => { const { downloadDiagnostics } = await import("./diagnostics.js"); downloadDiagnostics(); }, { iconName: "download" }),
      button(t("close"), () => d.close(), { primary: true }),
    ],
  });
  if (focus === "shortcuts") setTimeout(() => document.getElementById("helpShortcuts")?.scrollIntoView({ block: "start" }), 80);
}

export async function openSettings(section = "general") {
  const { showSettings } = await import("./settings.js");
  showSettings(section);
}

/* ---------------------------------------------------------------- boot */
function unlockAudioOnGesture() {
  const unlock = () => {
    sounds.unlock();
    if (sounds.unlocked) for (const type of ["pointerdown", "keydown", "touchend"]) window.removeEventListener(type, unlock, true);
  };
  for (const type of ["pointerdown", "keydown", "touchend"]) window.addEventListener(type, unlock, true);
}

function applyPreferences(section = "all") {
  const p = preferences.get();
  if (section === "all" || section === "general") {
    setLanguage(p.general.language, { timeFormat: p.general.timeFormat, dateFormat: p.general.dateFormat });
    renderConnection();
  }
  if (section === "all" || section === "appearance" || section === "accessibility") applyAppearance(p);
  if (section === "all" || section === "sounds") sounds.configure(p.sounds);
  if (section === "all" || section === "audio") void sounds.setOutputDevice(p.audio.speakerId);
}

async function waitForAccount() {
  if (!A) return null;
  if (A.state.ready) return A.state.account;
  return new Promise(resolve => {
    const off = A.on(() => { if (A.state.ready) { off(); resolve(A.state.account); } });
    setTimeout(() => { off(); resolve(A.state.account || null); }, 4000);
  });
}

async function boot() {
  applyPreferences("all");
  preferences.onChange((_, section) => { applyPreferences(section); app.emit("prefs", section); });
  unlockAudioOnGesture();
  document.getElementById("appLauncherButton").addEventListener("click", openLauncher);
  document.getElementById("helpButton").addEventListener("click", event => openHelpMenu(event.currentTarget));
  document.getElementById("historyButton").addEventListener("click", () => app.navigate("/meet/history"));
  document.getElementById("brandLink").addEventListener("click", event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); app.navigate("/meet/"); } });
  document.getElementById("settingsButton").addEventListener("click", () => void openSettings());
  document.addEventListener("keydown", event => {
    if (event.key === "?" && event.shiftKey && !event.target.closest("input, textarea, [contenteditable]") && preferences.get().accessibility.shortcuts) { event.preventDefault(); openHelp(); }
  });
  const [account] = await Promise.all([waitForAccount(), checkServer()]);
  app.account = account;
  await preferences.connect(Boolean(account));
  A?.on?.(() => {
    const next = A.state.account || null;
    if ((next?.id || null) !== (app.account?.id || null)) {
      app.account = next;
      void preferences.connect(Boolean(next));
      app.emit("account", next);
    }
  });
  await route();
}

void boot();
