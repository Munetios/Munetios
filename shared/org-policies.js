/*!
 * Munetios organization policies in the browser.
 *
 * Loads the app policies that apply to the signed-in account (GET /api/admin/v1/me/policies: organization → units →
 * groups → the person) and lets each app apply the settings that only the app can apply, such as offline copies or
 * AI help. Settings the server can check are also checked there; this file never loosens a server rule.
 *
 *   MunetiosOrgPolicies.ready            Promise, resolves once the policies are known (never rejects)
 *   MunetiosOrgPolicies.allowed(app, f)  false only when the organization turned the setting off
 *   MunetiosOrgPolicies.value(app, f, d) the setting's value, or d when there isn't one
 *   MunetiosOrgPolicies.onChange(fn)     called when the policies load or change
 *   MunetiosOrgPolicies.blocked(app, f)  shows "Your organization turned this off." and returns true when off
 *   MunetiosOrgPolicies.message(kind)    "off", "tooLarge", "tooMany", or "timeLimit", in the page's language
 *   MunetiosOrgPolicies.errorMessage(c)  the message for a server error code a policy caused, or null
 *   MunetiosOrgPolicies.report(code)     shows that message (apps call it where server errors arrive)
 *
 * Personal accounts, signed-out pages, and hosts without the Admin API get no organization policies, so everything
 * stays allowed. The <html> element lists the settings that are off in data-org-off ("mail.aiAssist drive.offlineFiles"),
 * so styles can hide controls before scripts run.
 */
(() => {
  "use strict";
  if (window.MunetiosOrgPolicies) return;
  const KEY = "munetiosOrgPolicies";
  const MESSAGES = {
    "en-US": ["Your organization turned this off.", "This is larger than your organization allows.", "This has more recipients than your organization allows.", "Your organization's time limit for meetings was reached."],
    "en-GB": ["Your organisation turned this off.", "This is larger than your organisation allows.", "This has more recipients than your organisation allows.", "Your organisation's time limit for meetings was reached."],
    "es-419": ["Tu organización desactivó esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se alcanzó el límite de tiempo de reuniones de tu organización."],
    "es-US": ["Tu organización desactivó esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se alcanzó el límite de tiempo de reuniones de tu organización."],
    "es-ES": ["Tu organización ha desactivado esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se ha alcanzado el límite de tiempo de reuniones de tu organización."],
    "fr-FR": ["Votre organisation a désactivé cette fonction.", "Cet élément dépasse la taille autorisée par votre organisation.", "Ce message a plus de destinataires que votre organisation n'en autorise.", "La durée maximale des réunions fixée par votre organisation est atteinte."],
    "fr-CA": ["Votre organisation a désactivé cette fonction.", "Cet élément dépasse la taille autorisée par votre organisation.", "Ce message a plus de destinataires que votre organisation n'en autorise.", "La durée maximale des réunions fixée par votre organisation est atteinte."],
    "de": ["Ihre Organisation hat diese Funktion deaktiviert.", "Das ist größer, als Ihre Organisation erlaubt.", "Das hat mehr Empfänger, als Ihre Organisation erlaubt.", "Das Zeitlimit Ihrer Organisation für Meetings ist erreicht."],
    "it": ["La tua organizzazione ha disattivato questa funzione.", "Supera la dimensione consentita dalla tua organizzazione.", "Ha più destinatari di quanti ne consenta la tua organizzazione.", "È stato raggiunto il limite di tempo delle riunioni della tua organizzazione."],
    "pt-BR": ["Sua organização desativou este recurso.", "Isso é maior do que sua organização permite.", "Isso tem mais destinatários do que sua organização permite.", "O limite de tempo de reuniões da sua organização foi atingido."],
    "pt-PT": ["A sua organização desativou esta funcionalidade.", "Isto é maior do que a sua organização permite.", "Isto tem mais destinatários do que a sua organização permite.", "Foi atingido o limite de tempo de reuniões da sua organização."],
    "zh-CN": ["你的组织已关闭此功能。", "超出了你的组织允许的大小。", "收件人数量超出了你的组织允许的范围。", "已达到你的组织设定的会议时长上限。"],
    "zh-TW": ["你的機構已關閉此功能。", "超出了你的機構允許的大小。", "收件者人數超出了你的機構允許的範圍。", "已達到你的機構設定的會議時間上限。"],
    "ko": ["조직에서 이 기능을 사용 중지했습니다.", "조직에서 허용하는 크기보다 큽니다.", "조직에서 허용하는 것보다 수신자가 많습니다.", "조직에서 정한 회의 시간 제한에 도달했습니다."],
    "ar": ["أوقفت مؤسستك هذه الميزة.", "هذا أكبر مما تسمح به مؤسستك.", "يحتوي هذا على مستلمين أكثر مما تسمح به مؤسستك.", "تم بلوغ الحد الزمني للاجتماعات الذي حددته مؤسستك."],
    "hi": ["आपके संगठन ने इसे बंद कर दिया है।", "यह आपके संगठन की अनुमति से बड़ा है।", "इसमें आपके संगठन की अनुमति से ज़्यादा प्राप्तकर्ता हैं।", "आपके संगठन की मीटिंग समय सीमा पूरी हो गई।"],
    "co": ["A vostra urganizazione hà disattivatu sta funzione.", "Hè più grande chè ciò chì a vostra urganizazione permette.", "Ci hè più destinatarii chè ciò chì a vostra urganizazione permette.", "U limitu di tempu di e riunioni di a vostra urganizazione hè statu righjuntu."],
  };
  const ALIASES = { en: "en-US", es: "es-419", "es-MX": "es-419", fr: "fr-FR", pt: "pt-BR", zh: "zh-CN", "zh-HK": "zh-TW", "zh-Hant": "zh-TW", "en-AU": "en-GB", "en-NZ": "en-GB", "en-IE": "en-GB" };
  function locale() {
    const tag = document.documentElement.lang || navigator.language || "en-US";
    if (MESSAGES[tag]) return tag;
    if (ALIASES[tag]) return ALIASES[tag];
    const base = tag.split("-")[0];
    return MESSAGES[base] ? base : ALIASES[base] || "en-US";
  }

  let data = null;
  try { data = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch { data = null; }
  const listeners = new Set();
  function apply() {
    const off = [];
    for (const [app, fields] of Object.entries(data?.policies || {})) {
      for (const [field, value] of Object.entries(fields || {})) if (value === false) off.push(app + "." + field);
    }
    if (off.length) document.documentElement.dataset.orgOff = off.join(" ");
    else delete document.documentElement.dataset.orgOff;
    for (const listener of listeners) { try { listener(api); } catch { /* one app's listener never stops another */ } }
  }
  async function load() {
    let next = null;
    try {
      const response = await fetch("/api/admin/v1/me/policies", { credentials: "same-origin", headers: { Accept: "application/json" }, cache: "no-store" });
      if (response.ok) next = await response.json();
      // Signed out, or a personal account: no organization policies.
      else if (response.status === 401 || response.status === 404) next = { managed: false, policies: {} };
    } catch { next = null; }
    if (next && typeof next === "object") {
      data = { managed: Boolean(next.managed), policies: next.policies && typeof next.policies === "object" ? next.policies : {} };
      try { sessionStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage blocked */ }
    } else if (!data) data = { managed: false, policies: {} };
    apply();
    return api;
  }

  const api = {
    get managed() { return Boolean(data?.managed); },
    value(app, field, fallback) {
      const value = data?.policies?.[app]?.[field];
      return value === undefined || value === null ? fallback : value;
    },
    allowed(app, field) { return api.value(app, field, true) !== false; },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    message(kind = "off") {
      const list = MESSAGES[locale()] || MESSAGES["en-US"];
      return list[{ off: 0, tooLarge: 1, tooMany: 2, timeLimit: 3 }[kind] ?? 0];
    },
    notify(kind = "off") {
      const text = api.message(kind);
      if (window.MunetiosUI?.toast) window.MunetiosUI.toast(text, { type: "error" });
      else console.warn(text);
    },
    blocked(app, field) {
      if (api.allowed(app, field)) return false;
      api.notify("off");
      return true;
    },
    refresh: load,
  };

  /* ---------------------------------------------------------------- app guards
   * A page names its apps on the script tag: <script src="/shared/org-policies.js" data-apps="omniwrite sheets">.
   * For each setting that's off, its controls are hidden, and activating one anyway (a shortcut, a stale menu) is
   * refused with the organization message. Settings the server enforces aren't listed here: the server refuses them. */
  const GUARDS = {
    omniwrite: {
      aiAssist: "#omniAiBtn, #omniAiPanel, #aiSettingsCard, #smartSuggestionBubble, #smartSuggestionsToggle",
      versionHistory: "#versionHistoryBtn, #versionHistoryMoreOptionsBtn",
      downloadsCopiesPrints: "#downloadDocumentBtn, #downloadMoreOptionsBtn, #printMoreOptionsBtn, #downloadPdfBtn, #shareCopyLink, #shareCopyText, #shareCopyMarkdown, #exportBackupBtn",
      templates: "[data-nav=\"templates\"], #dashboardTemplatesBtn, #templatesApp",
    },
    sheets: {
      versionHistory: "#shVersionHistoryBtn",
      downloadsCopiesPrints: "#shDownloadDocumentBtn",
    },
    supanotes: {
      externalSharing: "#npreviewShareBtn",
      downloadsCopiesPrints: "#npreviewPrintBtn, #exportAllNotesBtn",
      importData: "#importNotesBtn, #importNotesFileInput",
      drawings: "#insertPaintBtn, #paintModal",
      links: "#insertLinkBtn, #linkModal",
    },
    tasks: {
      externalSharing: ".share-btn, #shareModal",
      dueDates: "#setDueDateBtn, #setDueTimeBtn, #editTaskTimeBtn",
      subtasks: "#subtaskModal",
      downloadsCopiesPrints: "#printAllTasksBtn, #exportTasksBtn, #shareCopyBtn, #sharePrintBtn",
      importData: "#importTasksBtn",
      categories: "#editCategoryBtn, #editCategoryDropdown, #editCategoriesListDropdown",
    },
    photos: {
      uploads: "#uploadBtn",
      albums: "#newAlbumBtn",
      editing: "[data-v=\"edit\"]",
      downloads: "[data-v=\"download\"]",
      importArchives: "#zipInput",
    },
    search: {
      suggestions: "#searchSuggestions",
      imageSearch: "#imagesMoreBtn, #imageSearchWrapper, #imageOptionButton",
      newsSearch: "#newsMoreBtn, #newsPage",
      history: "#searchHistoryPersonalizationSetting",
      voiceSearch: "#voiceModeBtn, #voiceModeWrapper, #voiceMicBtn",
      customBackgrounds: "#bgImageUploadBtn, #bgImageFileInput, #bgImageClearBtn",
    },
  };
  GUARDS.calendar = { reminders: "#backgroundReminders" };
  // Settings with a value (not on/off): when the organization sets one, the person's own control is hidden.
  const LOCKED = {
    search: { safeSearch: "#safeSearchSetting" },
    calendar: { defaultEventMinutes: "[name=\"defaultDuration\"]" },
  };
  // Offline copies: when off, the app's service worker and its caches are removed, and no new one is registered.
  const OFFLINE = { omniwrite: "offlineEditing", sheets: "offlineEditing", supanotes: "offlineNotes", tasks: "offlineTasks" };
  // Where copying and printing are refused when downloadsCopiesPrints is off.
  const COPY_AREAS = { omniwrite: "#editorArea, .editor-surface", sheets: "#sheetEditorApp", supanotes: "#notesList, #notePreviewModal", tasks: "#tasksListContainer" };

  const script = document.currentScript;
  const pageApps = String(script?.dataset?.apps || "").split(/\s+/).filter(Boolean);
  const sel = (app, field) => GUARDS[app]?.[field] || "";
  function css() {
    const rules = [];
    for (const app of pageApps) {
      for (const [field, selector] of Object.entries(GUARDS[app] || {})) rules.push(`html[data-org-off~="${app}.${field}"] :is(${selector}) { display: none !important; }`);
      for (const [field, selector] of Object.entries(LOCKED[app] || {})) rules.push(`html[data-org-locked~="${app}.${field}"] :is(${selector}) { display: none !important; }`);
    }
    if (!rules.length) return;
    const style = document.createElement("style");
    style.dataset.orgPolicies = "";
    style.textContent = rules.join("\n");
    (document.head || document.documentElement).appendChild(style);
  }
  function offFor(target) {
    if (!(target instanceof Element)) return null;
    for (const app of pageApps) {
      for (const field of Object.keys(GUARDS[app] || {})) {
        if (!api.allowed(app, field)) { const selector = sel(app, field); if (selector && target.closest(selector)) return [app, field]; }
      }
    }
    return null;
  }
  function refuse(event) {
    if (!offFor(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    api.notify("off");
  }
  // Copying and printing (downloadsCopiesPrints) inside the app's own content.
  function copyBlockedAt(target) {
    for (const app of pageApps) {
      const area = COPY_AREAS[app];
      if (area && !api.allowed(app, "downloadsCopiesPrints") && target instanceof Element && target.closest(area)) return true;
    }
    return false;
  }
  const printBlocked = () => pageApps.some(app => COPY_AREAS[app] && !api.allowed(app, "downloadsCopiesPrints")
    && (pageApps.length === 1 || document.querySelector(COPY_AREAS[app])?.offsetParent));
  function offline() {
    for (const app of pageApps) {
      const field = OFFLINE[app];
      if (!field || api.allowed(app, field) || !("serviceWorker" in navigator)) continue;
      const base = new URL(".", location.href).pathname;
      navigator.serviceWorker.getRegistrations().then(list => list.forEach(reg => { if (new URL(reg.scope).pathname.startsWith(base)) reg.unregister(); })).catch(() => {});
      if (window.caches) caches.keys().then(keys => keys.filter(key => key.toLowerCase().includes(app)).forEach(key => caches.delete(key))).catch(() => {});
    }
  }
  function locked() {
    const list = [];
    if (data?.managed) for (const app of pageApps) for (const field of Object.keys(LOCKED[app] || {})) if (api.value(app, field, null) !== null) list.push(app + "." + field);
    if (list.length) document.documentElement.dataset.orgLocked = list.join(" ");
    else delete document.documentElement.dataset.orgLocked;
    // Search keeps these in local storage: the organization's value wins.
    if (pageApps.includes("search") && data?.managed) {
      try {
        const level = api.value("search", "safeSearch", null);
        if (level) localStorage.setItem("safeSearchLevel", level);
        if (!api.allowed("search", "history")) localStorage.setItem("munetiosSearchHistoryPersonalization", "false");
      } catch { /* storage blocked */ }
    }
  }
  if (pageApps.length) {
    css();
    for (const type of ["click", "pointerdown", "change", "submit", "dragstart"]) document.addEventListener(type, refuse, true);
    document.addEventListener("keydown", event => {
      if ((event.key === "Enter" || event.key === " ") && offFor(event.target)) refuse(event);
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "p" && printBlocked()) { event.preventDefault(); event.stopImmediatePropagation(); api.notify("off"); }
    }, true);
    for (const type of ["copy", "cut"]) document.addEventListener(type, event => {
      if (!copyBlockedAt(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      api.notify("off");
    }, true);
    const print = window.print?.bind(window);
    if (print && pageApps.some(app => COPY_AREAS[app])) window.print = () => (printBlocked() ? api.notify("off") : print());
    if ("serviceWorker" in navigator && pageApps.some(app => OFFLINE[app])) {
      const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
      navigator.serviceWorker.register = (...args) => (pageApps.some(app => OFFLINE[app] && !api.allowed(app, OFFLINE[app]))
        ? Promise.reject(new DOMException(api.message("off"), "SecurityError")) : register(...args));
    }
    listeners.add(() => { offline(); locked(); });
  }

  // Server error codes a policy causes, for apps that show the server's error.
  const TOO_LARGE = new Set(["uploadTooLarge", "attachmentTooLarge"]);
  api.errorMessage = code => {
    if (!code) return null;
    if (TOO_LARGE.has(code)) return api.message("tooLarge");
    if (code === "tooManyRecipients" && api.managed) return api.message("tooMany");
    if (/Blocked$/.test(code) || code === "appDisabledByOrganization") return api.message("off");
    return null;
  };
  // Shows the organization message for a server error code a policy caused. Returns whether it did.
  api.report = code => {
    const text = api.errorMessage(code);
    if (!text) return false;
    if (window.MunetiosUI?.toast) window.MunetiosUI.toast(text, { type: "error" });
    return true;
  };

  api.ready = load();
  if (data) apply();
  window.MunetiosOrgPolicies = api;
})();
