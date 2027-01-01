/*!
 * New SuperVidPlayer Studio (/studio). bootstrap.js loads this with components/studio.html the first time someone opens it, so
 * the rest of SuperVidPlayer never waits for it. It gets the words in the reader's language, the core, then every section.
 *
 * The words are in lang/<language>.json, one file for each language: scripts/add-svp-studio-strings.cjs adds new ones to all.
 */
const ui = window.MunetiosExpressive;
const pages = window.SVPPages;
const at = (file) => new URL(file, import.meta.url).href;

/* What the browser already has isn't asked for again when a failed start is tried again */
const loaded = window.SVPStudioFiles ||= new Map();
const once = (address, load) => {
  if (!loaded.has(address)) loaded.set(address, load().catch((error) => { loaded.delete(address); throw error; }));
  return loaded.get(address);
};
const script = (address) => once(address, () => new Promise((resolve, reject) => {
  const node = document.createElement("script");
  node.src = address;
  node.async = false; // they run in this order
  node.onload = resolve;
  node.onerror = () => { node.remove(); reject(new Error(`${address} could not load`)); };
  document.head.append(node);
}));
const words = (locale) => once(at(`lang/${locale}.json`), async () => {
  const response = await fetch(at(`lang/${locale}.json`));
  if (!response.ok) throw new Error(`The ${locale} words returned ${response.status}`);
  // Not ui.addStrings(): it writes every text on the page again, also the ones someone changed in the browser's tools
  Object.assign(window.MunetiosExpressiveI18n.strings[ui.locale], await response.json());
});
const style = (address) => once(address, () => new Promise((resolve, reject) => {
  const node = document.createElement("link");
  node.rel = "stylesheet";
  node.href = address;
  node.onload = resolve;
  node.onerror = () => { node.remove(); reject(new Error(`${address} could not load`)); };
  document.head.append(node);
}));

/* The catalog of games, and the note under a new channel, with this SuperVidPlayer's addresses */
let catalog = null;
window.SVPGames ||= Object.freeze({
  load: () => catalog ||= fetch("/supervidplayer/games/catalog.json").then((response) => { if (!response.ok) throw new Error("catalog_unavailable"); return response.json(); }).catch((error) => { catalog = null; throw error; }),
  card(game) {
    const { h } = window.Studio;
    return h("a", { class: "st-list-item", href: pages.explore({ topic: "game", game: game.id }) }, [h("img", { class: "st-game-art", src: game.icon, alt: "", loading: "lazy", width: "56", height: "56" }), h("bdi", { class: "st-list-title", text: game.title })]);
  },
});
window.SVPChannelGuidelines ||= {
  create() {
    const { h, t } = window.Studio;
    const [before, after = ""] = t("svpStGuidelinesNotice", { guidelines: "\u0000" }).split("\u0000");
    return h("p", { class: "st-muted", style: "margin:0" }, [before, h("a", { class: "st-link", href: pages.guidelines(), target: "_blank", rel: "noopener", i18n: "svpCommunityGuidelines" }), after]);
  },
};

const LANGUAGES = ["en-US", "en-GB", "es-419", "es-ES", "fr-FR", "fr-CA", "de", "it", "pt-BR", "pt-PT", "zh-CN", "zh-TW", "ko", "ar", "hi", "co"];
const LIBRARIES = ["svp-thumbnail.js", "svp-upload-limits.js", "svp-captions.js"]; // shared with the current SuperVidPlayer
const SECTIONS = ["kit", "player", "captions", "endscreens", "chapters", "process", "checks", "upload", "composer", "dashboard", "content", "editor", "compose", "editor-stage", "video-edit", "replace", "clips", "safevideo", "charts", "insights", "live-count", "analytics", "community", "subtitles", "channel", "audio", "settings", "copyright", "live", "moderation"];
await Promise.all([
  words(LANGUAGES.includes(ui.locale) ? ui.locale : ui.locale.startsWith("es") ? "es-419" : "en-US"),
  style(at("studio.css")),
  once(at("core.js"), () => import(at("core.js"))).then(() => Promise.all([...LIBRARIES.map((file) => script(`/supervidplayer/${file}`)), ...SECTIONS.map((name) => script(at(`${name}.js`)))])),
]);

export default function setup() {
  window.Studio.start().catch((error) => console.error("SuperVidPlayer Studio could not start", error)).then(async () => {
    await window.SVPSettings.ready;
    if (window.SVPSettings.invalid() && pages.page() === "studio") (await import(new URL("../svp-session.js", import.meta.url).href)).showSignedOut();
  }).catch((error) => console.error("SuperVidPlayer could not say that the session ended", error));
}
