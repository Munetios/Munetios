/*
 * Munetios public site pages: app overviews (window.MunetiosOverview config) and shared header, footer, language,
 * theme, and session handling for the Help Center (window.MunetiosSite).
 * Only the chosen language file is downloaded. No cookies are set and nothing is tracked; the session check only
 * decides whether to show "Sign in" or "Open {app}".
 */
(function () {
  "use strict";
  const Locales = window.MunetiosLocales;
  const Links = window.MunetiosAppLinks;
  const I = window.MunetiosSiteI18n;
  const english = I.catalogs["en-US"];
  const LANG_KEY = "munetiosLanguage";
  const BASE = { en: null, es: "es", fr: "fr", de: "de", it: "it", pt: "pt", zh: "zh", ko: "ko", ar: "ar", hi: "hi", co: "co" };
  const script = document.currentScript;
  const root = new URL("site-i18n/", script ? script.src : location.href).href;
  let locale = "en-US";
  let dict = english;
  const listeners = new Set();
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = name => `<span class="mu-icon" aria-hidden="true">${esc(name)}</span>`;

  function t(key, vars) {
    if (vars && typeof vars.count === "number" && vars.count === 1 && typeof (dict[key + "_one"] ?? english[key + "_one"]) === "string") key += "_one";
    let text = typeof dict[key] === "string" ? dict[key] : typeof english[key] === "string" ? english[key] : key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(typeof vars[name] === "number" ? new Intl.NumberFormat(locale).format(vars[name]) : vars[name]) : m));
    return text;
  }
  function stored() { try { return localStorage.getItem(LANG_KEY) || ""; } catch { return ""; } }
  function loadScript(src) {
    return new Promise(resolve => {
      const tag = document.createElement("script");
      tag.src = src; tag.onload = () => resolve(true); tag.onerror = () => resolve(false);
      document.head.appendChild(tag);
    });
  }
  async function setLanguage(pref) {
    const query = new URLSearchParams(location.search).get("hl");
    const wanted = pref || query || stored();
    locale = (Locales && ((wanted && Locales.resolve(wanted)) || Locales.detect())) || "en-US";
    const base = BASE[locale.split("-")[0]];
    if (base && !I.lang[base]) await loadScript(root + base + ".js");
    const catalog = { "en-US": english };
    if (base && I.lang[base]) catalog[base] = I.lang[base];
    dict = Locales ? Locales.compose(catalog, {}, { es: "419", pt: "BR" })[locale] || english : english;
    document.documentElement.lang = locale;
    document.documentElement.dir = Locales?.dir?.(locale) || "ltr";
    translate(document);
    listeners.forEach(fn => { try { fn(locale); } catch (error) { console.error(error); } });
    return locale;
  }
  function translate(scope) {
    scope.querySelectorAll("[data-i18n]").forEach(node => { node.textContent = t(node.dataset.i18n); });
    scope.querySelectorAll("[data-i18n-aria]").forEach(node => node.setAttribute("aria-label", t(node.dataset.i18nAria)));
    scope.querySelectorAll("[data-i18n-placeholder]").forEach(node => { node.placeholder = t(node.dataset.i18nPlaceholder); });
  }

  /* ------------------------------------------------------------ session (decides Sign in vs. Open) */
  let sessionPromise = null;
  function session() {
    if (!sessionPromise) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      sessionPromise = fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
        .then(response => (response.ok ? response.json() : null)).then(data => data?.account || null).catch(() => null).finally(() => clearTimeout(timer));
    }
    return sessionPromise;
  }

  /* ------------------------------------------------------------ header and footer */
  function continueTarget(fallback) {
    return Links.safeContinue(new URLSearchParams(location.search).get("continue"), fallback);
  }
  function signInHref(target) { return "/signin?continue=" + encodeURIComponent(target); }
  function header(config) {
    const nav = (config.nav || []).map(([id, key, href]) => `<a href="${esc(href || "#" + id)}" data-nav="${esc(id)}">${esc(t(key))}</a>`).join("");
    const target = continueTarget(config.continueTo || "/");
    const actions = config.actions === false ? "" : `
      <a class="mu-btn mu-site-hide-narrow" data-site="signin" href="${esc(signInHref(target))}">${icon("login")}<span>${esc(t("signIn"))}</span></a>
      ${config.secondary ? `<a class="mu-btn mu-btn-primary" data-site="secondary" href="${esc(config.secondary.href)}">${esc(t(config.secondary.key))}</a>` : ""}
      <a class="mu-btn mu-btn-primary" data-site="open" href="${esc(config.openHref || target)}" hidden>${esc(t("openApp", { app: config.short || config.name }))}${icon("arrow_forward")}</a>`;
    return `<header class="mu-site-header">
      <a class="mu-site-brand" href="${esc(config.homeHref || "#top")}"><img src="${esc(config.logo)}" alt="" width="40" height="40"><span translate="no">${esc(config.name)}</span></a>
      ${nav ? `<nav class="mu-site-nav" id="siteNav" aria-label="${esc(config.name)}">${nav}</nav>` : "<span></span>"}
      <div class="mu-site-actions">${actions}
        ${nav ? `<button type="button" class="mu-icon-btn mu-site-menu-btn" data-mu-site-menu aria-controls="siteNav" aria-expanded="false" aria-label="${esc(t("menu"))}">${icon("menu")}</button>` : ""}
      </div>
    </header>`;
  }
  async function applySession(config, scope) {
    const account = await session();
    if (!account) return;
    scope.querySelectorAll('[data-site="signin"], [data-site="secondary"]').forEach(node => { node.hidden = true; });
    scope.querySelectorAll('[data-site="open"]').forEach(node => { node.hidden = false; });
    scope.querySelectorAll("[data-site-signed-out]").forEach(node => { node.hidden = true; });
    scope.querySelectorAll("[data-site-signed-in]").forEach(node => { node.hidden = false; });
  }
  function footer() {
    const app = (id, name) => `<li><a href="${esc(Links.url(id))}" translate="no">${esc(name)}</a></li>`;
    const languages = (Locales?.LOCALES || [{ code: "en-US", name: "English (United States)" }])
      .map(l => `<option value="${esc(l.code)}"${l.code === locale ? " selected" : ""}>${esc(l.name)}</option>`).join("");
    const pref = window.MunetiosUI?.theme.get() || "system";
    return `<footer class="mu-site-footer"><div class="mu-site-footer-inner">
      <div class="mu-site-footer-columns">
        <section><h2>${esc(t("footerApps"))}</h2><ul>${app("mail", "Munetios Mail")}${app("drive", "Munetios Drive")}${app("omniwrite", "Munetios OmniWrite")}${app("calendar", "Munetios Calendar")}${app("classroom", "Munetios Classroom")}${app("meet", "Munetios Meet")}</ul></section>
        <section><h2>${esc(t("allApps"))}</h2><ul>${app("photos", "Munetios Photos")}${app("tasks", "Munetios Tasks")}${app("supanotes", "Munetios SupaNotes")}${app("maps", "Munetios Maps")}${app("webfilter", "Munetios WebFilter")}${app("weather", "Munetios Weather")}</ul></section>
        <section><h2>${esc(t("footerHelp"))}</h2><ul><li><a href="${esc(Links.url("help"))}">${esc(t("helpCenter"))}</a></li><li><a href="${esc(Links.url("help", "#/c/troubleshooting"))}">${esc(t("help_cat_troubleshooting"))}</a></li><li><a href="${esc(Links.url("help", "#/c/accessibility"))}">${esc(t("help_cat_accessibility"))}</a></li><li><a href="${esc(Links.url("wiki"))}" translate="no">${esc(t("wiki"))}</a></li></ul></section>
        <section><h2>${esc(t("footerLegal"))}</h2><ul><li><a href="https://www.munetios.com/policies/#privacy">${esc(t("privacyPolicy"))}</a></li><li><a href="https://www.munetios.com/policies/#terms">${esc(t("termsOfService"))}</a></li><li><a href="${esc(Links.url("help", "#/c/privacy"))}">${esc(t("help_cat_privacy"))}</a></li><li><a href="${esc(Links.url("search"))}" translate="no">Munetios</a></li></ul></section>
      </div>
      <div class="mu-site-footer-bottom">
        <span>${esc(t("copyright", { year: new Date().getFullYear() }))}</span>
        <div class="mu-site-footer-controls">
          <div class="mu-field"><label class="mu-field-label" for="siteLanguage">${esc(t("language"))}</label><select class="mu-select" id="siteLanguage">${languages}</select></div>
          <div class="mu-field"><label class="mu-field-label" for="siteTheme">${esc(t("theme"))}</label><select class="mu-select" id="siteTheme">
            <option value="system"${pref === "system" ? " selected" : ""}>${esc(t("themeSystem"))}</option><option value="light"${pref === "light" ? " selected" : ""}>${esc(t("themeLight"))}</option><option value="dark"${pref === "dark" ? " selected" : ""}>${esc(t("themeDark"))}</option></select></div>
        </div>
      </div>
    </div></footer>`;
  }
  function mountFooter(node, onChange) {
    node.innerHTML = footer();
    node.querySelectorAll("select.mu-select").forEach(select => window.MunetiosUI?.enhanceSelect?.(select));
    node.querySelector("#siteLanguage").addEventListener("change", async event => {
      try { localStorage.setItem(LANG_KEY, event.target.value); } catch { /* storage blocked: this page only */ }
      await setLanguage(event.target.value);
      onChange?.();
    });
    node.querySelector("#siteTheme").addEventListener("change", event => window.MunetiosUI?.theme.set(event.target.value));
  }
  function offlineNotice(node) {
    const update = () => {
      node.innerHTML = navigator.onLine === false ? `<div class="mu-alert is-warning" role="status">${icon("wifi_off")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("offline"))}</span></div></div>` : "";
    };
    update();
    addEventListener("online", update); addEventListener("offline", update);
    listeners.add(update);
  }

  /* ------------------------------------------------------------ overview pages */
  function feature([iconName, title, text]) {
    return `<article class="mu-feature"><span class="mu-icon-circle">${icon(iconName)}</span><h3>${esc(t(title))}</h3><p>${esc(t(text))}</p></article>`;
  }
  function section(s) {
    const head = `<header>${s.eyebrow ? `<span class="mu-eyebrow">${icon(s.eyebrow)}</span>` : ""}<h2>${esc(t(s.title))}</h2>${s.text ? `<p>${esc(t(s.text))}</p>` : ""}</header>`;
    let body = "";
    if (s.features) body += `<div class="mu-feature-grid">${s.features.map(feature).join("")}</div>`;
    if (s.list) body += `<div class="${s.demo ? "mu-split-feature" : "mu-site-list"}${s.demo && s.reversed ? " is-reversed" : ""}"><div><ul class="mu-site-checklist">${s.list.map(key => `<li>${icon("check_circle")}<span>${esc(t(key))}</span></li>`).join("")}</ul></div>${s.demo ? s.demo(t, esc) : ""}</div>`;
    return `<section class="mu-site-section" id="${esc(s.id)}" aria-labelledby="${esc(s.id)}-title">${head.replace("<h2>", `<h2 id="${esc(s.id)}-title">`)}${body}</section>`;
  }
  function renderOverview(config) {
    const main = document.getElementById("main");
    const target = continueTarget(config.continueTo);
    main.innerHTML = `<div id="siteOffline"></div>
      <section class="mu-hero" id="overview" aria-labelledby="heroTitle">
        <div>
          <span class="mu-eyebrow"><img src="${esc(config.logo)}" alt="" width="32" height="32"><span translate="no">${esc(config.name)}</span></span>
          <h1 id="heroTitle">${esc(t(config.hero.title))}</h1>
          <p>${esc(t(config.hero.text))}</p>
          <div class="mu-hero-actions">
            <a class="mu-btn mu-btn-primary" data-site-signed-out href="${esc(config.secondary ? config.secondary.href : signInHref(target))}">${esc(t(config.secondary ? config.secondary.key : "signIn"))}${icon("arrow_forward")}</a>
            ${config.secondary ? `<a class="mu-btn" data-site-signed-out href="${esc(signInHref(target))}">${icon("login")}${esc(t("signIn"))}</a>` : ""}
            <a class="mu-btn mu-btn-primary" data-site-signed-in hidden href="${esc(config.openHref)}">${esc(t(config.openKey || "openApp", { app: config.short || config.name }))}${icon("arrow_forward")}</a>
            <a class="mu-btn" href="#features">${icon("arrow_downward")}${esc(t("featuresTitle"))}</a>
          </div>
        </div>
        ${config.hero.demo ? config.hero.demo(t, esc) : ""}
      </section>
      ${config.sections.map(section).join("")}
      <section class="mu-site-section" id="faq" aria-labelledby="faq-title"><header><h2 id="faq-title">${esc(t("faqTitle"))}</h2></header>
        <div class="mu-accordion">${config.faq.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${esc(t(q))}</summary><div class="mu-accordion-body">${esc(t(a))}</div></details>`).join("")}</div></section>
      <section class="mu-site-section" id="help" aria-labelledby="help-title"><header><h2 id="help-title">${esc(t("helpTitle"))}</h2><p>${esc(t("helpText"))}</p></header>
        <div class="mu-site-links">${config.help.links.map(([key, slug]) => `<a class="mu-resource-link" href="${esc(Links.url("help", "#/a/" + slug))}">${icon("article")}<span>${esc(t(key))}</span>${icon("arrow_forward")}</a>`).join("")}
        <a class="mu-btn" href="${esc(Links.url("help", "#/c/" + config.help.category))}">${esc(t("viewAllHelp", { app: config.short || config.name }))}${icon("arrow_forward")}</a></div></section>`;
    offlineNotice(document.getElementById("siteOffline"));
  }

  function mountOverview(config) {
    const render = () => {
      document.title = `${config.name} · ${t(config.hero.title)}`;
      document.getElementById("siteHeader").innerHTML = header(config);
      renderOverview(config);
      mountFooter(document.getElementById("siteFooter"), render);
      applySession(config, document);
      highlightNav();
    };
    render();
  }
  // Marks the section in view in the top bar.
  function highlightNav() {
    const links = [...document.querySelectorAll(".mu-site-nav a[data-nav]")];
    if (!("IntersectionObserver" in window) || !links.length) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) links.forEach(link => (link.dataset.nav === entry.target.id ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current")));
    }, { rootMargin: "-40% 0px -55% 0px" });
    links.forEach(link => { const target = document.getElementById(link.dataset.nav); if (target) observer.observe(target); });
  }

  window.MunetiosSite = Object.freeze({ t, esc, icon, setLanguage, translate, session, header, mountFooter, applySession, offlineNotice, signInHref, continueTarget, onLanguage: fn => listeners.add(fn), get locale() { return locale; } });

  async function start() {
    await setLanguage();
    if (window.MunetiosOverview) mountOverview(window.MunetiosOverview);
    document.dispatchEvent(new CustomEvent("munetios-site-ready"));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
