// Its panel is one of the overlays (svp-overlays.js), which may mount after this runs (svp-render.js still loading or
// not loaded), so it starts once the panel exists
((start) => {
  if (document.getElementById("svpVoiceSearch")) start();
  else window.SVPOverlays?.ready.then(start);
})(() => {
  "use strict";

  const ui = window.MunetiosExpressive;
  const topbar = document.querySelector(".svp-app > .mx-topbar-sticky");
  const panel = document.getElementById("svpVoiceSearch");
  if (!panel) return;
  const status = panel.querySelector("[data-svp-voice-status]");
  const wave = panel.querySelector("[data-svp-voice-wave]");
  const transcript = panel.querySelector("[data-svp-voice-transcript]");
  const stop = panel.querySelector("[data-svp-voice-stop]");
  let session;

  ui.enhance(panel);

  // Microphone cues: start, stop, denied, done, error (custom files from Settings > Advanced, or the built-in sounds)
  function sound(cue) {
    try {
      if (window.SVPMicSounds) Promise.resolve(window.SVPMicSounds.play(cue)).catch(() => {});
    } catch {
      // Audio output can be unavailable while recognition still works.
    }
  }
  function showStatus(key, listening = false) {
    status.dataset.mxI18n = key;
    ui.translate(status);
    wave.hidden = !listening;
  }

  function playStop(active, cue = "stop") {
    if (active.stopPlayed) return;
    active.stopPlayed = true;
    sound(cue);
  }

  function close(active, { focus = false, cue = "stop" } = {}) {
    if (!active || session !== active) return;
    session = null;
    active.form.removeAttribute("data-mx-search-keep-open");
    if (cue) playStop(active, cue);
    active.trigger.setAttribute("aria-expanded", "false");
    panel.hidden = true;
    document.body.append(panel);
    try {
      active.recognition?.abort();
    } catch {
      // The browser may have already ended the session.
    }
    if (focus && active.trigger.isConnected) active.trigger.focus();
  }

  function fail(active, cue = "error") {
    if (session !== active) return;
    close(active, { focus: true, cue: null });
    sound(cue);
    ui.toast(ui.t("svpVoiceSearchFailed"), { type: "error", icon: "mic-off" })?.classList.add("svp-voice-toast");
  }

  function start(trigger) {
    window.SVPMicSounds?.prepare?.();
    const form = trigger.form;
    const active = { form, trigger };
    session = active;
    form.setAttribute("data-mx-search-keep-open", "");
    trigger.setAttribute("aria-expanded", "true");
    transcript.textContent = "";
    transcript.hidden = true;
    stop.disabled = false;
    panel.hidden = false;
    form.append(panel);
    showStatus("svpVoiceSearchStarting");
    ui.translate(panel);
    stop.focus();
    if (!window.SVPRender) {
      sound("start");
      document.addEventListener("svp-render-ready", () => {
        if (session !== active) return;
        close(active, { cue: null });
        start(trigger);
      }, { once: true });
      return;
    }
    try {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        fail(active);
        return;
      }
      const recognition = new SpeechRecognition();
      active.recognition = recognition;
      recognition.lang = ui.locale === "es-419" ? "es-MX" : ui.locale;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.onstart = () => {
        if (session !== active) return;
        active.started = true;
        showStatus("svpVoiceSearchListening", true);
        sound("start");
      };
      recognition.onresult = (event) => {
        if (session !== active) return;
        const results = Array.from(event.results);
        transcript.textContent = results.map((result) => result[0].transcript).join(" ").trim();
        transcript.hidden = !transcript.textContent;
        const query = results.filter((result) => result.isFinal).map((result) => result[0].transcript).join(" ").trim();
        if (!query) return;
        form.elements.q.value = query;
        form.elements.q.dispatchEvent(new Event("input", { bubbles: true }));
        close(active, { focus: true, cue: "done" });
        form.requestSubmit();
      };
      recognition.onerror = ({ error }) => {
        if (active.stopping) close(active, { focus: true });
        else fail(active, error === "not-allowed" || error === "service-not-allowed" ? "denied" : "error");
      };
      recognition.onend = () => {
        if (active.stopping) close(active, { focus: true });
        else fail(active);
      };
      recognition.start();
    } catch {
      fail(active);
    }
  }

  stop.addEventListener("click", () => {
    const active = session;
    if (!active) return;
    if (!active.started) {
      close(active, { focus: true });
      return;
    }
    active.stopping = true;
    stop.disabled = true;
    showStatus("svpVoiceSearchFinishing");
    playStop(active);
    try {
      active.recognition.stop();
    } catch {
      close(active, { focus: true });
    }
  });
  panel.querySelector("[data-svp-voice-close]").addEventListener("click", () => close(session, { focus: true }));

  topbar.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-svp-voice-open]");
    if (!trigger) return;
    if (session?.trigger === trigger) {
      close(session, { focus: true });
      return;
    }
    close(session);
    start(trigger);
  });
  topbar.addEventListener("keydown", (event) => {
    if (!session || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close(session, { focus: true });
  }, true);
  topbar.addEventListener("submit", ({ target }) => {
    if (session?.form === target) close(session);
  }, true);
  topbar.addEventListener("mx-search-close", () => close(session));
  topbar.addEventListener("component-rendered", () => {
    if (session && !session.trigger.isConnected) close(session);
  });
  window.matchMedia("(width < 768px)").addEventListener("change", () => close(session));
  window.addEventListener("popstate", () => close(session));
  window.addEventListener("pagehide", () => close(session));
});
