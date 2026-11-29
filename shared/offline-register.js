(() => {
  const script = document.currentScript;
  if (!("serviceWorker" in navigator) || !script?.dataset.worker) return;
  navigator.serviceWorker.register(script.dataset.worker).catch(() => {});
})();
