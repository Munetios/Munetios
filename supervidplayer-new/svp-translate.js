/*!
 * New SuperVidPlayer auto-translated captions: Settings › Captions › Auto-translate. The server makes a translation once
 * for everyone, so the first person waits a little. The choice is kept in this browser, shared with the current
 * SuperVidPlayer, and used for the next videos too. Captions that already are in that language are used instead.
 */
import { languageName } from "./svp-player.js";
import { request } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);
const PATH = "/captions/translate";
const KEY = "svp-caption-translate";
const kept = () => { try { const value = JSON.parse(localStorage.getItem(KEY)); return typeof value === "string" ? value : ""; } catch { return ""; } };
const keep = (value) => { try { if (value) localStorage.setItem(KEY, JSON.stringify(value)); else localStorage.removeItem(KEY); } catch { /* storage is blocked */ } };
const percent = (value) => new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(value);

/** The same rules as the server's: zh-TW is zh-Hant, and pt-PT stays apart from pt. */
function base(code) {
  const [first, ...rest] = String(code || "").split(/[-_]/);
  const lower = first.toLowerCase();
  if (lower === "zh") return /hant|tw|hk|mo/i.test(rest.join("-")) ? "zh-Hant" : "zh-Hans";
  if (lower === "pt") return /^pt$/i.test(rest[0] || "") ? "pt-PT" : "pt";
  return { nb: "no", nn: "no", iw: "he", in: "id", fil: "tl" }[lower] || lower;
}

let languages = null; // { available, codes }
let asking = null;
const loadLanguages = () => (asking ||= request(`${PATH}/languages`).then((data) => { languages = { available: data.available !== false, codes: [...new Set(data.languages || [])] }; })
  .catch((error) => { console.error("SuperVidPlayer could not load the caption languages", error); languages = { available: false, codes: [] }; asking = null; }));

export class Translator {
  constructor(player) {
    this.player = player;
    this.reset();
  }
  reset() {
    this.work?.abort();
    this.work = null;
    this.target = "";
    this.status = "";
    this.progress = 0;
    this.track = null; // the translation, once it's here
    this.from = null;
  }
  /** What to translate from: the captions that show, else the creator's own, else the first. */
  source() {
    const { track, tracks } = this.player;
    return (track && !track.translated ? track : tracks.includes(this.from) ? this.from : null) || tracks.find((one) => one.kind === "manual") || tracks[0] || null;
  }
  get available() { return !this.player.offline && !this.player.live && this.player.tracks.length > 0; }
  get value() {
    if (!this.target) return t("playerTranslateOff");
    if (this.status === "working") return t("playerTranslatingShort", { percent: percent(this.progress) });
    return this.status === "failed" ? t("playerTranslateFailedShort") : languageName(this.target);
  }
  off() {
    const from = this.source();
    const showed = this.player.track?.translated;
    this.reset();
    keep("");
    if (showed) this.player.chooseTrack(from);
    this.player.refresh();
  }
  /** Someone chose captions by themselves. */
  picked(track) {
    if (!track || track.translated || !this.target) return;
    this.reset();
    keep("");
  }
  /** Another video's captions: the language chosen before goes on. */
  arrived() {
    this.reset();
    const wanted = kept();
    const { track } = this.player;
    if (wanted && track && this.available && base(track.language) !== wanted) void this.choose(wanted, true);
  }
  async choose(to, quiet = false) {
    const { player } = this;
    const from = this.source();
    this.reset();
    if (!from || !player.video) return;
    if (!quiet) keep(to);
    const same = player.tracks.filter((one) => base(one.language) === to);
    const ready = same.find((one) => one.kind === "manual") || same[0];
    if (ready) return player.showTrack(ready);
    const work = this.work = new AbortController();
    Object.assign(this, { target: to, status: "working", from });
    const values = { video: player.video.id, language: from.language, kind: from.kind === "auto" ? "auto" : "manual", to };
    const start = () => request(PATH, { method: "POST", body: values, signal: work.signal });
    let told = quiet;
    player.refresh();
    try {
      let data = await start();
      while (data.state !== "ready") {
        if (data.state === "failed") throw new Error("the translation failed");
        this.progress = Number(data.progress) || 0;
        if (!told) { told = true; ui.toast(t("playerTranslating", { language: languageName(to) }), { icon: "languages" }); }
        player.refresh();
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (work.signal.aborted) return;
        data = data.state === "none" ? await start() : await request(`${PATH}?${new URLSearchParams(values)}`, { signal: work.signal });
      }
      if (work.signal.aborted) return;
      this.status = "ready";
      this.track = { ...data.track, language: data.track.language || to, translated: true };
      // Someone may have turned captions off while this was made
      if (player.track || !quiet) player.showTrack(this.track);
      if (!quiet) ui.toast(t("playerTranslateReady", { language: languageName(to) }), { icon: "languages" });
    } catch (error) {
      if (work.signal.aborted) return;
      console.error("SuperVidPlayer could not translate the captions", error);
      this.status = "failed";
      if (!quiet) ui.toast(t({ translation_unavailable: "playerTranslateUnavailable", unsupported_language: "playerTranslateUnsupported" }[error.code] || "playerTranslateFailed"), { type: "error" });
    }
    player.refresh();
  }
  /** The page in the player's settings. `row` and `list` make its rows. */
  page({ row, list }) {
    const from = this.source();
    const say = (text) => { const node = document.createElement("p"); node.className = "svp-search-explain"; node.textContent = text; return node; };
    const nodes = [from ? say(t("playerTranslateNote", { language: languageName(from.language) })) : null];
    const off = row(null, t("playerTranslateOff"), "", () => this.off(), { checked: !this.target });
    if (!languages) {
      void loadLanguages().then(() => this.player.refresh());
      return [...nodes, list(off), say(t("playerTranslateLoading"))];
    }
    if (!languages.available) return [...nodes, list(off), say(t("playerTranslateUnavailable"))];
    const mine = base(ui.locale);
    const order = new Intl.Collator(ui.locale);
    const names = languages.codes.filter((code) => !from || base(from.language) !== code).map((code) => [code, languageName(code)])
      .sort(([a, one], [b, two]) => (b === mine) - (a === mine) || order.compare(one, two)); // this person's own language first
    return [...nodes, list(off, ...names.map(([code, name]) => row(null, name, this.target === code && this.status !== "ready" ? this.value : "", () => void this.choose(code), { checked: this.target === code })))];
  }
}
