/*! SuperVidPlayer Studio start (studio-start.js): runs after every section has registered. */
(() => {
  "use strict";
  const start = () => window.Studio.start().catch((error) => console.error(error));
  // Wait for the translations to be in place, so the first paint is already in the reader's language
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
