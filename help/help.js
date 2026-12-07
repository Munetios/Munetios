/*
 * Munetios Help Center. Public: no sign-in, no cookies, no tracking.
 *  - Articles register with MunetiosHelp.add(category, [articles]) from help/articles/*.js.
 *    Article: { s: slug, t: title, d: summary, k: keywords, b: body, r: [related slugs], p: popular, q: [[question, answer]] }
 *    Body markup, one item per line: "## Heading" starts a section, "1. " numbered step, "- " bullet, "> " note,
 *    anything else a paragraph. Inline: `code` and [text](#/a/slug) links. Text is escaped first.
 *  - Search ranks real article text: title, keywords, summary, headings, body, and questions.
 *  - Article feedback (Yes / No) is remembered on this device only.
 * Routes: #/  #/c/<category>  #/a/<slug>  #/search?q=<words>
 */
(function () {
  "use strict";
  const S = () => window.MunetiosSite;
  const t = (key, vars) => S().t(key, vars);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = name => `<span class="mu-icon" aria-hidden="true">${esc(name)}</span>`;
  const Links = window.MunetiosAppLinks;
  const config = window.MunetiosHelpConfig || {};

  // Categories in display order. Product names stay in their original form in every language.
  const CATEGORIES = [
    ["accounts", "Munetios Accounts", "account_circle", "accounts"], ["mail", "Munetios Mail", "mail", "mail"], ["drive", "Munetios Drive", "add_to_drive", "drive"],
    ["omniwrite", "Munetios OmniWrite", "edit_document", "omniwrite"], ["search", "Munetios Search", "search", "search"], ["maps", "Munetios Maps", "map", "maps"],
    ["calendar", "Munetios Calendar", "calendar_month", "calendar"], ["supanotes", "Munetios SupaNotes", "sticky_note_2", "supanotes"], ["meet", "Munetios Meet", "videocam", "meet"],
    ["tasks", "Munetios Tasks", "task_alt", "tasks"], ["photos", "Munetios Photos", "photo_library", "photos"], ["webfilter", "Munetios WebFilter", "shield_lock", "webfilter"],
    ["classroom", "Munetios Classroom", "school", "classroom"], ["weather", "Munetios Weather", "partly_cloudy_day", "weather"], ["meals", "Munetios Meals", "restaurant", "meals"],
    ["calculator", "Munetios Calculator", "calculate", "calculator"], ["games", "Munetios Games Hub", "sports_esports", "games"],
    ["privacy", null, "shield", null], ["accessibility", null, "accessibility_new", null], ["troubleshooting", null, "build", null],
  ].map(([id, name, iconName, app]) => ({ id, name, icon: iconName, app }));
  const byCategory = new Map(CATEGORIES.map(c => [c.id, []]));
  const articles = new Map();
  const categoryName = c => c.name || t("help_cat_" + c.id);

  function add(category, list) {
    for (const item of list) {
      if (articles.has(item.s)) { console.warn("Duplicate help article", item.s); continue; }
      const article = { ...item, category, sections: parse(item.b) };
      article.text = normalize([item.t, item.d, item.k, article.sections.map(s => s.title + " " + s.plain).join(" "), (item.q || []).flat().join(" ")].join(" "));
      article.titleText = normalize(item.t);
      article.keyText = normalize((item.k || "") + " " + item.d);
      articles.set(item.s, article);
      byCategory.get(category)?.push(article);
    }
  }
  const normalize = text => String(text || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

  /* ------------------------------------------------------------ article markup */
  function inline(text) {
    return esc(text).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\[([^\]]+)\]\((#\/[a-z0-9/?=&-]+|https:\/\/[^\s)]+)\)/g, (m, label, href) => `<a href="${href}"${href.startsWith("https:") ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`);
  }
  function parse(body) {
    const sections = [];
    let current = null, list = null;
    const close = () => { if (list) { current.html += `</${list}>`; list = null; } };
    for (const raw of String(body || "").split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("## ")) { if (current) close(); current = { title: line.slice(3), html: "", plain: "" }; sections.push(current); continue; }
      if (!current) { current = { title: "", html: "", plain: "" }; sections.push(current); }
      current.plain += " " + line.replace(/^(\d+\.|-|>)\s*/, "");
      const ordered = /^\d+\.\s/.test(line), bullet = line.startsWith("- ");
      if (ordered || bullet) {
        const tag = ordered ? "ol" : "ul";
        if (list !== tag) { close(); current.html += `<${tag}>`; list = tag; }
        current.html += `<li>${inline(line.replace(/^(\d+\.|-)\s*/, ""))}</li>`;
        continue;
      }
      close();
      if (line.startsWith("> ")) current.html += `<div class="mu-alert" role="note">${icon("info")}<div class="mu-alert-body"><span>${inline(line.slice(2))}</span></div></div>`;
      else current.html += `<p>${inline(line)}</p>`;
    }
    if (current) close();
    sections.forEach((s, i) => { s.id = "s" + (i + 1); });
    return sections;
  }

  /* ------------------------------------------------------------ search */
  function search(query) {
    const words = normalize(query).split(/[^\p{L}\p{N}@.]+/u).filter(w => w.length > 1 || /\d/.test(w));
    if (!words.length) return [];
    const results = [];
    for (const article of articles.values()) {
      let score = 0, matched = 0;
      for (const word of words) {
        const inTitle = article.titleText.includes(word), inKeys = article.keyText.includes(word), inText = article.text.includes(word);
        if (inTitle || inKeys || inText) matched++;
        score += (inTitle ? 8 : 0) + (inKeys ? 4 : 0) + (inText ? 1 + Math.min(4, article.text.split(word).length - 2) * 0.25 : 0);
      }
      // Every word should appear somewhere; long queries may miss one.
      if (matched < Math.max(1, words.length - (words.length > 3 ? 1 : 0))) continue;
      if (article.titleText.includes(normalize(query).trim())) score += 10;
      results.push({ article, score });
    }
    return results.sort((a, b) => b.score - a.score || a.article.t.localeCompare(b.article.t)).map(r => r.article);
  }

  /* ------------------------------------------------------------ rendering */
  const main = () => document.getElementById("main");
  const englishNotice = () => S().locale.startsWith("en") ? "" : `<div class="mu-alert" role="note">${icon("translate")}<div class="mu-alert-body"><span>${esc(t("help_englishOnly"))}</span></div></div>`;
  const articleLink = a => `<a class="mu-row help-row" href="#/a/${esc(a.s)}"><span class="mu-icon-circle">${icon(CATEGORIES.find(c => c.id === a.category)?.icon || "article")}</span><span class="mu-row-info"><span class="mu-row-title" lang="en">${esc(a.t)}</span><span class="mu-row-subtitle" lang="en">${esc(a.d)}</span></span>${icon("chevron_right")}</a>`;
  const searchBox = (value = "") => `<form class="help-search" role="search" data-search><label class="mu-search help-search-field"><span class="mu-icon" aria-hidden="true">search</span><input type="search" name="q" value="${esc(value)}" placeholder="${esc(t("help_search"))}" aria-label="${esc(t("help_search"))}" autocomplete="off" enterkeyhint="search"></label><button type="submit" class="mu-btn mu-btn-primary">${esc(t("help_searchButton"))}</button></form>`;
  const crumbs = items => `<nav aria-label="Breadcrumb"><ol class="mu-breadcrumbs">${items.map((item, i) => `<li>${i === items.length - 1 ? `<span aria-current="page"${item.lang ? ` lang="${item.lang}"` : ""}>${esc(item.label)}</span>` : `<a href="${esc(item.href)}">${esc(item.label)}</a>`}</li>`).join("")}</ol></nav>`;

  function renderHome() {
    document.title = t("help_title");
    const popular = [...articles.values()].filter(a => a.p);
    main().innerHTML = `<section class="help-hero" aria-labelledby="helpTitle"><h1 id="helpTitle">${esc(t("help_heroTitle"))}</h1><p>${esc(t("help_heroText"))}</p>${searchBox()}
      <div class="help-suggested" aria-label="${esc(t("help_suggested"))}"><span class="mu-muted">${esc(t("help_suggested"))}</span>${["help_s1", "help_s2", "help_s3", "help_s4", "help_s5", "help_s6"].map(key => `<a class="mu-chip" href="#/search?q=${encodeURIComponent(t(key))}">${esc(t(key))}</a>`).join("")}</div></section>
      ${englishNotice()}
      <section class="mu-site-section" aria-labelledby="catTitle"><header><h2 id="catTitle">${esc(t("help_categories"))}</h2></header>
        <div class="help-categories">${CATEGORIES.map(c => `<a class="mu-feature help-category" href="#/c/${c.id}"><span class="mu-icon-circle">${icon(c.icon)}</span><h3${c.name ? ' translate="no"' : ""}>${esc(categoryName(c))}</h3><p>${esc(t("help_desc_" + c.id))}</p><span class="mu-muted">${esc(t("help_articles", { count: byCategory.get(c.id).length }))}</span></a>`).join("")}</div></section>
      <section class="mu-site-section" aria-labelledby="popTitle"><header><h2 id="popTitle">${esc(t("help_popular"))}</h2></header><div class="mu-glass help-list">${popular.map(articleLink).join("")}</div></section>
      ${contact()}`;
  }

  function renderCategory(id) {
    const category = CATEGORIES.find(c => c.id === id);
    if (!category) return notFound();
    const list = byCategory.get(id);
    document.title = `${categoryName(category)} · ${t("help_title")}`;
    main().innerHTML = `${crumbs([{ label: t("help_home"), href: "#/" }, { label: categoryName(category) }])}
      <section class="help-category-head"><span class="mu-icon-circle">${icon(category.icon)}</span><div><h1${category.name ? ' translate="no"' : ""}>${esc(categoryName(category))}</h1><p class="mu-muted">${esc(t("help_desc_" + id))}</p></div>
      ${category.app ? `<a class="mu-btn mu-btn-primary" href="${esc(Links.url(category.app))}">${esc(t("help_openApp", { app: category.name.replace(/^Munetios /, "") }))}${icon("open_in_new")}</a>` : ""}</section>
      ${searchBox()}${englishNotice()}
      <div class="mu-glass help-list">${list.map(articleLink).join("")}</div>${contact()}`;
  }

  function renderArticle(slug) {
    const article = articles.get(slug);
    if (!article) return notFound();
    const category = CATEGORIES.find(c => c.id === article.category);
    document.title = `${article.t} · ${t("help_title")}`;
    const related = (article.r || []).map(s => articles.get(s)).filter(Boolean);
    const more = byCategory.get(article.category).filter(a => a !== article && !related.includes(a)).slice(0, Math.max(0, 5 - related.length));
    const feedbackKey = "munetios-help-feedback:" + slug;
    let given = null;
    try { given = localStorage.getItem(feedbackKey); } catch { /* storage blocked */ }
    const titled = article.sections.filter(s => s.title);
    main().innerHTML = `${crumbs([{ label: t("help_home"), href: "#/" }, { label: categoryName(category), href: "#/c/" + category.id }, { label: article.t, lang: "en" }])}
      ${englishNotice()}
      <div class="help-article-layout">
        <article class="mu-glass help-article" lang="en" aria-labelledby="articleTitle">
          <h1 id="articleTitle">${esc(article.t)}</h1><p class="help-summary">${esc(article.d)}</p>
          ${article.sections.map(s => `<section id="${s.id}" aria-labelledby="${s.id}-h">${s.title ? `<h2 id="${s.id}-h">${esc(s.title)}</h2>` : ""}${s.html}</section>`).join("")}
          ${article.q?.length ? `<section id="faq" aria-labelledby="faq-h"><h2 id="faq-h" lang="${esc(S().locale)}">${esc(t("help_questions"))}</h2><div class="mu-accordion">${article.q.map(([q, a]) => `<details><summary>${inline(q)}</summary><div class="mu-accordion-body">${inline(a)}</div></details>`).join("")}</div></section>` : ""}
          <section class="help-feedback" aria-labelledby="fb-h" lang="${esc(S().locale)}"><h2 id="fb-h">${esc(t("help_feedbackQ"))}</h2>
            <div class="help-feedback-actions" ${given ? "hidden" : ""}><button type="button" class="mu-btn" data-feedback="yes">${icon("thumb_up")}${esc(t("help_yes"))}</button><button type="button" class="mu-btn" data-feedback="no">${icon("thumb_down")}${esc(t("help_no"))}</button></div>
            <p class="help-feedback-result mu-muted" role="status">${given ? esc(t(given === "yes" ? "help_feedbackThanks" : "help_feedbackSorry")) : ""}</p></section>
        </article>
        <aside class="help-aside" lang="${esc(S().locale)}">
          ${titled.length > 1 ? `<nav class="mu-glass help-toc" aria-labelledby="toc-h"><h2 id="toc-h">${esc(t("help_onThisPage"))}</h2><ol>${titled.map(s => `<li><a href="#/a/${esc(slug)}" data-jump="${s.id}" lang="en">${esc(s.title)}</a></li>`).join("")}${article.q?.length ? `<li><a href="#/a/${esc(slug)}" data-jump="faq">${esc(t("help_questions"))}</a></li>` : ""}</ol></nav>` : ""}
          <div class="help-aside-actions">${category.app ? `<a class="mu-btn mu-btn-primary" href="${esc(Links.url(category.app))}">${esc(t("help_openApp", { app: category.name.replace(/^Munetios /, "") }))}${icon("open_in_new")}</a>` : ""}<button type="button" class="mu-btn" data-copy-link>${icon("link")}${esc(t("help_copyLink"))}</button></div>
          ${related.length ? `<section class="mu-glass help-related" aria-labelledby="rel-h"><h2 id="rel-h">${esc(t("help_related"))}</h2><div class="help-list">${related.map(articleLink).join("")}</div></section>` : ""}
          ${more.length ? `<section class="mu-glass help-related" aria-labelledby="more-h"><h2 id="more-h">${esc(t("help_inCategory", { category: categoryName(category) }))}</h2><div class="help-list">${more.map(articleLink).join("")}</div></section>` : ""}
        </aside>
      </div>${contact()}`;
    main().querySelectorAll("[data-jump]").forEach(link => link.addEventListener("click", event => {
      event.preventDefault();
      const target = document.getElementById(link.dataset.jump);
      target?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      target?.querySelector("h2")?.setAttribute("tabindex", "-1");
      target?.querySelector("h2")?.focus({ preventScroll: true });
    }));
    main().querySelectorAll("[data-feedback]").forEach(button => button.addEventListener("click", () => {
      const value = button.dataset.feedback;
      try { localStorage.setItem(feedbackKey, value); } catch { /* this page only */ }
      main().querySelector(".help-feedback-actions").hidden = true;
      main().querySelector(".help-feedback-result").textContent = t(value === "yes" ? "help_feedbackThanks" : "help_feedbackSorry");
    }));
    main().querySelector("[data-copy-link]").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(location.href); window.MunetiosUI.toast(t("help_linkCopied"), { type: "success", icon: "content_copy" }); }
      catch { window.MunetiosUI.toast(t("help_loadError"), { type: "error", icon: "error" }); }
    });
  }

  function renderSearch(query) {
    const results = search(query);
    document.title = `${t("help_results", { query })} · ${t("help_title")}`;
    main().innerHTML = `${crumbs([{ label: t("help_home"), href: "#/" }, { label: t("help_results", { query }) }])}${searchBox(query)}${englishNotice()}
      <h1 class="help-results-title">${esc(t("help_results", { query }))} <span class="mu-muted">${esc(t("help_resultCount", { count: results.length }))}</span></h1>
      ${results.length ? `<div class="mu-glass help-list">${results.map(articleLink).join("")}</div>` : `<div class="mu-empty">${icon("search_off")}<span>${esc(t("help_noResults", { query }))}</span><span class="mu-muted">${esc(t("help_noResultsHint"))}</span><a class="mu-btn" href="#/">${esc(t("help_home"))}</a></div>`}
      ${contact()}`;
  }

  function notFound() {
    document.title = t("help_title");
    main().innerHTML = `<div class="mu-empty">${icon("search_off")}<span>${esc(t("help_notFound"))}</span><a class="mu-btn mu-btn-primary" href="#/">${esc(t("help_home"))}</a></div>${searchBox()}`;
  }

  function contact() {
    const email = typeof config.supportEmail === "string" && /^[^\s@]+@munetios\.com$/.test(config.supportEmail) ? config.supportEmail : "";
    const mail = email ? Links.url("mail", "#" + new URLSearchParams({ compose: "", to: email, subject: document.title }).toString()) : "";
    return `<section class="mu-site-section help-contact" aria-labelledby="contactTitle"><header><h2 id="contactTitle">${esc(t("help_contact"))}</h2><p>${esc(t("help_contactText"))}</p></header>
      <div class="mu-feature-grid">
        <a class="mu-feature help-category" href="#/c/troubleshooting"><span class="mu-icon-circle">${icon("build")}</span><h3>${esc(t("help_contactTroubleshoot"))}</h3><p>${esc(t("help_contactTroubleshootText"))}</p></a>
        <a class="mu-feature help-category" href="#/a/school-admin-help"><span class="mu-icon-circle">${icon("apartment")}</span><h3>${esc(t("help_contactOrg"))}</h3><p>${esc(t("help_contactOrgText"))}</p></a>
        ${mail ? `<a class="mu-feature help-category" href="${esc(mail)}"><span class="mu-icon-circle">${icon("mail")}</span><h3>${esc(t("help_contactEmail"))}</h3><p>${esc(t("help_contactEmailText"))}</p></a>` : ""}
      </div></section>`;
  }

  function route() {
    try {
      const hash = location.hash.replace(/^#\/?/, "");
      const [path, query = ""] = hash.split("?");
      const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
      window.scrollTo(0, 0);
      if (parts[0] === "c" && parts[1]) renderCategory(parts[1]);
      else if (parts[0] === "a" && parts[1]) renderArticle(parts[1]);
      else if (parts[0] === "search") renderSearch(new URLSearchParams(query).get("q") || "");
      else renderHome();
      bindSearch();
      main().focus({ preventScroll: true });
    } catch (error) {
      console.error(error);
      main().innerHTML = `<div class="mu-alert is-danger" role="alert">${icon("error")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("help_loadError"))}</span></div><button type="button" class="mu-btn" data-retry>${icon("refresh")}${esc(t("help_tryAgain"))}</button></div>`;
      main().querySelector("[data-retry]").addEventListener("click", route);
    }
  }
  function bindSearch() {
    main().querySelectorAll("[data-search]").forEach(form => form.addEventListener("submit", event => {
      event.preventDefault();
      const q = form.q.value.trim();
      if (q) location.hash = "#/search?q=" + encodeURIComponent(q);
    }));
  }

  function start() {
    const site = S();
    document.getElementById("siteHeader").innerHTML = site.header({ name: t("help_title"), logo: "/munetios-logo-icon.png", homeHref: "#/", actions: false });
    site.mountFooter(document.getElementById("siteFooter"), () => { start(); });
    site.offlineNotice(document.getElementById("helpOffline"));
    const q = new URLSearchParams(location.search).get("q");
    if (q && !location.hash) location.hash = "#/search?q=" + encodeURIComponent(q);
    route();
  }
  window.MunetiosHelp = Object.freeze({ add, search, articles, categories: CATEGORIES });
  addEventListener("hashchange", route);
  document.addEventListener("munetios-site-ready", start, { once: true });
})();
