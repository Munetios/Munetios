// Live captions. Each person can caption their own speech with the browser's speech recognition and shares
// only the text. Browser speech services may send audio to the browser maker (for example, Chrome sends it to
// Google), so this starts only after explicit consent. Viewing other people's captions needs no consent.
import { t, currentLocale } from "./i18n.js";
import { el, icon, button, dialog, toast, downloadBlob, safeFileName } from "./ui.js";
import { preferences, local } from "./prefs.js";

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const captionsSupported = () => Boolean(Recognition);

export class Captions {
  constructor(meeting) {
    this.meeting = meeting;
    this.lines = [];          // { key, pid, name, text, final, at }
    this.transcript = [];
    this.recognition = null;
    this.speaking = false;
    this.lastSent = 0;
    this.watch = null;
    this.segment = 0;
  }
  async enable() {
    this.render();
    const consent = local.get("captionConsent", null);
    if (!Recognition) { toast(t("captionsViewOnly"), "info"); return; }
    if (consent === false) return;
    if (consent !== true) {
      const accepted = await new Promise(resolve => {
        let result = false;
        const d = dialog({
          title: t("captionConsentTitle"), iconName: "closed_caption", size: "md",
          content: [el("p", { class: "meet-dialog-text", text: t("captionConsentText") }), el("p", { class: "mu-muted", text: t("captionConsentNote") })],
          actions: [button(t("onlyShowOthers"), () => d.close()), button(t("captionMySpeech"), () => { result = true; d.close(); }, { primary: true })],
          onClose: () => resolve(result),
        });
      });
      local.set("captionConsent", accepted);
      if (!accepted) return;
    }
    this.startRecognition();
  }
  startRecognition() {
    if (!Recognition || this.recognition) return;
    this.wantRecognition = true;
    const run = () => {
      const live = this.meeting.media.micLive;
      if (live && !this.recognition) this.spawn();
      else if (!live && this.recognition) { try { this.recognition.stop(); } catch { /* stopped */ } }
    };
    run();
    this.watch = setInterval(run, 1000);
    this.meeting.session.post("/state", { captions: true }).catch(() => {});
  }
  spawn() {
    const recognition = new Recognition();
    recognition.lang = preferences.get().accessibility.captionLanguage || currentLocale();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = event => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript.trim();
        if (!text) continue;
        const now = performance.now();
        if (!result.isFinal && now - this.lastSent < 300) continue;
        this.lastSent = now;
        const id = `s${this.segment}`;
        this.meeting.session.post("/captions", { id, text: text.slice(0, 1000), final: result.isFinal, lang: recognition.lang }).catch(() => {});
        if (result.isFinal) this.segment++;
      }
    };
    recognition.onerror = event => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") { this.wantRecognition = false; clearInterval(this.watch); toast(t("errCaptionsDenied"), "error"); }
      else if (event.error === "network") toast(t("errCaptionsNetwork"), "error");
    };
    recognition.onend = () => { if (this.recognition === recognition) this.recognition = null; };
    try { recognition.start(); this.recognition = recognition; } catch { this.recognition = null; }
  }
  disable() {
    this.wantRecognition = false;
    clearInterval(this.watch);
    this.watch = null;
    if (this.recognition) { const r = this.recognition; this.recognition = null; try { r.stop(); } catch { /* stopped */ } }
    this.meeting.session.post("/state", { captions: false }).catch(() => {});
  }
  onCaption(event) {
    const key = event.pid + ":" + event.id;
    let line = this.lines.find(l => l.key === key);
    if (!line) { line = { key, pid: event.pid, name: event.name, text: "", final: false, at: event.at }; this.lines.push(line); }
    line.text = event.text;
    line.final = event.final;
    if (event.final) this.transcript.push({ name: event.name, text: event.text, at: event.at });
    this.lines = this.lines.slice(-3);
    clearTimeout(this.fadeTimer);
    this.fadeTimer = setTimeout(() => { this.lines = []; this.render(); }, 6000);
    if (this.meeting.captionsView) this.render();
  }
  render() {
    const layer = this.meeting.captionsLayer;
    if (!layer) return;
    layer.replaceChildren(...this.lines.map(line => el("p", { class: "meet-caption-line" + (line.final ? "" : " is-interim") }, el("span", { class: "meet-caption-name", text: line.pid === this.meeting.selfPid ? t("you") : line.name }), el("span", { class: "meet-caption-text", text: line.text }))),
      this.transcript.length ? button(t("downloadTranscript"), () => this.download(), { iconName: "download", class: "meet-caption-download" }) : null);
    layer.setAttribute("aria-label", t("captions"));
    void icon;
  }
  download() {
    const text = this.transcript.map(line => `[${new Date(line.at).toLocaleTimeString()}] ${line.name}: ${line.text}`).join("\n");
    downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${safeFileName(this.meeting.state.title || "Munetios Meet")} captions.txt`);
  }
  destroy() {
    this.wantRecognition = false;
    clearInterval(this.watch);
    if (this.recognition) { const r = this.recognition; this.recognition = null; try { r.stop(); } catch { /* stopped */ } }
    clearTimeout(this.fadeTimer);
  }
}
