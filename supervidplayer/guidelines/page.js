(() => {
  "use strict";
  const ui = window.MunetiosExpressive;
  function ready() {
    const locale = new URLSearchParams(location.search).get("lang");
    if (locale) ui.setLocale(locale, { persist: false });
    const update = () => { document.title = ui.t("stGuidelines") + " · SuperVidPlayer"; };
    ui.onLocale(update);
    ui.translate(document);
    update();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else ready();
})();
