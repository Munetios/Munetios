// Shared parts of the organization pages that open outside the console: /admin/new, /admin/join, /admin/setup.
import { setLanguage, t, translatePage } from "./i18n.js";
import { h, icon, clear } from "./ui.js";

export async function boot(titleKey) {
  await setLanguage();
  translatePage();
  document.title = `${t(titleKey)} · Munetios`;
  return document.getElementById("adOnboard");
}

export function card(...children) {
  return h("section.mu-glass.liquid-glass.ad-onboard-card",
    h("div.ad-onboard-brand", h("img", { src: "/munetios-logo-icon.png", alt: "", width: 40, height: 40 }), h("span.mu-topbar-title", { translate: "no" }, "Munetios")),
    ...children);
}

export function show(root, ...children) {
  clear(root, card(...children));
  const heading = root.querySelector("h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus({ preventScroll: true });
}

// Sign-in links that come back to this page (the hash, with any token, stays in the browser).
export function signInLinks(path, { signup = true } = {}) {
  const next = encodeURIComponent(path);
  return h("div.ad-inline-actions",
    h("a.mu-btn.mu-btn-primary", { href: `/signin?continue=${next}${location.hash}` }, icon("login"), h("span", t("signIn"))),
    signup ? h("a.mu-btn", { href: `/signin?mode=signup&continue=${next}${location.hash}` }, icon("person_add"), h("span", t("createMunetiosAccount"))) : null);
}

// The Munetios account client (/account/account-core.js) loads with defer; wait for it before using it.
export function waitForAccount() {
  return new Promise(resolve => {
    if (window.MunetiosAccount?.prepareCredentials) return resolve(window.MunetiosAccount);
    let tries = 0;
    const timer = setInterval(() => {
      if (window.MunetiosAccount?.prepareCredentials || ++tries > 100) { clearInterval(timer); resolve(window.MunetiosAccount || null); }
    }, 50);
  });
}

export function tokenFromHash() {
  const token = new URLSearchParams(location.hash.slice(1)).get("token") || "";
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
