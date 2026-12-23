(() => {
  "use strict";

  // General overlays wait for the renderer; Settings and the caption editor remain available.
  let mounted = false;
  let mount;
  const ready = new Promise(resolve => {
    mount = () => {
      const template = document.getElementById("svpOverlayTemplates");
      if (mounted || !template || (!window.SVPRender && window.SVPEntry?.route() !== "settings")) return;
      mounted = true;
      const fragment = template.content.cloneNode(true);
      const overlays = [...fragment.children];
      document.body.append(fragment);
      for (const overlay of overlays) {
        window.MunetiosExpressive.enhance(overlay);
        window.MunetiosExpressive.translate(overlay);
      }
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
          document.body.append(...overlays.filter(overlay => overlay.parentNode === document.body && overlay.hidden && !overlay.matches("[data-svp-note-overlay]")));
        }, { once: true });
      }
      resolve();
    };
    mount();
    if (!mounted) {
      document.addEventListener("svp-render-ready", mount, { once: true });
      document.addEventListener("DOMContentLoaded", mount, { once: true });
      window.addEventListener("svp-early-route", mount);
    }
  });

  const settings = window.SVPSettings;
  const guest = window.SVPGuestHistory;
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;

  async function openHistoryChoice(firstVisit = false) {
    await ready;
    await settings.ready;
    const accountId = settings.getAccountId();
    if (firstVisit && (accountId ? settings.get().historyChoiceMade !== false : guest.hasChoice())) return;
    const modal = document.getElementById("svpWatchHistoryChoice");
    if (!modal.hidden) return;
    modal.querySelector("[data-svp-history-error]").hidden = true;
    controls.openModal(modal.id);
  }

  ready.then(() => {
    const modal = document.getElementById("svpWatchHistoryChoice");
    const buttons = [...modal.querySelectorAll("[data-svp-history-choice]")];
    const error = modal.querySelector("[data-svp-history-error]");
    for (const button of buttons) button.addEventListener("click", async () => {
      const enabled = button.dataset.svpHistoryChoice === "on";
      buttons.forEach(option => { option.disabled = true; });
      error.hidden = true;
      try {
        const accountId = settings.getAccountId();
        if (accountId) {
          const data = await window.SVPApi.request("saveChanges", "/history", {
            method: "PATCH",
            body: { accountId, paused: !enabled, ...(enabled ? { saveHistory: true } : {}) },
          });
          if (!data.settings || settings.getAccountId() !== accountId) throw new Error("History setting unavailable");
          settings.applyHistoryPolicy(data.settings);
        } else guest.setPaused(!enabled);
        if (!modal.hidden) controls.closeModal(modal);
        ui.toast(ui.t(enabled ? "svpHistChoiceOnToast" : "svpHistChoiceOffToast"), { icon: enabled ? "history" : "pause" });
      } catch {
        error.textContent = ui.t("svpHistSaveFailed");
        error.hidden = false;
      } finally {
        buttons.forEach(option => { option.disabled = false; });
      }
    });
    void openHistoryChoice(true);
  });

  window.SVPOverlays = Object.freeze({ ready, mount, openHistoryChoice });
})();
