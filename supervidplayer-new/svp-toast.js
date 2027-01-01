/*!
 * New SuperVidPlayer toasts: the Munetios UI v4 ones, at the top right. They slide in to the left with a bar that shows
 * the time left. Pointing at a toast, holding it, or moving the keyboard into it freezes its timer.
 * Loaded after munetios-ui-v4.js; MunetiosExpressive.toast goes through here too.
 */
(() => {
  const v4 = window.MunetiosUI;
  const makeToast = v4.toast;
  const FOREVER = 2 ** 31 - 1; // the longest setTimeout: the bar decides when a toast goes, not v4
  const still = { get matches() { return window.SVPSettings.calm(); } };
  const SPRING = "cubic-bezier(0.22, 1.2, 0.36, 1)";

  // The other toasts glide to their new places instead of jumping
  function glide(stack, change) {
    const before = new Map([...stack.children].map((toast) => [toast, toast.offsetTop]));
    change();
    if (still.matches) return;
    for (const [toast, top] of before) {
      const moved = top - toast.offsetTop;
      if (toast.isConnected && moved) toast.animate({ translate: [`0 ${moved}px`, "0 0"] }, { duration: 350, easing: SPRING });
    }
  }

  function showToast(message, options = {}) {
    const duration = typeof options.duration === "number" ? options.duration : options.actions?.length ? 8000 : 5000;
    const stack = document.querySelector(".mu-toast-stack");
    let toast;
    const make = () => { toast = makeToast(message, { ...options, duration: FOREVER }); };
    if (stack) glide(stack, make);
    else make();
    if (!toast) return toast;

    const away = getComputedStyle(toast).direction === "rtl" ? "calc(-100% - 40px)" : "calc(100% + 40px)";
    const slide = (frames, timing) => toast.animate(still.matches ? { opacity: frames.opacity } : frames, { fill: "both", ...timing });
    slide({ opacity: [0, 1], transform: [`translateX(${away})`, "none"] }, { duration: 500, easing: SPRING });

    const bar = document.createElement("span");
    bar.className = "svp-toast-bar";
    bar.setAttribute("aria-hidden", "true");
    const left = document.createElement("span");
    bar.append(left);
    toast.append(bar);
    const timer = left.animate({ transform: ["scaleX(1)", "scaleX(0)"] }, { duration, fill: "both" });

    let leaving = false;
    function dismiss() {
      if (leaving || !toast.isConnected) return;
      leaving = true;
      timer.cancel();
      left.style.transform = "scaleX(0)";
      toast.inert = true;
      slide({ opacity: [1, 0], transform: ["none", `translateX(${away})`] }, { duration: 260, easing: "ease-in" }).onfinish = () => {
        glide(toast.parentElement, () => toast.remove());
      };
    }
    timer.onfinish = dismiss;

    let pointed = false;
    let focused = false;
    const freeze = () => {
      if (leaving) return;
      const frozen = pointed || focused;
      toast.classList.toggle("is-frozen", frozen);
      if (frozen) timer.pause();
      else timer.play();
    };
    toast.addEventListener("pointerenter", () => { pointed = true; freeze(); });
    for (const type of ["pointerleave", "pointercancel"]) toast.addEventListener(type, () => { pointed = false; freeze(); });
    toast.addEventListener("focusin", () => { focused = true; freeze(); });
    toast.addEventListener("focusout", (event) => { focused = toast.contains(event.relatedTarget); freeze(); });

    const close = toast.querySelector(":scope > .mu-icon-btn");
    close.setAttribute("aria-label", window.MunetiosExpressive?.t("close") || "Close");
    // Before v4's own click, which removes it at once
    close.addEventListener("click", (event) => { event.stopImmediatePropagation(); dismiss(); }, true);
    return toast;
  }

  // MunetiosUI is frozen, so this page gets a copy with these toasts in it
  window.MunetiosUI = Object.freeze(Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(v4),
    toast: { value: showToast, enumerable: true },
  }));

  // The browser blocks site data, and someone made something: once per page (svp-storage.js)
  document.addEventListener("svp-not-saved", () => setTimeout(() => window.MunetiosUI.toast(window.MunetiosExpressive.t("svpNoSaveNote"), { icon: "info", duration: 9000 })));
})();
