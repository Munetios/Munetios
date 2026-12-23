(() => {
  "use strict";

  const ui = window.MunetiosExpressive;
  const topbar = document.querySelector(".svp-app > .mx-topbar-sticky");
  let menu, shortcuts;
  const api = "/api/supervidplayer";
  const state = window.SVPSettings;
  const safeLabels = { strict: "svpSafeStrict", moderate: "svpSafeModerate", off: "svpSafeOff" };
  const groups = {
    safeVideo: ["svpSafeVideo", "shield-check"],
    language: ["language", "languages"],
    country: ["svpCountry", "globe"],
  };
  const quickLinks = {
    watchLater: ["clock", "/supervidplayer/playlist?list=WL"],
    playlists: ["list-video", "/supervidplayer/playlists"],
    downloads: ["download", "/supervidplayer/downloads"],
    settings: ["settings", "/supervidplayer/settings"],
  };
  let countries;
  let detectedCountry;
  let last = state.get();

  document.addEventListener("svp-settings-change", () => {
    const current = state.get();
    const changed = last.safeVideo !== current.safeVideo || last.country !== current.country;
    last = current;
    if (changed) document.dispatchEvent(new Event("svp-preferences-change"));
  });

  window.SVPPreferences = {
    apply(params) {
      const preferences = state.get();
      params.set("safevideo", preferences.safeVideo);
      const country = preferences.country === "auto" ? detectedCountry : preferences.country;
      if (country) params.set("country", country);
    },
  };

  fetch(api + "/country")
    .then(async (response) => {
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data.countries)) countries = data.countries.filter((code) => /^[A-Z]{2}$/.test(code));
      if (!/^[A-Z]{2}$/.test(data.detectedCountry)) return;
      detectedCountry = data.detectedCountry;
      if (state.get().country === "auto") document.dispatchEvent(new Event("svp-preferences-change"));
    })
    .catch(() => {});

  function savePreference(name, value) {
    if (state.get()[name] !== value) {
      state.save({ [name]: value }).catch(() => ui.toast(ui.t("svpSavePreferenceFailed"), { type: "error" }));
    }
  }

  function renderItem(value, label, { key, selected, icon, tail, group } = {}) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "mx-menu-item";
    item.dataset.value = value;
    item.setAttribute("role", selected === undefined ? "menuitem" : "menuitemradio");
    if (selected !== undefined) item.setAttribute("aria-checked", String(selected));
    if (group) item.dataset.group = group;
    const caption = document.createElement("span");
    if (key) caption.dataset.mxI18n = key;
    else caption.textContent = label;
    if (icon) item.append(ui.icon(icon));
    item.append(caption);
    if (tail) item.append(ui.icon(tail));
    return item;
  }

  function regionOptions() {
    const names = new Intl.DisplayNames([ui.locale], { type: "region", fallback: "none" });
    if (!countries) {
      countries = Array.from({ length: 26 * 26 }, (_, index) =>
        String.fromCharCode(65 + Math.floor(index / 26), 65 + index % 26)
      ).filter((code) => !["EU", "EZ", "UN", "ZZ", "QO"].includes(code) && names.of(code));
    }
    return countries.map((code) => [code, names.of(code) || code])
      .sort((a, b) => a[1].localeCompare(b[1], ui.locale));
  }

  function renderMenu(page = "main", focusValue) {
    const preferences = state.get();
    menu.dataset.page = page;
    menu.dataset.mxI18nLabel = groups[page]?.[0] || "more";
    const items = [];
    if (!window.SVPRender) {
      items.push(renderItem("shortcuts", "", { key: "svpKeyboardShortcuts", icon: "keyboard" }));
    } else if (page === "main") {
      for (const [name, [key, icon]] of Object.entries(groups)) {
        const item = renderItem(name, "", { key, icon, tail: "chevron-down" });
        item.setAttribute("aria-haspopup", "menu");
        items.push(item);
      }
      items.push(renderItem("shortcuts", "", { key: "svpKeyboardShortcuts", icon: "keyboard" }));
      items.push(renderItem("history-choice", "", { key: "svpHistChoiceMenu", icon: "history" }));
      for (const [key, [icon]] of Object.entries(quickLinks)) {
        items.push(renderItem(key, "", { key, icon }));
      }
    } else {
      const back = renderItem("back", "", { key: "svpMenuBack", icon: "arrow-left" });
      back.querySelector("icon").classList.add("mx-icon-flip");
      items.push(back);
      if (page === "safeVideo") {
        for (const [value, key] of Object.entries(safeLabels)) {
          items.push(renderItem(value, "", { key, group: page, selected: value === preferences.safeVideo }));
        }
      } else if (page === "language") {
        for (const code of ui.locales) {
          items.push(renderItem(code, ui.localeName(code), { group: page, selected: code === ui.locale }));
        }
      } else {
        items.push(renderItem("auto", "", { key: "svpCountryAuto", group: page, selected: preferences.country === "auto" }));
        for (const [code, name] of regionOptions()) {
          items.push(renderItem(code, name, { group: page, selected: code === preferences.country }));
        }
      }
    }
    menu.replaceChildren(...items);
    ui.translate(menu);
    menu.scrollTop = 0;
    if (!menu.hidden) {
      const current = items.find((item) => item.dataset.value === focusValue || item.getAttribute("aria-checked") === "true");
      (current || items[0]).focus();
    }
  }

  function createMenuWrapper() {
    const wrapper = menu.cloneNode(true);
    wrapper.dataset.svpChromeWrapper = 'more';
    
    const handle = callback => event => {
      const original = menu; 
      menu = wrapper;
      try { callback(event);  }
      finally { menu = original;  }
    };
    wrapper.addEventListener('mx-select', handle(selectMenuItem));
    wrapper.addEventListener('keydown', handle(onMenuKey));
    return wrapper;
  }
  topbar.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-mx-menu=svpMoreMenu]");
    if (!trigger || !menu) return;
    ui.bindMenu(trigger, menu, { portal: true, multiple: true, boundary: topbar, createMenu: createMenuWrapper });
    if (menu.hidden) renderMenu();
  });
  function openShortcuts() {
    if (!shortcuts) return;
    ui.translate(shortcuts);
    window.MunetiosUI.openModal(shortcuts);
  }
  function selectMenuItem(event) {
    const { item, value } = event.detail;
    const page = menu.dataset.page;
    if (value === "back" || (page === "main" && Object.hasOwn(groups, value))) {
      event.preventDefault();
      if (value === "back") renderMenu("main", page);
      else renderMenu(value);
    } else if (value === "shortcuts") {
      queueMicrotask(openShortcuts);
    } else if (page === "main" && value === "history-choice") {
      queueMicrotask(() => void window.SVPOverlays.openHistoryChoice());
    } else if (page === "main" && Object.hasOwn(quickLinks, value)) {
      const [, href] = quickLinks[value];
      if (window.SVPShell) window.SVPShell.navigate(href);
      else location.assign(href);
    } else if (item.dataset.group === "language") {
      window.SVPEntry.setLanguage(value);
    } else if (item.dataset.group) {
      savePreference(item.dataset.group, value);
    }
  }
  function onMenuKey(event) {
    const rtl = document.documentElement.dir === "rtl";
    const page = menu.dataset.page;
    const focusedGroup = event.target.dataset.value;
    if (page === "main" && event.key === (rtl ? "ArrowLeft" : "ArrowRight") && Object.hasOwn(groups, focusedGroup)) {
      event.preventDefault();
      renderMenu(focusedGroup);
    } else if (page !== "main" && event.key === (rtl ? "ArrowRight" : "ArrowLeft")) {
      event.preventDefault();
      renderMenu("main", page);
    }
  }
  window.SVPOverlays.ready.then(() => {
    menu = document.getElementById("svpMoreMenu");
    shortcuts = document.getElementById("svpKeyboardShortcuts");
    menu.addEventListener("mx-select", selectMenuItem);
    menu.addEventListener("keydown", onMenuKey);
  });

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.closest?.("input, textarea, select, [contenteditable]") ||
        document.querySelector(".mu-modal:not([hidden]), .mx-menu:not([hidden]), #svpVoiceSearch:not([hidden])")) return;
    if (event.key === "/") {
      const mobile = topbar.querySelector('[data-mx-search-open="svpSearchBar"]');
      if (mobile?.getClientRects().length) ui.openSearchBar("svpSearchBar", mobile);
      else topbar.querySelector(".svp-search input")?.focus();
      event.preventDefault();
    } else if (event.key === "?" && shortcuts) {
      openShortcuts();
      event.preventDefault();
    }
  });
})();
