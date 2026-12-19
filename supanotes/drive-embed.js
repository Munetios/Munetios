/*
 * Munetios Drive "New note": Drive opens /supanotes/#/new-note in a frame on the same origin.
 * This shows only SupaNotes' own new-note modal; the note is saved by SupaNotes (with its encrypted sync),
 * then Drive is told the modal closed. Nothing changes when SupaNotes is opened normally.
 */
(function () {
  "use strict";
  if (location.hash !== "#/new-note" || window.parent === window) return;
  try { if (window.parent.location.origin !== location.origin) return; } catch (e) { return; }
  document.documentElement.classList.add("sn-drive-embed");
  const style = document.createElement("style");
  style.textContent = [
    // Only SupaNotes' own dialogs and toasts show; Drive draws the backdrop behind the frame.
    // Same color scheme as the frame element in Drive, so the browser keeps the frame transparent.
    "html.sn-drive-embed{color-scheme:light!important}",
    "html.sn-drive-embed,.sn-drive-embed body{background:transparent!important;background-image:none!important}",
    ".sn-drive-embed body::before,.sn-drive-embed body::after,html.sn-drive-embed::before,html.sn-drive-embed::after{display:none!important}",
    ".sn-drive-embed body>*:not(#newNoteModal,.generic-modal,.mu-list-picker,#snToolMenu,.toast,.mu-toast-stack,script,style){display:none!important}",
    ".sn-drive-embed #newNoteModal,.sn-drive-embed .generic-modal{background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}",
    ".sn-drive-embed .mu-list-picker{z-index:4000;pointer-events:auto}",
  ].join("");
  document.head.appendChild(style);
  const tell = (type, detail) => window.parent.postMessage(Object.assign({ type }, detail || {}), location.origin);
  function start() {
    const modal = document.getElementById("newNoteModal");
    let note = null;
    const save = event => { note = window.SupaNotesFeatures.exportNoteHtml(event.detail); };
    document.addEventListener("supanotes-note-saved", save, { once: true });
    window.SupaNotesApp.openEditor(null);
    const observer = new MutationObserver(() => {
      if (modal.classList.contains("active")) return;
      observer.disconnect();
      document.removeEventListener("supanotes-note-saved", save);
      tell("munetios-supanotes-closed", { note });
    });
    observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
    requestAnimationFrame(() => requestAnimationFrame(() => tell("munetios-supanotes-ready")));
  }
  document.addEventListener("supanotes-ready", () => queueMicrotask(start), { once: true });
})();
