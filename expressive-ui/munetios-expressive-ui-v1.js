/*!
 * Munetios Expressive UI v1 behavior
 * Load after munetios-ui-v4.js and expressive-ui-i18n.js.
 *
 * - <icon name="heart"></icon> renders a self-hosted Lucide icon (size="32", label="Favorite", lazy)
 * - Material ligature spans that v4 builds (toasts, pickers, selects) are swapped for Lucide
 * - MunetiosExpressive.setLocale(code) / t(key, vars) / onLocale(fn) in the 17 Munetios locales
 * - Button groups, toggles, chips, split buttons, menus, FAB menus, tabs, segmented controls,
 *   navigation rail and bar, selectable lists, sliders, number steppers, rating, tooltips,
 *   bottom and side sheets, accordions, calendar, carousel, pagination, dismissible alerts
 * No tracking, no network requests beyond the self-hosted icon files.
 */
(function () {
  "use strict";
  if (window.MunetiosExpressive) return;

  const doc = document;
  const startupIcons = new Set();
  function deferStartupIcon(element) {
    if (!doc.documentElement.hasAttribute('data-svp-timed-startup') || !doc.documentElement.hasAttribute('data-svp-delay-icons')) return false;
    if (element.closest('.svp-player, .svp-short, .mu-topbar-search, #svpSearchBar, #svpVoiceSearch, [data-mx-sidebar-toggle], [data-mx-menu="svpMoreMenu"]')) return false;
    startupIcons.add(element);
    return true;
  }
  doc.addEventListener('svp-icons-ready', () => {
    for (const element of startupIcons) if (element.isConnected) { if (element.localName === 'icon') paintIcon(element, true); else paintMaterial(element); }
    startupIcons.clear();
  });
  const root = doc.documentElement;
  const I18N = window.MunetiosExpressiveI18n;
  const LOCALE_KEY = "mx-locale";

  // ------------------------------------------------------------- icon base path
  const script = doc.currentScript;
  const ICON_BASE = (() => {
    const custom = script && script.getAttribute("data-icon-base");
    if (custom) return custom.endsWith("/") ? custom : custom + "/";
    try { return new URL("icons/lucide/", script.src).pathname; } catch (e) { return "/expressive-ui/icons/lucide/"; }
  })();
  const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  // Material names v4 generates internally → Lucide
  const MATERIAL = {
    close: "x", check: "check", done: "check", check_circle: "circle-check", error: "circle-alert", warning: "triangle-alert", info: "info",
    expand_more: "chevron-down", expand_less: "chevron-up", arrow_drop_down: "chevron-down", chevron_left: "chevron-left", chevron_right: "chevron-right",
    search: "search", search_off: "search-x", schedule: "clock", today: "calendar-check", calendar_today: "calendar", event: "calendar-days",
    colorize: "pipette", format_color_reset: "eraser", tune: "sliders-horizontal", list: "list", cloud_upload: "cloud-upload",
    menu: "menu", more_vert: "ellipsis-vertical", more_horiz: "ellipsis", delete: "trash-2", add: "plus", remove: "minus", refresh: "refresh-cw",
    upload_file: "file-up", description: "file-text", translate: "languages", notifications: "bell", settings: "settings",
    drag_indicator: "grip-vertical", visibility: "eye", visibility_off: "eye-off", content_copy: "copy", open_in_new: "external-link",
    lock: "lock", share: "share-2", edit: "pencil", favorite: "heart", star: "star", home: "house", person: "user", undo: "undo-2", redo: "redo-2",
  };

  const lazyIO = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          lazyIO.unobserve(entry.target);
          paintIcon(entry.target, true);
        }
      }, { rootMargin: "200px" })
    : null;

  // An icon stays blank until its SVG has loaded, so a half-loaded mask never shows a solid square or a dot.
  // Loaded files are remembered, so icons already in the cache paint right away.
  const iconFiles = new Map(); // url -> true once loaded, or the pending Promise
  function iconFile(url) {
    const known = iconFiles.get(url);
    if (known === true) return null;
    if (known) return known;
    const pending = new Promise((resolve) => {
      const img = new Image();
      img.onload = img.onerror = () => { iconFiles.set(url, true); resolve(); };
      img.src = url;
    });
    iconFiles.set(url, pending);
    return pending;
  }
  function setIconSrc(el, url) {
    el._mxIconWant = url;
    const value = 'url("' + url + '")';
    const pending = iconFile(url);
    if (!pending) { el.style.setProperty("--mx-icon-src", value); return; }
    el.style.removeProperty("--mx-icon-src");
    pending.then(() => { if (el._mxIconWant === url) el.style.setProperty("--mx-icon-src", value); });
  }
  function clearIconSrc(el) {
    el._mxIconWant = null;
    el.style.removeProperty("--mx-icon-src");
  }

  function preloadIcons(scope, names = []) {
    if (doc.documentElement.hasAttribute('data-svp-timed-startup') && doc.documentElement.hasAttribute('data-svp-delay-icons')) return;
    const icons = new Set(names);
    scope?.querySelectorAll("icon[name]").forEach(el => icons.add(el.getAttribute("name")));
    scope?.querySelectorAll(".mu-icon").forEach(el => {
      const name = el.textContent.trim();
      icons.add(MATERIAL[name] || name.replace(/^lucide:/, ""));
    });
    for (const name of icons) if (NAME_RE.test(name)) iconFile(ICON_BASE + name + ".svg");
  }

  function paintIcon(el, force) {
    if (deferStartupIcon(el)) return;
    const name = (el.getAttribute("name") || "").trim().toLowerCase();
    const size = el.getAttribute("size");
    if (size && /^\d+(\.\d+)?$/.test(size)) el.style.setProperty("--mx-icon-size", size + "px");
    else if (size) el.style.setProperty("--mx-icon-size", size);
    const label = el.getAttribute("label");
    if (label) { el.setAttribute("role", "img"); el.setAttribute("aria-label", label); el.removeAttribute("aria-hidden"); }
    else { el.setAttribute("aria-hidden", "true"); el.removeAttribute("role"); el.removeAttribute("aria-label"); }
    if (!NAME_RE.test(name)) { clearIconSrc(el); return; }
    if (el.hasAttribute("lazy") && !force && lazyIO) { lazyIO.observe(el); return; }
    setIconSrc(el, ICON_BASE + name + ".svg");
  }

  function paintMaterial(span) {
    if (deferStartupIcon(span)) return;
    let text = (span.textContent || "").trim();
    let lucide = null;
    if (text.startsWith("lucide:")) lucide = text.slice(7);
    else if (MATERIAL[text]) lucide = MATERIAL[text];
    else if (text.includes("-") && NAME_RE.test(text)) lucide = text;
    if (lucide && NAME_RE.test(lucide)) {
      span.classList.add("mx-lucide");
      setIconSrc(span, ICON_BASE + lucide + ".svg");
    } else if (span.classList.contains("mx-lucide")) {
      span.classList.remove("mx-lucide");
      clearIconSrc(span);
    }
  }

  // Icon buttons get v4's press ring (white circle, border, alpha 0.50) instead of the ripple
  const PRESS_HOSTS = ".mx-icon-btn, .mx-topbar-lead";
  const RIPPLE_HOSTS = ".mx-btn, .mx-fab, .mx-chip, button.mx-list-item, a.mx-list-item, label.mx-list-item, .mx-menu-item, .mx-navbar-item, .mx-rail-item, .mx-tabs [role=tab], .mx-segmented button, .mx-pagination button, .mx-calendar-day, .mx-card-interactive";
  // Capture phase: runs for mouse, touch, keyboard, and element.click(), even if a later handler stops the event
  doc.addEventListener("click", (e) => {
    const host = e.target && e.target.closest ? e.target.closest(PRESS_HOSTS) : null;
    if (host && window.MunetiosUI && window.MunetiosUI.press) window.MunetiosUI.press(host);
  }, true);

  function scan(node) {
    if (node?.closest?.("[data-svp-component-preloads]")) return;
    if (!node || node.nodeType !== 1) return;
    enhanceWithin(node); // may build markup with icons, so it runs before painting
    if (node.localName === "icon") paintIcon(node);
    if (node.classList && node.classList.contains("mu-icon")) paintMaterial(node);
    if (node.matches && node.matches(RIPPLE_HOSTS)) node.setAttribute("data-mu-ripple", "");
    node.querySelectorAll("icon").forEach((el) => paintIcon(el));
    node.querySelectorAll(".mu-icon").forEach(paintMaterial);
    node.querySelectorAll(RIPPLE_HOSTS).forEach((el) => el.setAttribute("data-mu-ripple", ""));
  }

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") {
        r.addedNodes.forEach((n) => {
          if (n.nodeType === 1) scan(n);
          else if (n.nodeType === 3 && n.parentElement && n.parentElement.classList.contains("mu-icon")) paintMaterial(n.parentElement);
        });
        if (r.target.nodeType === 1 && r.target.classList && r.target.classList.contains("mu-icon")) paintMaterial(r.target);
      } else if (r.type === "attributes" && r.target.localName === "icon") {
        paintIcon(r.target);
      } else if (r.type === "characterData" && r.target.parentElement && r.target.parentElement.classList.contains("mu-icon")) {
        paintMaterial(r.target.parentElement);
      }
    }
    for (const entry of [...panelMenus]) if (!entry.trigger.isConnected || !entry.boundary?.isConnected) closePanelMenu(entry);
    if (menusStay) dropOrphanMenus();
  });

  // Build an icon element in code: MunetiosExpressive.icon("heart", { size: 32, label: "Favorite" })
  function icon(name, opts) {
    const el = doc.createElement("icon");
    el.setAttribute("name", name);
    if (opts && opts.size) el.setAttribute("size", String(opts.size));
    if (opts && opts.label) el.setAttribute("label", opts.label);
    paintIcon(el);
    return el;
  }

  // ------------------------------------------------------------- locale
  const listeners = new Set();
  let locale = "en-US";
  function storedLocale() {
    try { return localStorage.getItem(LOCALE_KEY); } catch (e) { return null; }
  }
  function strings() { return (I18N && I18N.strings[locale]) || (I18N && I18N.strings["en-US"]) || {}; }
  function t(key, vars) {
    let s = strings()[key];
    if (s == null && I18N) s = I18N.strings["en-US"][key];
    if (s == null) return key;
    if (vars) for (const k in vars) s = s.split("{" + k + "}").join(String(vars[k]));
    return s;
  }
  function setLocale(code, opts) {
    const next = I18N ? I18N.match(code) : "en-US";
    if (opts?.reload) {
      if (next === locale) return true;
      try { localStorage.setItem(LOCALE_KEY, next); } catch { return false; }
      location.reload();
      return true;
    }
    locale = next;
    root.lang = locale;
    root.dir = I18N && I18N.rtl(locale) ? "rtl" : "ltr";
    if (!opts || opts.persist !== false) { try { localStorage.setItem(LOCALE_KEY, locale); } catch (e) {} }
    translate(doc);
    doc.querySelectorAll(".mx-calendar").forEach((c) => c._mxRender && c._mxRender());
    doc.querySelectorAll(".mx-pagination[data-pages]").forEach((p) => p._mxRender && p._mxRender());
    doc.querySelectorAll(".mx-rating").forEach((r) => r._mxPaint && r._mxPaint());
    doc.querySelectorAll(".mx-listbox").forEach(syncListbox);
    syncPickerLabels();
    requestAnimationFrame(() => doc.querySelectorAll(".mx-tabs, .mx-segmented").forEach(placeIndicator));
    listeners.forEach((fn) => { try { fn(locale); } catch (e) {} });
    doc.dispatchEvent(new CustomEvent("mx-locale", { detail: { locale } }));
  }
  function onLocale(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  // Munetios UI v4 date and time pickers use these translated labels and the current locale
  function syncPickerLabels() {
    if (!window.MunetiosUI || !window.MunetiosUI.setPickerLabels) return;
    const k = (name) => t("picker" + name);
    window.MunetiosUI.setPickerLabels({ done: k("Done"), cancel: k("Cancel"), reset: k("Reset"), clear: k("Clear"), today: k("Today"), now: k("Now"), previous: k("Previous"), next: k("Next"), hour: k("Hour"), minute: k("Minute"), date: k("Date"), time: k("Time"), chooseYear: k("ChooseYear"), chooseMonth: k("ChooseMonth") }, locale);
  }

  // Apply the current locale to data-mx-i18n* attributes inside scope (the whole page, or newly inserted markup).
  // data-mx-i18n-name fills {name} in strings like searchIn ("Search {name}").
  function translate(scope) {
    const s = scope || doc;
    const all = (sel) => (s.matches && s.matches(sel) ? [s] : []).concat([...s.querySelectorAll(sel)]);
    const vars = (el) => (el.hasAttribute("data-mx-i18n-name") ? { name: el.getAttribute("data-mx-i18n-name") } : undefined);
    all("[data-mx-i18n]").forEach((el) => { el.textContent = t(el.getAttribute("data-mx-i18n"), vars(el)); });
    all("[data-mx-i18n-label]").forEach((el) => { const v = t(el.getAttribute("data-mx-i18n-label"), vars(el)); el.setAttribute("aria-label", v); if (el.hasAttribute("data-tooltip")) el.setAttribute("data-tooltip", v); });
    all("[data-mx-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.getAttribute("data-mx-i18n-placeholder"), vars(el)); });
  }

  // ------------------------------------------------------------- toggles, groups, chips
  const toggleChip = ".mx-chip[aria-pressed]:not([data-mx-menu], [data-mu-open])";
  doc.addEventListener("click", (e) => {
    const target = e.target;

    const groupBtn = target.closest(".mx-btn-group > .mx-btn[aria-pressed]");
    if (groupBtn) {
      const group = groupBtn.parentElement;
      if (group.getAttribute("data-select") === "multi") groupBtn.setAttribute("aria-pressed", String(groupBtn.getAttribute("aria-pressed") !== "true"));
      else group.querySelectorAll(":scope > .mx-btn[aria-pressed]").forEach((b) => b.setAttribute("aria-pressed", String(b === groupBtn)));
      group.dispatchEvent(new CustomEvent("mx-change", { bubbles: true, detail: { value: groupBtn.value || groupBtn.textContent.trim() } }));
      return;
    }

    const toggle = target.closest(".mx-toggle");
    if (toggle && !toggle.disabled) { toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true")); return; }

    const remove = target.closest(".mx-chip-remove, [data-mx-dismiss]");
    if (remove) {
      const host = remove.closest(".mx-chip, .mx-alert, [data-mx-dismissible]");
      if (host) {
        host.classList.add("is-leaving");
        const done = () => host.remove();
        host.addEventListener("animationend", done, { once: true });
        setTimeout(done, 400);
      }
      return;
    }

    const chip = target.closest(toggleChip);
    if (chip) {
      const set = chip.closest("[data-select='single']");
      if (set) set.querySelectorAll(toggleChip).forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
      else chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"));
      return;
    }

    const listItem = target.closest(".mx-list[data-selectable] .mx-list-item");
    if (listItem && !target.closest("input, .mx-switch")) {
      const list = listItem.closest(".mx-list");
      const multi = list.getAttribute("data-selectable") === "multi";
      list.querySelectorAll(".mx-list-item").forEach((it) => {
        const on = it === listItem ? (multi ? !it.classList.contains("is-selected") : true) : (multi ? it.classList.contains("is-selected") : false);
        it.classList.toggle("is-selected", on);
        it.setAttribute("aria-pressed", String(on));
      });
      return;
    }

    const navItem = target.closest(".mx-rail-item, .mx-navbar-item");
    if (navItem) {
      const parent = navItem.closest(".mx-rail, .mx-navbar");
      parent.querySelectorAll(".mx-rail-item, .mx-navbar-item").forEach((it) => { if (it === navItem) it.setAttribute("aria-current", "page"); else it.removeAttribute("aria-current"); });
      if (navItem.tagName === "A" && navItem.getAttribute("href") === "#") e.preventDefault();
      return;
    }

    const railToggle = target.closest("[data-mx-rail-toggle]");
    if (railToggle) {
      const rail = doc.getElementById(railToggle.getAttribute("data-mx-rail-toggle")) || railToggle.closest(".mx-rail");
      if (rail) { const open = rail.classList.toggle("is-expanded"); railToggle.setAttribute("aria-expanded", String(open)); }
      return;
    }

    const fab = target.closest(".mx-fab-menu > .mx-fab");
    if (fab) { setFabMenu(fab.parentElement, !fab.parentElement.classList.contains("is-open")); return; }
    const fabItem = target.closest(".mx-fab-menu-list .mx-btn");
    if (fabItem) { setFabMenu(fabItem.closest(".mx-fab-menu"), false); }

    const step = target.closest(".mx-number [data-step]");
    if (step) {
      const input = step.closest(".mx-number").querySelector("input");
      const delta = Number(step.getAttribute("data-step")) * (Number(input.step) || 1);
      const min = input.min === "" ? -Infinity : Number(input.min), max = input.max === "" ? Infinity : Number(input.max);
      input.value = String(Math.min(max, Math.max(min, (Number(input.value) || 0) + delta)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const opener = target.closest("[data-mx-open]");
    if (opener) { openSheet(opener.getAttribute("data-mx-open"), opener); return; }
    const closer = target.closest("[data-mx-close]");
    if (closer) { closeSheet(closer.closest(".mx-sheet, .mx-side-sheet")); return; }
    if (target.classList.contains("mx-scrim")) { closeSheet(openSheets[openSheets.length - 1]); return; }

    const carouselBtn = target.closest("[data-mx-carousel]");
    if (carouselBtn) {
      const track = carouselBtn.closest(".mx-carousel").querySelector(".mx-carousel-track");
      const item = track.querySelector(".mx-carousel-item");
      const dirSign = getComputedStyle(track).direction === "rtl" ? -1 : 1;
      track.scrollBy({ left: dirSign * Number(carouselBtn.getAttribute("data-mx-carousel")) * ((item ? item.offsetWidth : 300) + 10), behavior: "smooth" });
    }
  });

  function setFabMenu(menu, open) {
    menu.classList.toggle("is-open", open);
    const btn = menu.querySelector(":scope > .mx-fab");
    if (btn) btn.setAttribute("aria-expanded", String(open));
  }

  // ------------------------------------------------------------- sidebar
  // [data-mx-sidebar-toggle="id"] drives .mx-sidebar#id in three modes:
  //   wide (1190px and up): collapses to icons and back, remembered per viewer
  //   rail (500px to 1189px): icons only; expands with labels over the content
  //   drawer (below 500px): hidden; slides in as a drawer
  // An expanded rail or an open drawer closes on outside click, Escape, or a pick.
  const narrowSidebar = matchMedia("(width < 500px)");
  const mediumSidebar = matchMedia("(500px <= width < 1190px)");
  let sidebarScrim = null;
  let openDrawer = null; // the expanded rail or open drawer: { sb, trigger }
  const sidebarMode = (sb) => (sb.classList.contains("mx-sidebar-static") ? "wide" : narrowSidebar.matches ? "drawer" : mediumSidebar.matches ? "rail" : "wide");
  const showsIconsOnly = (sb) => { const m = sidebarMode(sb); return m === "rail" ? !sb.classList.contains("is-expanded") : m === "wide" && sb.classList.contains("is-collapsed"); };
  const sidebarTriggers = (sb) => doc.querySelectorAll('[data-mx-sidebar-toggle="' + sb.id + '"]');
  function syncSidebarTriggers(sb) {
    const m = sidebarMode(sb);
    const expanded = m === "drawer" ? sb.classList.contains("is-open") : m === "rail" ? sb.classList.contains("is-expanded") : !sb.classList.contains("is-collapsed");
    sidebarTriggers(sb).forEach((b) => { b.setAttribute("aria-expanded", String(expanded)); b.setAttribute("aria-controls", sb.id); });
  }
  function openSidebarDrawer(sb, trigger) {
    if (sidebarMode(sb) === "drawer") {
      if (!sidebarScrim) { sidebarScrim = doc.createElement("div"); sidebarScrim.className = "mx-sidebar-scrim"; doc.body.appendChild(sidebarScrim); }
      sb.classList.add("is-open");
      sidebarScrim.classList.add("is-open");
    } else {
      sb.classList.add("is-expanded");
    }
    openDrawer = { sb, trigger: trigger || null };
    syncSidebarTriggers(sb);
    const first = sb.querySelector('.mx-sidebar-item[aria-current="page"]') || sb.querySelector(".mx-sidebar-item");
    if (first) requestAnimationFrame(() => first.focus({ preventScroll: true }));
  }
  function closeSidebarDrawer(returnFocus) {
    if (!openDrawer) return;
    const { sb, trigger } = openDrawer;
    sb.classList.remove("is-open", "is-expanded");
    if (sidebarScrim) sidebarScrim.classList.remove("is-open");
    openDrawer = null;
    syncSidebarTriggers(sb);
    if (returnFocus && trigger) trigger.focus({ preventScroll: true });
  }
  function toggleSidebar(id, trigger) {
    const sb = typeof id === "string" ? doc.getElementById(id) : id;
    if (!sb) return;
    if (sidebarMode(sb) !== "wide") {
      if (openDrawer && openDrawer.sb === sb) closeSidebarDrawer(true);
      else { closeSidebarDrawer(false); openSidebarDrawer(sb, trigger); }
      return;
    }
    const collapsed = sb.classList.toggle("is-collapsed");
    try { localStorage.setItem("mx-sidebar-collapsed:" + sb.id, collapsed ? "1" : "0"); } catch (e) {}
    syncSidebarTriggers(sb);
  }
  function markSidebarCurrent(sb, item) {
    sb.querySelectorAll(".mx-sidebar-item").forEach((it) => { if (it === item) it.setAttribute("aria-current", "page"); else it.removeAttribute("aria-current"); });
  }
  function enhanceSidebar(sb) {
    if (sb._mxSidebar) return;
    sb._mxSidebar = true;
    if (sb.id) {
      let stored = null;
      try { stored = localStorage.getItem("mx-sidebar-collapsed:" + sb.id); } catch (e) {}
      if (stored !== null) sb.classList.toggle("is-collapsed", stored === "1");
      syncSidebarTriggers(sb);
    }
    // Collapsed items still show their name on hover through the tooltip
    sb.querySelectorAll(".mx-sidebar-item").forEach((it) => {
      const text = it.querySelector(".mx-sidebar-text");
      if (text && !it.hasAttribute("data-tooltip")) it.setAttribute("data-mx-sidebar-tip", "");
    });
    if (location.hash) { const hit = sb.querySelector('.mx-sidebar-item[href="' + CSS.escape(location.hash) + '"]'); if (hit) markSidebarCurrent(sb, hit); }
  }
  doc.addEventListener("click", (e) => {
    const t = e.target;
    const toggle = t.closest && t.closest("[data-mx-sidebar-toggle]");
    if (toggle) { toggleSidebar(toggle.getAttribute("data-mx-sidebar-toggle"), toggle); return; }
    const item = t.closest && t.closest(".mx-sidebar .mx-sidebar-item");
    if (item) {
      const sb = item.closest(".mx-sidebar");
      markSidebarCurrent(sb, item);
      if (openDrawer && openDrawer.sb === sb) closeSidebarDrawer(false);
      return;
    }
    if (openDrawer && !openDrawer.sb.contains(t)) closeSidebarDrawer(false); // outside (including the scrim)
  });
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape" && openDrawer) { e.preventDefault(); closeSidebarDrawer(true); } });
  // Icon-only sidebars (collapsed, or the rail) show each item's name as a tooltip
  doc.addEventListener("pointerover", (e) => {
    const it = e.target.closest && e.target.closest(".mx-sidebar .mx-sidebar-item[data-mx-sidebar-tip]");
    if (it && !it.hasAttribute("data-tooltip") && showsIconsOnly(it.closest(".mx-sidebar"))) it.setAttribute("data-tooltip", it.querySelector(".mx-sidebar-text").textContent.trim());
  }, true);
  doc.addEventListener("pointerout", (e) => {
    const it = e.target.closest && e.target.closest(".mx-sidebar-item[data-mx-sidebar-tip][data-tooltip]");
    if (it && !it.contains(e.relatedTarget)) it.removeAttribute("data-tooltip");
  }, true);
  addEventListener("hashchange", () => doc.querySelectorAll(".mx-sidebar").forEach((sb) => { const hit = sb.querySelector('.mx-sidebar-item[href="' + CSS.escape(location.hash) + '"]'); if (hit) markSidebarCurrent(sb, hit); }));
  const onSidebarBreakpoint = () => { closeSidebarDrawer(false); doc.querySelectorAll(".mx-sidebar[id]").forEach(syncSidebarTriggers); };
  if (narrowSidebar.addEventListener) { narrowSidebar.addEventListener("change", onSidebarBreakpoint); mediumSidebar.addEventListener("change", onSidebarBreakpoint); }

  // ------------------------------------------------------------- app strings
  // MunetiosExpressive.addStrings({ "en-US": { key: "…" }, "es-419": { … }, … }) adds an app's own text.
  // Missing locales fall back to their parent (en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR), then en-US.
  const PARENT_LOCALE = { "en-GB": "en-US", "es-ES": "es-419", "es-US": "es-419", "fr-CA": "fr-FR", "pt-PT": "pt-BR" };
  function addStrings(table) {
    if (!I18N || !table) return;
    I18N.locales.forEach((code) => {
      const chain = ["en-US"];
      const parents = [];
      for (let p = PARENT_LOCALE[code]; p; p = PARENT_LOCALE[p]) parents.unshift(p);
      chain.push(...parents, code);
      chain.forEach((c) => Object.assign(I18N.strings[code], table[c] || {}));
    });
    translate(doc);
  }

  // ------------------------------------------------------------- search top bar
  // [data-mx-search-open="id"] opens .mx-search-topbar#id over the top bar. Clicking outside,
  // the back button, or Escape closes it; data-mx-search-keep-open disables outside dismissal.
  let openSearch = null;
  function openSearchBar(id, trigger) {
    const bar = typeof id === "string" ? doc.getElementById(id) : id;
    if (!bar) return;
    if (openSearch && openSearch.bar !== bar) closeSearchBar(false);
    bar.hidden = false;
    openSearch = { bar, trigger: trigger || null };
    if (trigger) trigger.setAttribute("aria-expanded", "true");
    const input = bar.querySelector("input");
    if (input) { bar.classList.toggle("has-value", Boolean(input.value)); input.focus(); }
    bar.dispatchEvent(new CustomEvent("mx-search-open", { bubbles: true }));
  }
  function closeSearchBar(returnFocus) {
    if (!openSearch) return;
    const { bar, trigger } = openSearch;
    bar.hidden = true;
    openSearch = null;
    if (trigger) { trigger.setAttribute("aria-expanded", "false"); if (returnFocus) trigger.focus(); }
    bar.dispatchEvent(new CustomEvent("mx-search-close", { bubbles: true }));
  }
  doc.addEventListener("click", (e) => {
    const t = e.target;
    const opener = t.closest && t.closest("[data-mx-search-open]");
    if (opener) {
      const id = opener.getAttribute("data-mx-search-open");
      if (openSearch && openSearch.bar.id === id) closeSearchBar(true);
      else openSearchBar(id, opener);
      return;
    }
    if (!openSearch) return;
    if (!openSearch.bar.contains(t)) {
      if (!openSearch.bar.hasAttribute("data-mx-search-keep-open")) closeSearchBar(false);
      return;
    }
    if (t.closest("[data-mx-search-close]")) { closeSearchBar(true); return; }
    if (t.closest("[data-mx-search-clear]")) {
      const input = openSearch.bar.querySelector("input");
      if (input) { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); input.focus(); }
    }
  });
  doc.addEventListener("input", (e) => {
    const bar = e.target.closest && e.target.closest(".mx-search-topbar");
    if (bar) bar.classList.toggle("has-value", Boolean(e.target.value));
  });
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openSearch && openSearch.bar.contains(doc.activeElement)) { e.preventDefault(); closeSearchBar(true); }
  });
  // The bar is for narrow screens: close it when the window grows past the breakpoint
  const wideQuery = matchMedia("(width >= 768px)");
  if (wideQuery.addEventListener) wideQuery.addEventListener("change", (e) => { if (e.matches) closeSearchBar(false); });

  // ------------------------------------------------------------- menus (split buttons, overflow menus)
  // NotComeOne: an open menu or dropdown only closes with Escape. Choosing an item, clicking outside or on its button,
  // Tab, scrolling and opening another one all leave it open. It still goes when its button or page does.
  const menusStay = /notcomeone/i.test(navigator.userAgent);
  let openMenu = null, menuSequence = 0;
  const stuckMenus = [], stuckLists = []; // open ones behind openMenu and openListbox (NotComeOne only)
  // Makes the menu (or list) that holds the target the current one
  function useMenu(target) {
    const index = stuckMenus.findIndex(entry => entry.menu.contains(target));
    if (index < 0) return;
    const [entry] = stuckMenus.splice(index, 1);
    if (openMenu) stuckMenus.push(openMenu);
    openMenu = entry;
  }
  function useList(list) {
    const index = stuckLists.findIndex(entry => entry.list === list);
    if (index < 0) return;
    const [entry] = stuckLists.splice(index, 1);
    if (openListbox) stuckLists.push(openListbox);
    openListbox = entry;
  }
  const singleMenus = () => [...stuckMenus, openMenu].filter(Boolean);
  const openLists = () => [...stuckLists, openListbox].filter(Boolean);
  function closeMenusWhere(test) {
    for (const entry of singleMenus()) if (test(entry.trigger)) { useMenu(entry.menu); closeMenu(false); }
    for (const entry of openLists()) if (test(entry.box)) { useList(entry.list); closeListbox(false); }
  }
  // Closes the menus and lists opened from inside a page or panel that is going away
  function closeMenusOf(scope) {
    for (const entry of [...panelMenus]) if (scope.contains(entry.trigger) || scope.contains(entry.boundary)) closePanelMenu(entry);
    closeMenusWhere(node => scope.contains(node));
  }
  const dropOrphanMenus = () => closeMenusWhere(node => !node.isConnected);
  // Escape closes one at a time: the one with the focus, else the last one opened. First in line, so a dialog behind it stays.
  if (menusStay) addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    const open = [...panelMenus, ...singleMenus(), ...openLists()];
    if (!open.length) return;
    const entry = open.find(item => (item.menu || item.list).contains(doc.activeElement)) || open.reduce((last, item) => item.sequence > last.sequence ? item : last);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (entry.list) { useList(entry.list); closeListbox(true); }
    else if (panelMenus.has(entry)) closePanelMenu(entry, true);
    else { useMenu(entry.menu); closeMenu(true); }
  }, true);
  const panelMenus = new Set();
  let panelMenuSequence = 0;
  const boundMenus = new WeakMap();
  const enabledMenuItems = ".mx-menu-item:not([hidden]):not(:disabled)";
  // Kept menus (opt-in, MunetiosExpressive.keepMenus()): every menu stays in the page, hidden, before it's first
  // opened and after it closes. A menu whose button left the page goes with it.
  let keepMenus = false, menuTimer = 0;
  const waitingMenus = new Set(), keptMenus = new Set();
  function mountMenus() {
    menuTimer = 0;
    for (const entry of [...keptMenus]) {
      if (entry.trigger.isConnected) continue;
      keptMenus.delete(entry);
      if (entry.menu.hidden) entry.menu.remove();
    }
    for (const entry of [...waitingMenus]) {
      const { trigger, menu, portal } = entry;
      if (!trigger.isConnected || boundMenus.get(trigger)?.menu !== menu) {
        if (++entry.tries > 20) waitingMenus.delete(entry);
        continue;
      }
      waitingMenus.delete(entry);
      if (menu.isConnected) continue;
      menu.hidden = true;
      (portal ? doc.body : trigger.closest(".mx-menu-anchor") || doc.body).append(menu);
      scan(menu); translate(menu);
      keptMenus.add(entry);
    }
    if (waitingMenus.size) scheduleMenus(1000);
  }
  function scheduleMenus(delay = 200) { if (keepMenus && !menuTimer) menuTimer = setTimeout(mountMenus, delay); }
  function bindMenu(trigger, menu, { portal = false, keepMounted = false, multiple = false, boundary = null, createMenu = null } = {}) {
    boundMenus.set(trigger, { menu, portal, keepMounted, multiple, boundary, createMenu });
    if (menu) { waitingMenus.add({ trigger, menu, portal, tries: 0 }); scheduleMenus(); }
  }
  function closePanelMenu(entry, focus = false) {
    if (!panelMenus.delete(entry)) return;
    if (keepMenus && entry.trigger.isConnected && ![...panelMenus].some(item => item.trigger === entry.trigger)) {
      entry.menu.hidden = true;
      keptMenus.add(entry);
    } else entry.menu.remove();
    const siblings = [...panelMenus].filter(item => item.trigger === entry.trigger);
    entry.trigger.setAttribute("aria-expanded", String(siblings.length > 0));
    if (siblings.length) entry.trigger.setAttribute("aria-controls", siblings.map(item => item.menu.id).join(" "));
    else entry.trigger.removeAttribute("aria-controls");
    entry.menu.dispatchEvent(new CustomEvent("mx-menu-close", { detail: { trigger: entry.trigger } }));
    if (focus && entry.trigger.isConnected) entry.trigger.focus();
  }
  function positionPanelMenu({ menu, trigger }) {
    const t = trigger.getBoundingClientRect();
    const width = menu.offsetWidth, height = menu.offsetHeight;
    const rtl = getComputedStyle(trigger).direction === "rtl";
    const left = Math.max(8, Math.min(rtl ? t.left : t.right - width, innerWidth - width - 8));
    let top = t.bottom + 8;
    if (top + height > innerHeight - 8 && t.top - height - 8 > 8) top = t.top - height - 8;
    menu.style.left = left + "px";
    menu.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + "px";
  }
  function showPanelMenu(trigger, bound) {
    const original = bound.menu;
    const menu = bound.createMenu ? bound.createMenu() : original?.cloneNode(true);
    if (!menu) return;
    const suffix = "-panel-" + ++panelMenuSequence;
    const ids = new Map();
    for (const node of [menu, ...menu.querySelectorAll("[id]")]) {
      if (node.id) { ids.set(node.id, node.id + suffix); node.id += suffix; }
    }
    menu.id ||= "mx-menu" + suffix;
    for (const node of [menu, ...menu.querySelectorAll("*")]) {
      for (const attr of ["aria-controls", "aria-labelledby", "aria-describedby", "for"]) {
        if (node.hasAttribute(attr)) node.setAttribute(attr, node.getAttribute(attr).split(/\s+/).map(id => ids.get(id) || id).join(" "));
      }
    }
    if (!bound.createMenu && original) {
      menu.addEventListener("mx-select", event => {
        if (!original.dispatchEvent(new CustomEvent("mx-select", { cancelable: true, detail: event.detail }))) event.preventDefault();
      });
    }
    for (const kept of [...keptMenus]) if (kept.trigger === trigger && kept.menu.hidden && kept.menu.hasAttribute("data-mx-panel-menu")) { kept.menu.remove(); keptMenus.delete(kept); }
    const boundary = typeof bound.boundary === "function" ? bound.boundary() : bound.boundary || trigger.parentElement;
    const entry = { menu, trigger, boundary, sequence: ++menuSequence };
    panelMenus.add(entry);
    menu.hidden = false;
    menu.classList.add("mx-menu-fixed");
    menu.setAttribute("data-mx-panel-menu", "");
    doc.body.append(menu);
    scan(menu); translate(menu);
    positionPanelMenu(entry);
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-controls", [...panelMenus].filter(item => item.trigger === trigger).map(item => item.menu.id).join(" "));
    (menu.querySelector(`${enabledMenuItems}[aria-checked='true']`) || menu.querySelector(enabledMenuItems))?.focus();
  }
  doc.addEventListener("click", event => {
    const inside = [...panelMenus].filter(entry => entry.menu.contains(event.target));
    for (const entry of [...panelMenus]) {
      if (!entry.trigger.isConnected || !entry.boundary?.isConnected ||
          !menusStay && !entry.boundary.contains(event.target) && !inside.some(item => item.boundary === entry.boundary)) closePanelMenu(entry);
    }
  }, true);
  const repositionPanelMenus = () => {
    for (const entry of [...panelMenus]) {
      if (!entry.trigger.isConnected || !entry.boundary?.isConnected) closePanelMenu(entry);
      else positionPanelMenu(entry);
    }
  };
  addEventListener("resize", repositionPanelMenus);
  addEventListener("scroll", repositionPanelMenus, { capture: true, passive: true });
  function closeMenu(focusTrigger) {
    if (!openMenu) return;
    const { menu, trigger } = openMenu;
    menu.hidden = true;
    const bound = boundMenus.get(trigger);
    if (bound?.menu === menu && !bound.keepMounted) {
      if (keepMenus && trigger.isConnected) { if (![...keptMenus].some(item => item.menu === menu)) keptMenus.add({ trigger, menu }); }
      else menu.remove();
    }
    trigger.setAttribute("aria-expanded", "false");
    openMenu = stuckMenus.pop() || null;
    menu.dispatchEvent(new CustomEvent("mx-menu-close", { detail: { trigger } }));
    if (focusTrigger) trigger.focus();
  }
  function showMenu(trigger) {
    const bound = boundMenus.get(trigger);
    if (bound?.multiple) { showPanelMenu(trigger, bound); return; }
    const menu = bound?.menu || doc.getElementById(trigger.getAttribute("data-mx-menu"));
    if (!menu) return;
    if (menusStay) {
      const entry = singleMenus().find(item => item.trigger === trigger);
      if (entry) { useMenu(entry.menu); entry.menu.querySelector(enabledMenuItems)?.focus(); return; }
      if (singleMenus().some(item => item.menu === menu)) { useMenu(menu); closeMenu(false); } // one menu shared by many buttons moves to this one
      if (openMenu) { stuckMenus.push(openMenu); openMenu = null; }
    }
    if (openMenu && openMenu.trigger === trigger) { closeMenu(false); return; }
    closeMenu(false);
    menu.hidden = false;
    const anchor = trigger.closest(".mx-menu-anchor");
    if (bound) {
      (bound.portal ? doc.body : anchor || doc.body).append(menu);
      scan(menu);
      translate(menu);
    }
    if (anchor && anchor.contains(menu)) {
      // Menu sits next to its trigger: CSS places it; flip to the end edge if it would leave the screen
      menu.classList.remove("mx-menu-end", "mx-menu-fixed");
      const r = menu.getBoundingClientRect();
      if (r.right > innerWidth - 8 || r.left < 8) menu.classList.add("mx-menu-end");
    } else {
      // Menu lives elsewhere (e.g. at the end of <body>): place it under the trigger, end-aligned, kept on screen
      menu.classList.add("mx-menu-fixed");
      const t = trigger.getBoundingClientRect();
      const w = menu.offsetWidth, h = menu.offsetHeight;
      const rtl = getComputedStyle(trigger).direction === "rtl";
      let left = rtl ? t.left : t.right - w;
      left = Math.min(Math.max(8, left), innerWidth - w - 8);
      let top = t.bottom + 8;
      if (top + h > innerHeight - 8 && t.top - h - 8 > 8) top = t.top - h - 8;
      top = Math.max(8, Math.min(top, innerHeight - h - 8));
      menu.style.left = left + "px";
      menu.style.top = top + "px";
    }
    trigger.setAttribute("aria-expanded", "true");
    openMenu = { menu, trigger, sequence: ++menuSequence };
    const first = menu.querySelector(`${enabledMenuItems}[aria-checked='true']`) || menu.querySelector(enabledMenuItems);
    if (first) first.focus();
  }
  // A menu placed by coordinates would drift from its trigger, so scrolling or resizing closes it
  const closeFixedMenu = (e) => {
    if (menusStay) {
      for (const entry of singleMenus()) if (entry.menu.classList.contains("mx-menu-fixed")) positionPanelMenu(entry);
      return;
    }
    if (openMenu && openMenu.menu.classList.contains("mx-menu-fixed") && !(e && e.target && e.target.nodeType === 1 && openMenu.menu.contains(e.target))) closeMenu(false);
  };
  addEventListener("resize", closeFixedMenu);
  addEventListener("scroll", closeFixedMenu, { capture: true, passive: true });
  doc.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-mx-menu]");
    if (trigger) { e.preventDefault(); showMenu(trigger); return; }
    const panelEntry = [...panelMenus].find(entry => entry.menu.contains(e.target));
    if (panelEntry) {
      const item = e.target.closest(".mx-menu-item");
      if (!item?.matches(enabledMenuItems)) return;
      if (item.getAttribute("role") === "menuitemradio") panelEntry.menu.querySelectorAll("[role=menuitemradio]").forEach(node => node.setAttribute("aria-checked", String(node === item)));
      const checkbox = item.getAttribute("role") === "menuitemcheckbox";
      if (checkbox) item.setAttribute("aria-checked", String(item.getAttribute("aria-checked") !== "true"));
      const dismiss = panelEntry.menu.dispatchEvent(new CustomEvent("mx-select", { bubbles: true, cancelable: true, detail: { item, value: item.getAttribute("data-value") || item.textContent.trim() } }));
      // Like a single menu: a choice closes it (so a dialog it opens isn't covered), unless the handler cancels or it's a checkbox
      if (dismiss && !checkbox && !menusStay) closePanelMenu(panelEntry, true);
      return;
    }
    useMenu(e.target);
    if (!openMenu) return;
    const item = e.target.closest(".mx-menu-item");
    if (item && openMenu.menu.contains(item)) {
      if (!item.matches(enabledMenuItems)) return;
      if (item.getAttribute("role") === "menuitemradio") openMenu.menu.querySelectorAll("[role=menuitemradio]").forEach((i) => i.setAttribute("aria-checked", String(i === item)));
      if (item.getAttribute("role") === "menuitemcheckbox") { item.setAttribute("aria-checked", String(item.getAttribute("aria-checked") !== "true")); return; }
      const dismiss = openMenu.menu.dispatchEvent(new CustomEvent("mx-select", { bubbles: true, cancelable: true, detail: { item, value: item.getAttribute("data-value") || item.textContent.trim() } }));
      if (dismiss && !menusStay) closeMenu(true);
      return;
    }
    if (!menusStay && !openMenu.menu.contains(e.target)) closeMenu(false);
  });

  // ------------------------------------------------------------- keyboard
  doc.addEventListener("keydown", (e) => {
    const panelEntry = [...panelMenus].find(entry => entry.menu.contains(doc.activeElement));
    if (panelEntry) {
      const items = [...panelEntry.menu.querySelectorAll(enabledMenuItems)];
      const i = items.indexOf(doc.activeElement);
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        items[next]?.focus();
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); closePanelMenu(panelEntry, true); return; }
    }
    useMenu(doc.activeElement);
    if (openMenu && openMenu.menu.contains(doc.activeElement)) {
      const items = [...openMenu.menu.querySelectorAll(enabledMenuItems)];
      const i = items.indexOf(doc.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
      else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
      else if (e.key === "Tab" && !menusStay) closeMenu(false);
    }
    if (e.key === "Escape") {
      if (openMenu) { closeMenu(true); return; }
      const fabMenu = doc.querySelector(".mx-fab-menu.is-open");
      if (fabMenu) { setFabMenu(fabMenu, false); fabMenu.querySelector(".mx-fab").focus(); return; }
      if (openSheets.length) { closeSheet(openSheets[openSheets.length - 1]); return; }
    }
    const tab = e.target.closest && e.target.closest(".mx-tabs [role=tab]:not([hidden])");
    if (tab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
      const tabs = [...tab.closest(".mx-tabs").querySelectorAll("[role=tab]:not([hidden])")];
      const rtl = getComputedStyle(tab).direction === "rtl";
      let i = tabs.indexOf(tab);
      if (e.key === "Home") i = 0; else if (e.key === "End") i = tabs.length - 1;
      else i = (i + ((e.key === "ArrowRight") !== rtl ? 1 : -1) + tabs.length) % tabs.length;
      e.preventDefault(); selectTab(tabs[i]); tabs[i].focus();
    }
  });

  // ------------------------------------------------------------- tabs and segmented controls
  function placeIndicator(bar) {
    const ind = bar.querySelector(":scope > .mx-tabs-indicator");
    const on = bar.querySelector(":scope > [aria-selected='true'], :scope > [aria-pressed='true']");
    if (!ind || !on) return;
    bar.style.setProperty("--mx-x", on.offsetLeft + "px");
    bar.style.setProperty("--mx-w", on.offsetWidth + "px");
    ind.style.setProperty("--mx-x", on.offsetLeft + "px");
    ind.style.setProperty("--mx-w", on.offsetWidth + "px");
  }
  function syncTabPanels(tabs) {
    const panels = new Map();
    for (const tab of tabs) {
      const selected = !tab.hidden && tab.getAttribute("aria-selected") === "true";
      tab.tabIndex = selected ? 0 : -1;
      const panel = doc.getElementById(tab.getAttribute("aria-controls"));
      if (panel) panels.set(panel, selected || panels.get(panel) === true);
    }
    for (const [panel, selected] of panels) {
      panel.setAttribute("role", "tabpanel");
      panel.hidden = !selected;
    }
  }
  function selectTab(tab) {
    if (tab.hidden) return;
    const bar = tab.closest(".mx-tabs");
    const tabs = bar.querySelectorAll("[role=tab]");
    tabs.forEach(t => t.setAttribute("aria-selected", String(t === tab)));
    syncTabPanels(tabs);
    placeIndicator(bar);
  }
  doc.addEventListener("click", (e) => {
    const tab = e.target.closest(".mx-tabs [role=tab]");
    if (tab) { selectTab(tab); return; }
    const seg = e.target.closest(".mx-segmented > button");
    if (seg) {
      const bar = seg.parentElement;
      bar.querySelectorAll(":scope > button").forEach((b) => b.setAttribute("aria-pressed", String(b === seg)));
      placeIndicator(bar);
      bar.dispatchEvent(new CustomEvent("mx-change", { bubbles: true, detail: { value: seg.value || seg.textContent.trim() } }));
    }
  });
  const resizeIO = "ResizeObserver" in window ? new ResizeObserver((entries) => entries.forEach((en) => placeIndicator(en.target))) : null;

  // ------------------------------------------------------------- sliders, counters
  function paintSlider(input) {
    const min = Number(input.min || 0), max = Number(input.max || 100);
    input.style.setProperty("--p", (max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0) + "%");
    const out = input.closest(".mx-slider") && input.closest(".mx-slider").querySelector("output");
    if (out) out.textContent = new Intl.NumberFormat(locale).format(Number(input.value)) + (out.getAttribute("data-suffix") || "");
  }
  doc.addEventListener("input", (e) => {
    if (e.target.matches(".mx-slider input[type=range]")) paintSlider(e.target);
    if (e.target.matches("[data-mx-count]")) paintCount(e.target);
  });
  function paintCount(field) {
    const out = doc.getElementById(field.getAttribute("data-mx-count"));
    if (out) out.textContent = new Intl.NumberFormat(locale).format(field.value.length) + (field.maxLength > 0 ? " / " + new Intl.NumberFormat(locale).format(field.maxLength) : "");
  }

  // ------------------------------------------------------------- rating
  function enhanceRating(el) {
    if (el._mxPaint) return;
    const total = Number(el.getAttribute("data-max")) || 5;
    if (!el.children.length) for (let i = 1; i <= total; i++) { const b = doc.createElement("button"); b.type = "button"; b.setAttribute("role", "radio"); el.appendChild(b); }
    el.setAttribute("role", "radiogroup");
    const buttons = [...el.querySelectorAll("button")];
    el._mxPaint = () => {
      const v = Number(el.getAttribute("data-value")) || 0;
      buttons.forEach((b, i) => { b.classList.toggle("is-on", i < v); b.setAttribute("aria-checked", String(i + 1 === v)); b.setAttribute("aria-label", t("rated", { n: i + 1 })); b.tabIndex = (i + 1 === v || (!v && i === 0)) ? 0 : -1; });
    };
    buttons.forEach((b, i) => {
      b.addEventListener("click", () => { el.setAttribute("data-value", String(i + 1)); el._mxPaint(); b.classList.add("is-pop"); setTimeout(() => b.classList.remove("is-pop"), 500); el.dispatchEvent(new CustomEvent("mx-change", { bubbles: true, detail: { value: i + 1 } })); });
      b.addEventListener("keydown", (e) => {
        const rtl = getComputedStyle(el).direction === "rtl";
        const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = Math.min(buttons.length, Math.max(1, (Number(el.getAttribute("data-value")) || 0) + (rtl && e.key.startsWith("Arrow") && (e.key === "ArrowRight" || e.key === "ArrowLeft") ? -d : d)));
        buttons[n - 1].click(); buttons[n - 1].focus();
      });
    });
    el._mxPaint();
  }

  // ------------------------------------------------------------- tooltips ([data-tooltip])
  let tip = null, tipHost = null, tipTimer = 0;
  function showTip(host) {
    const text = host.getAttribute("data-tooltip");
    if (!text) return;
    if (!tip) { tip = doc.createElement("div"); tip.className = "mu-tooltip mu-tooltip-floating"; tip.setAttribute("role", "tooltip"); tip.id = "mx-tooltip"; doc.body.appendChild(tip); }
    tip.textContent = text;
    tipHost = host;
    host.setAttribute("aria-describedby", "mx-tooltip");
    const r = host.getBoundingClientRect();
    tip.style.left = "0px"; tip.style.top = "0px";
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let top = r.top - th - 10;
    if (top < 8) top = r.bottom + 10;
    const left = Math.min(innerWidth - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2));
    tip.style.left = left + "px"; tip.style.top = top + "px";
    tip.classList.add("is-visible");
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (tip) tip.classList.remove("is-visible");
    if (tipHost) tipHost.removeAttribute("aria-describedby");
    tipHost = null;
  }
  doc.addEventListener("pointerover", (e) => {
    const host = e.target.closest && e.target.closest("[data-tooltip]");
    if (!host || host === tipHost || e.pointerType === "touch") return;
    clearTimeout(tipTimer); tipTimer = setTimeout(() => showTip(host), 350);
  });
  doc.addEventListener("pointerout", (e) => { const host = e.target.closest && e.target.closest("[data-tooltip]"); if (host && !host.contains(e.relatedTarget)) hideTip(); });
  doc.addEventListener("focusin", (e) => { const host = e.target.closest && e.target.closest("[data-tooltip]"); if (host && host.matches(":focus-visible")) showTip(host); });
  doc.addEventListener("focusout", hideTip);
  addEventListener("scroll", hideTip, { passive: true, capture: true });

  // ------------------------------------------------------------- sheets
  const openSheets = [];
  let scrim = null;
  function openSheet(id, opener) {
    const sheet = typeof id === "string" ? doc.getElementById(id) : id;
    if (!sheet || sheet.classList.contains("is-open")) return;
    if (!scrim) { scrim = doc.createElement("div"); scrim.className = "mx-scrim"; doc.body.appendChild(scrim); }
    if (sheet.parentElement !== doc.body) doc.body.appendChild(sheet);
    sheet._mxOpener = opener || doc.activeElement;
    sheet.setAttribute("role", sheet.getAttribute("role") || "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.style.removeProperty("--mx-drag");
    sheet.classList.add("is-open");
    scrim.classList.add("is-open");
    openSheets.push(sheet);
    requestAnimationFrame(() => { const f = sheet.querySelector("[autofocus], button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"); if (f) f.focus({ preventScroll: true }); });
  }
  function closeSheet(sheet) {
    if (!sheet) return;
    sheet.classList.remove("is-open", "is-dragging");
    sheet.style.removeProperty("--mx-drag");
    const i = openSheets.indexOf(sheet);
    if (i >= 0) openSheets.splice(i, 1);
    if (!openSheets.length && scrim) scrim.classList.remove("is-open");
    if (sheet._mxOpener && sheet._mxOpener.focus) sheet._mxOpener.focus({ preventScroll: true });
  }
  // Drag the bottom sheet grip down to close
  doc.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest(".mx-sheet-grip");
    if (!grip) return;
    const sheet = grip.closest(".mx-sheet");
    const startY = e.clientY;
    let dy = 0;
    sheet.classList.add("is-dragging");
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => { dy = Math.max(0, ev.clientY - startY); sheet.style.setProperty("--mx-drag", dy + "px"); };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      sheet.classList.remove("is-dragging");
      if (dy > Math.min(160, sheet.offsetHeight / 3)) closeSheet(sheet);
      else sheet.style.removeProperty("--mx-drag");
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up, { once: true });
    grip.addEventListener("pointercancel", up, { once: true });
  });

  // ------------------------------------------------------------- accordion (data-single closes siblings)
  doc.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d.tagName !== "DETAILS" || !d.open) return;
    const acc = d.closest(".mx-accordion[data-single]");
    if (acc) acc.querySelectorAll(":scope > details[open]").forEach((o) => { if (o !== d) o.open = false; });
  }, true);

  // ------------------------------------------------------------- calendar
  function firstDay(loc) {
    try { const info = new Intl.Locale(loc); const w = info.getWeekInfo ? info.getWeekInfo() : info.weekInfo; if (w && w.firstDay) return w.firstDay % 7; } catch (e) {}
    return /^(en-US|es-419|es-US|pt-BR|zh-TW|ko|hi|ar|fr-CA)/.test(loc) ? 0 : 1;
  }
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  function enhanceCalendar(cal) {
    if (cal._mxRender) return;
    const now = new Date();
    let view = new Date(now.getFullYear(), now.getMonth(), 1);
    let selected = cal.getAttribute("data-value") || "";
    cal.innerHTML = '<div class="mx-calendar-head"><h3 aria-live="polite"></h3><button type="button" class="mx-icon-btn mx-icon-btn-sm" data-dir="-1"><icon name="chevron-left" class="mx-icon-flip"></icon></button><button type="button" class="mx-icon-btn mx-icon-btn-sm" data-dir="1"><icon name="chevron-right" class="mx-icon-flip"></icon></button></div><div class="mx-calendar-grid" role="grid"></div>';
    const title = cal.querySelector("h3"), grid = cal.querySelector(".mx-calendar-grid");
    cal._mxRender = () => {
      const fmtMonth = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
      const fmtDow = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
      const fmtLong = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
      const num = new Intl.NumberFormat(locale);
      title.textContent = fmtMonth.format(view);
      cal.querySelector("[data-dir='-1']").setAttribute("aria-label", t("previous"));
      cal.querySelector("[data-dir='1']").setAttribute("aria-label", t("next"));
      const fd = firstDay(locale);
      let html = "";
      for (let i = 0; i < 7; i++) { const d = new Date(2026, 10, 1 + ((fd + i - 0 + 7) % 7)); /* Nov 1 2026 is a Sunday */ html += '<span class="mx-calendar-dow" aria-hidden="true">' + fmtDow.format(d) + "</span>"; }
      const offset = (view.getDay() - fd + 7) % 7;
      const start = new Date(view.getFullYear(), view.getMonth(), 1 - offset);
      const today = iso(now);
      for (let i = 0; i < 42; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const k = iso(d);
        html += '<button type="button" class="mx-calendar-day' + (d.getMonth() !== view.getMonth() ? " is-muted" : "") + (k === today ? " is-today" : "") + '" data-date="' + k + '" aria-pressed="' + (k === selected) + '" aria-label="' + fmtLong.format(d) + '" data-mu-ripple>' + num.format(d.getDate()) + "</button>";
      }
      grid.innerHTML = html;
    };
    cal.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-dir]");
      if (nav) { view = new Date(view.getFullYear(), view.getMonth() + Number(nav.getAttribute("data-dir")), 1); cal._mxRender(); return; }
      const day = e.target.closest(".mx-calendar-day");
      if (day) { selected = day.getAttribute("data-date"); cal.setAttribute("data-value", selected); cal.querySelectorAll(".mx-calendar-day").forEach((b) => b.setAttribute("aria-pressed", String(b === day))); cal.dispatchEvent(new CustomEvent("mx-change", { bubbles: true, detail: { value: selected } })); }
    });
    cal._mxRender();
  }

  // ------------------------------------------------------------- listbox select (never a native <select>)
  // Markup: <div class="mx-listbox" data-value="b" aria-labelledby="labelId" data-placeholder="Choose">
  //           <div role="listbox"><div role="option" data-value="a" data-mx-i18n="…">A</div>…</div></div>
  // Code:   MunetiosExpressive.listbox({ label | labelledBy, value, placeholder, options: [{ value, label, icon, sub, disabled }], onChange })
  //         MunetiosExpressive.setListboxOptions(box, options)
  // box.value reads and sets the value; picking one fires a bubbling "change" with detail.value.
  // The button names the field and its value; the list opens over the page (also inside dialogs and glass),
  // with arrow keys, Home/End, type-ahead, Enter/Space to pick, Escape to close (focus goes back to the button).
  let openListbox = null;
  let listboxSeq = 0;
  const listboxOptions = (box) => [...box._mxList.querySelectorAll("[role=option]")];
  const usableOption = (o) => o && o.getAttribute("aria-disabled") !== "true" && !o.hidden;
  function syncListbox(box) {
    if (!box._mxList) return;
    const value = box.getAttribute("data-value") ?? "";
    let shown = null;
    listboxOptions(box).forEach((o) => {
      const on = o.getAttribute("data-value") === value;
      o.setAttribute("aria-selected", String(on));
      o.classList.toggle("is-selected", on);
      if (on) shown = o;
    });
    const label = box._mxButton.querySelector(".mx-listbox-value");
    const text = shown ? (shown.querySelector(".mx-listbox-text > bdi") || shown.querySelector(".mx-listbox-text") || shown).textContent.trim() : box.getAttribute("data-placeholder") || "";
    label.textContent = text;
    label.classList.toggle("is-placeholder", !shown);
  }
  function prepareOption(o, box) {
    o.id ||= box._mxList.id + "-" + listboxSeq++;
    o.classList.add("mu-menu-item");
    if (!o.querySelector(".mx-listbox-check")) { const c = icon("check"); c.classList.add("mx-listbox-check"); c.setAttribute("aria-hidden", "true"); o.append(c); }
  }
  function enhanceListbox(box) {
    if (box._mxList) return;
    const id = "mx-lb-" + listboxSeq++;
    let list = box.querySelector(":scope > [role=listbox]");
    if (!list) { list = doc.createElement("div"); list.setAttribute("role", "listbox"); box.append(list); }
    list.id ||= id + "-list";
    list.hidden = true;
    list.tabIndex = -1;
    list.classList.add("mu-menu", "mu-menu-floating", "mx-listbox-list");
    let button = box.querySelector(":scope > button");
    if (!button) { button = doc.createElement("button"); box.prepend(button); }
    button.type = "button";
    button.classList.add("mu-select-button", "mx-listbox-button");
    if (!button.querySelector(".mx-listbox-value")) {
      const value = doc.createElement("span");
      value.className = "mx-listbox-value";
      const chevron = icon("chevron-down");
      chevron.classList.add("mx-listbox-chevron");
      chevron.setAttribute("aria-hidden", "true");
      button.replaceChildren(value, chevron);
    }
    const value = button.querySelector(".mx-listbox-value");
    value.id ||= id + "-value";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", list.id);
    let nameId = box.getAttribute("aria-labelledby");
    if (!nameId && box.hasAttribute("aria-label")) {
      const name = doc.createElement("span");
      name.className = "mx-visually-hidden";
      name.id = id + "-name";
      name.textContent = box.getAttribute("aria-label");
      box.append(name);
      nameId = name.id;
      box.removeAttribute("aria-label");
    }
    if (nameId) { button.setAttribute("aria-labelledby", nameId + " " + value.id); list.setAttribute("aria-labelledby", nameId); }
    box._mxList = list;
    box._mxButton = button;
    listboxOptions(box).forEach((o) => prepareOption(o, box));
    Object.defineProperty(box, "value", {
      configurable: true,
      get: () => box.getAttribute("data-value") ?? "",
      set: (v) => { box.setAttribute("data-value", v == null ? "" : String(v)); syncListbox(box); },
    });
    Object.defineProperty(box, "disabled", {
      configurable: true,
      get: () => button.disabled,
      set: (v) => { button.disabled = Boolean(v); box.classList.toggle("is-disabled", Boolean(v)); },
    });
    if (box.hasAttribute("data-disabled")) box.disabled = true;
    button.addEventListener("click", () => (!menusStay && openListbox && openListbox.box === box ? closeListbox(true) : showListbox(box)));
    button.addEventListener("keydown", (e) => {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); showListbox(box, e.key === "ArrowUp" ? -1 : 0); }
    });
    list.addEventListener("mousedown", (e) => e.preventDefault());
    list.addEventListener("click", (e) => {
      const o = e.target.closest("[role=option]");
      if (usableOption(o)) pickListbox(o);
    });
    list.addEventListener("pointermove", (e) => {
      useList(list);
      const o = e.target.closest("[role=option]");
      if (usableOption(o) && openListbox) activateListbox(o, false);
    });
    list.addEventListener("keydown", listboxKeys);
    syncListbox(box);
  }
  function activateListbox(o, scroll = true) {
    const { box, list } = openListbox;
    listboxOptions(box).forEach((x) => x.classList.toggle("is-active", x === o));
    openListbox.active = o;
    if (o) { list.setAttribute("aria-activedescendant", o.id); if (scroll) o.scrollIntoView({ block: "nearest" }); }
  }
  function placeListbox(entry = openListbox) {
    if (!entry) return;
    const { button, list } = entry;
    const r = button.getBoundingClientRect();
    const vv = window.visualViewport;
    const width = vv ? vv.width : innerWidth, height = vv ? vv.height : innerHeight;
    list.style.minWidth = r.width + "px";
    list.style.maxWidth = Math.max(r.width, Math.min(width - 24, 520)) + "px";
    const below = height - r.bottom - 20, above = r.top - 20;
    const up = list.offsetHeight > below && above > below;
    list.style.maxHeight = Math.max(160, Math.min(up ? above : below, height * 0.6)) + "px";
    const rtl = getComputedStyle(button).direction === "rtl";
    const left = rtl ? r.right - list.offsetWidth : r.left;
    list.style.left = Math.max(12, Math.min(left, width - list.offsetWidth - 12)) + "px";
    const top = up ? r.top - list.offsetHeight - 8 : r.bottom + 8;
    // It can outlive a scroll that takes its button away (NotComeOne): keep it on screen
    list.style.top = (menusStay ? Math.max(8, Math.min(top, height - list.offsetHeight - 8)) : top) + "px";
  }
  function showListbox(box, start = 0) {
    if (box.disabled) return;
    const list = box._mxList, button = box._mxButton;
    if (menusStay) {
      useList(list);
      if (openListbox?.box === box) { list.focus({ preventScroll: true }); return; }
      if (openListbox) { stuckLists.push(openListbox); openListbox = null; }
    }
    closeListbox(false);
    // Above dialogs and outside glass parents (a backdrop-filter parent would trap a fixed list)
    const fullscreen = doc.fullscreenElement;
    (fullscreen && fullscreen.contains(box) ? fullscreen : doc.body).append(list);
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
    button.classList.add("is-open");
    openListbox = { box, list, button, active: null, typed: "", typedAt: 0, sequence: ++menuSequence };
    placeListbox();
    const usable = listboxOptions(box).filter(usableOption);
    const selected = usable.find((o) => o.getAttribute("aria-selected") === "true");
    activateListbox(selected || (start < 0 ? usable[usable.length - 1] : usable[0]) || null);
    list.focus({ preventScroll: true });
  }
  function closeListbox(focus) {
    if (!openListbox) return;
    const { box, list, button } = openListbox;
    openListbox = stuckLists.pop() || null;
    list.hidden = true;
    list.removeAttribute("aria-activedescendant");
    box.append(list);
    button.setAttribute("aria-expanded", "false");
    button.classList.remove("is-open");
    if (focus && button.isConnected) button.focus({ preventScroll: true });
  }
  function pickListbox(o) {
    useList(o.closest("[role=listbox]"));
    const box = openListbox.box;
    const value = o.getAttribute("data-value");
    const changed = value !== box.value;
    box.value = value;
    if (menusStay) activateListbox(o, false); else closeListbox(true);
    if (changed) box.dispatchEvent(new CustomEvent("change", { bubbles: true, detail: { value } }));
  }
  function listboxKeys(e) {
    useList(e.currentTarget);
    if (!openListbox) return;
    const usable = listboxOptions(openListbox.box).filter(usableOption);
    const i = usable.indexOf(openListbox.active);
    if (e.key === "ArrowDown") { e.preventDefault(); activateListbox(usable[Math.min(usable.length - 1, i + 1)]); }
    else if (e.key === "ArrowUp") { e.preventDefault(); activateListbox(usable[Math.max(0, i - 1)]); }
    else if (e.key === "Home") { e.preventDefault(); activateListbox(usable[0]); }
    else if (e.key === "End") { e.preventDefault(); activateListbox(usable[usable.length - 1]); }
    else if (e.key === "PageDown") { e.preventDefault(); activateListbox(usable[Math.min(usable.length - 1, i + 8)]); }
    else if (e.key === "PageUp") { e.preventDefault(); activateListbox(usable[Math.max(0, i - 8)]); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (openListbox.active) pickListbox(openListbox.active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeListbox(true); }
    else if (e.key === "Tab") { if (!menusStay) closeListbox(false); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      openListbox.typed = (now - openListbox.typedAt < 700 ? openListbox.typed : "") + e.key.toLocaleLowerCase(locale);
      openListbox.typedAt = now;
      const typed = openListbox.typed;
      const from = typed.length === 1 ? i + 1 : i;
      const ordered = usable.slice(Math.max(0, from)).concat(usable.slice(0, Math.max(0, from)));
      const hit = ordered.find((o) => o.textContent.trim().toLocaleLowerCase(locale).startsWith(typed));
      if (hit) activateListbox(hit);
    }
  }
  doc.addEventListener("pointerdown", (e) => {
    if (!menusStay && openListbox && !openListbox.list.contains(e.target) && !openListbox.button.contains(e.target)) closeListbox(false);
  }, true);
  addEventListener("resize", () => { if (menusStay) openLists().forEach(entry => placeListbox(entry)); else closeListbox(false); });
  addEventListener("scroll", (e) => { if (menusStay) { openLists().forEach(entry => { if (e.target !== entry.list) placeListbox(entry); }); return; } if (openListbox && !(e.target.nodeType === 1 && openListbox.list.contains(e.target))) closeListbox(false); }, { capture: true, passive: true });
  function setListboxOptions(box, options) {
    const list = box._mxList || box.querySelector(":scope > [role=listbox]");
    list.replaceChildren(...options.map((item) => {
      const o = doc.createElement("div");
      o.setAttribute("role", "option");
      o.setAttribute("data-value", String(item.value));
      if (item.disabled) o.setAttribute("aria-disabled", "true");
      if (item.lang) o.lang = item.lang;
      if (item.icon) { const i = icon(item.icon); i.setAttribute("aria-hidden", "true"); o.append(i); }
      const text = doc.createElement("span");
      text.className = "mx-listbox-text";
      const title = doc.createElement("bdi");
      title.textContent = item.label;
      text.append(title);
      if (item.sub) { const sub = doc.createElement("small"); sub.className = "mx-listbox-sub"; sub.textContent = item.sub; text.append(sub); }
      o.append(text);
      return o;
    }));
    if (box._mxList) { listboxOptions(box).forEach((o) => prepareOption(o, box)); syncListbox(box); }
  }
  function listbox(opts) {
    const o = opts || {};
    const box = doc.createElement("div");
    box.className = "mx-listbox" + (o.className ? " " + o.className : "");
    if (o.labelledBy) box.setAttribute("aria-labelledby", o.labelledBy);
    else if (o.label) box.setAttribute("aria-label", o.label);
    if (o.placeholder) box.setAttribute("data-placeholder", o.placeholder);
    box.setAttribute("data-value", o.value == null ? "" : String(o.value));
    const list = doc.createElement("div");
    list.setAttribute("role", "listbox");
    box.append(list);
    setListboxOptions(box, o.options || []);
    enhanceListbox(box);
    if (o.disabled) box.disabled = true;
    if (o.onChange) box.addEventListener("change", (e) => { if (e.target === box) o.onChange(e.detail.value, e); });
    return box;
  }

  // ------------------------------------------------------------- pagination
  function enhancePagination(el) {
    if (el._mxRender) return;
    let page = Number(el.getAttribute("data-page")) || 1;
    el._mxRender = () => {
      const pages = Math.max(1, Number(el.getAttribute("data-pages")) || 1);
      const num = new Intl.NumberFormat(locale);
      const set = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
      const list = [...set].sort((a, b) => a - b);
      let html = '<button type="button" data-go="' + (page - 1) + '" aria-label="' + t("previous") + '"' + (page <= 1 ? " disabled" : "") + '><icon name="chevron-left" class="mx-icon-flip"></icon></button>';
      list.forEach((n, i) => {
        if (i && n - list[i - 1] > 1) html += '<span class="mx-pagination-gap" aria-hidden="true">…</span>';
        html += '<button type="button" data-go="' + n + '" aria-label="' + t("page", { n: num.format(n) }) + '"' + (n === page ? ' aria-current="page"' : "") + ">" + num.format(n) + "</button>";
      });
      html += '<button type="button" data-go="' + (page + 1) + '" aria-label="' + t("next") + '"' + (page >= pages ? " disabled" : "") + '><icon name="chevron-right" class="mx-icon-flip"></icon></button>';
      el.innerHTML = html;
    };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-go]");
      if (!b || b.disabled) return;
      page = Number(b.getAttribute("data-go"));
      el.setAttribute("data-page", String(page));
      el._mxRender();
      const cur = el.querySelector("[aria-current]"); if (cur) cur.focus();
      el.dispatchEvent(new CustomEvent("mx-change", { bubbles: true, detail: { value: page } }));
    });
    el.setAttribute("role", el.getAttribute("role") || "navigation");
    el._mxRender();
  }

  // ------------------------------------------------------------- enhancement entry point
  function enhanceWithin(scope) {
    const all = (sel) => (scope.matches && scope.matches(sel) ? [scope] : []).concat([...scope.querySelectorAll(sel)]);
    all(".mx-tabs, .mx-segmented").forEach((bar) => {
      if (bar._mxBar) {
        if (bar.isConnected) resizeIO?.observe(bar);
        return;
      }
      bar._mxBar = true;
      if (!bar.querySelector(":scope > .mx-tabs-indicator")) { const ind = doc.createElement("span"); ind.className = "mx-tabs-indicator"; ind.setAttribute("aria-hidden", "true"); bar.prepend(ind); }
      if (bar.classList.contains("mx-tabs")) {
        bar.setAttribute("role", "tablist");
        syncTabPanels(bar.querySelectorAll("[role=tab]"));
      }
      // First placement is instant; later changes spring
      const ind = bar.querySelector(":scope > .mx-tabs-indicator");
      ind.style.transition = "none";
      placeIndicator(bar);
      requestAnimationFrame(() => { placeIndicator(bar); requestAnimationFrame(() => ind.style.removeProperty("transition")); });
      if (bar.isConnected) resizeIO?.observe(bar);
    });
    // Fixed sheets must live under <body>: a glass ancestor's backdrop-filter would become their containing block
    all(".mx-sheet, .mx-side-sheet").forEach((s) => { if (s.parentElement !== doc.body) doc.body.appendChild(s); });
    all(".mx-slider input[type=range]").forEach(paintSlider);
    all("[data-mx-count]").forEach(paintCount);
    all(".mx-rating").forEach(enhanceRating);
    all(".mx-calendar").forEach(enhanceCalendar);
    all(".mx-listbox").forEach(enhanceListbox);
    all(".mx-pagination[data-pages]").forEach(enhancePagination);
    all(".mx-sidebar").forEach(enhanceSidebar);
    all("[data-mx-sidebar-toggle]").forEach((b) => { const sb = doc.getElementById(b.getAttribute("data-mx-sidebar-toggle")); if (sb) syncSidebarTriggers(sb); });
    all(".mx-fab-menu > .mx-fab").forEach((b) => { if (!b.hasAttribute("aria-expanded")) b.setAttribute("aria-expanded", "false"); });
    all("[data-mx-menu]").forEach((b) => { b.setAttribute("aria-haspopup", "menu"); if (!b.hasAttribute("aria-expanded")) b.setAttribute("aria-expanded", "false"); });
    all(".mx-menu").forEach((m) => { m.setAttribute("role", "menu"); m.querySelectorAll(".mx-menu-item").forEach((i) => { if (!i.getAttribute("role")) i.setAttribute("role", "menuitem"); i.tabIndex = -1; }); });
  }

  // Toast with a Lucide icon: MunetiosExpressive.toast("Saved", { icon: "sparkles" })
  function toast(message, opts) {
    const o = Object.assign({}, opts);
    if (o.icon && !MATERIAL[o.icon]) o.icon = "lucide:" + o.icon;
    return window.MunetiosUI ? window.MunetiosUI.toast(message, o) : undefined;
  }

  function init() {
    if (doc.body) doc.body.classList.add("mx-root");
    setLocale(storedLocale() || navigator.language || "en-US", { persist: false });
    scan(doc.body);
    observer.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["name", "size", "label"] });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => doc.querySelectorAll(".mx-tabs, .mx-segmented").forEach(placeIndicator));
  }

  window.MunetiosExpressive = Object.freeze({
    version: "1.0.0",
    iconBase: ICON_BASE,
    icon,
    preloadIcons,
    renderIcons: scan,
    enhance: scan,
    translate,
    keepMenus() { keepMenus = true; scheduleMenus(); },
    t,
    get locale() { return locale; },
    locales: I18N ? I18N.locales.slice() : ["en-US"],
    localeName: (code) => (I18N && I18N.strings[code] ? I18N.strings[code]._name : code),
    setLocale,
    onLocale,
    openSheet,
    openSearchBar,
    toggleSidebar,
    closeSidebar: () => closeSidebarDrawer(false),
    addStrings,
    closeSearchBar: () => closeSearchBar(false),
    bindMenu,
    containsMenu: (scope, target) => [...panelMenus].some(entry => entry.boundary === scope && entry.menu.contains(target)),
    closeMenus: closeMenusOf,
    release(scope) {
      closeMenusOf(scope);
      if (openDrawer && (scope.contains(openDrawer.sb) || scope.contains(openDrawer.trigger))) closeSidebarDrawer(false);
      if (openSearch && scope.contains(openSearch.bar)) closeSearchBar(false);
      scope.querySelectorAll(".mx-tabs, .mx-segmented").forEach(bar => resizeIO?.unobserve(bar));
    },
    closeSheet,
    toast,
    selectTab,
    listbox,
    setListboxOptions,
    enhanceListbox,
    closeListbox: () => closeListbox(false),
  });

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
