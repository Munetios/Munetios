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
 *   MunetiosOrgPolicies.message(kind)    "off", "tooLarge", "tooMany", "timeLimit", or "video", in the page's language
 *   MunetiosOrgPolicies.off("app.field")  true when this setting is off for this person (also "meet.createMeetings" and
 *                                        "classroom.createClasses", worked out from who may create, and student-only rules)
 *   MunetiosOrgPolicies.menu(items)      a menu's items without the ones whose org: "app.field" is off
 *   MunetiosOrgPolicies.errorMessage(c)  the message for a server error code a policy caused, or null
 *   MunetiosOrgPolicies.report(code)     shows that message (apps call it where server errors arrive)
 *
 * Personal accounts, signed-out pages, and hosts without the Admin API get no organization policies, so everything
 * stays allowed. The <html> element lists the settings that are off in data-org-off ("mail.aiAssist drive.offlineFiles"),
 * so styles can hide controls before scripts run. Any element with data-org-policy="app.field" is hidden while that
 * setting is off, including elements added later ("apps.photos" for a link to an app that's turned off).
 */
(() => {
  "use strict";
  if (window.MunetiosOrgPolicies) return;
  const KEY = "munetiosOrgPolicies";
  const MESSAGES = {
    "en-US": ["Your organization turned this off.", "This is larger than your organization allows.", "This has more recipients than your organization allows.", "Your organization's time limit for meetings was reached.", "Your organization doesn't allow this video or channel."],
    "en-GB": ["Your organisation turned this off.", "This is larger than your organisation allows.", "This has more recipients than your organisation allows.", "Your organisation's time limit for meetings was reached.", "Your organisation doesn't allow this video or channel."],
    "es-419": ["Tu organización desactivó esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se alcanzó el límite de tiempo de reuniones de tu organización.", "Tu organización no permite este video o canal."],
    "es-US": ["Tu organización desactivó esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se alcanzó el límite de tiempo de reuniones de tu organización.", "Tu organización no permite este video o canal."],
    "es-ES": ["Tu organización ha desactivado esta opción.", "Esto supera el tamaño que permite tu organización.", "Esto tiene más destinatarios de los que permite tu organización.", "Se ha alcanzado el límite de tiempo de reuniones de tu organización.", "Tu organización no permite este vídeo o canal."],
    "fr-FR": ["Votre organisation a désactivé cette fonction.", "Cet élément dépasse la taille autorisée par votre organisation.", "Ce message a plus de destinataires que votre organisation n'en autorise.", "La durée maximale des réunions fixée par votre organisation est atteinte.", "Votre organisation n'autorise pas cette vidéo ou cette chaîne."],
    "fr-CA": ["Votre organisation a désactivé cette fonction.", "Cet élément dépasse la taille autorisée par votre organisation.", "Ce message a plus de destinataires que votre organisation n'en autorise.", "La durée maximale des réunions fixée par votre organisation est atteinte.", "Votre organisation n'autorise pas cette vidéo ou cette chaîne."],
    "de": ["Ihre Organisation hat diese Funktion deaktiviert.", "Das ist größer, als Ihre Organisation erlaubt.", "Das hat mehr Empfänger, als Ihre Organisation erlaubt.", "Das Zeitlimit Ihrer Organisation für Meetings ist erreicht.", "Ihre Organisation erlaubt dieses Video oder diesen Kanal nicht."],
    "it": ["La tua organizzazione ha disattivato questa funzione.", "Supera la dimensione consentita dalla tua organizzazione.", "Ha più destinatari di quanti ne consenta la tua organizzazione.", "È stato raggiunto il limite di tempo delle riunioni della tua organizzazione.", "La tua organizzazione non consente questo video o canale."],
    "pt-BR": ["Sua organização desativou este recurso.", "Isso é maior do que sua organização permite.", "Isso tem mais destinatários do que sua organização permite.", "O limite de tempo de reuniões da sua organização foi atingido.", "Sua organização não permite este vídeo ou canal."],
    "pt-PT": ["A sua organização desativou esta funcionalidade.", "Isto é maior do que a sua organização permite.", "Isto tem mais destinatários do que a sua organização permite.", "Foi atingido o limite de tempo de reuniões da sua organização.", "A sua organização não permite este vídeo ou canal."],
    "zh-CN": ["你的组织已关闭此功能。", "超出了你的组织允许的大小。", "收件人数量超出了你的组织允许的范围。", "已达到你的组织设定的会议时长上限。", "你的组织不允许观看此视频或频道。"],
    "zh-TW": ["你的機構已關閉此功能。", "超出了你的機構允許的大小。", "收件者人數超出了你的機構允許的範圍。", "已達到你的機構設定的會議時間上限。", "你的機構不允許觀看此影片或頻道。"],
    "ko": ["조직에서 이 기능을 사용 중지했습니다.", "조직에서 허용하는 크기보다 큽니다.", "조직에서 허용하는 것보다 수신자가 많습니다.", "조직에서 정한 회의 시간 제한에 도달했습니다.", "조직에서 이 동영상 또는 채널을 허용하지 않습니다."],
    "ar": ["أوقفت مؤسستك هذه الميزة.", "هذا أكبر مما تسمح به مؤسستك.", "يحتوي هذا على مستلمين أكثر مما تسمح به مؤسستك.", "تم بلوغ الحد الزمني للاجتماعات الذي حددته مؤسستك.", "لا تسمح مؤسستك بهذا الفيديو أو هذه القناة."],
    "hi": ["आपके संगठन ने इसे बंद कर दिया है।", "यह आपके संगठन की अनुमति से बड़ा है।", "इसमें आपके संगठन की अनुमति से ज़्यादा प्राप्तकर्ता हैं।", "आपके संगठन की मीटिंग समय सीमा पूरी हो गई।", "आपका संगठन इस वीडियो या चैनल की अनुमति नहीं देता।"],
    "co": ["A vostra urganizazione hà disattivatu sta funzione.", "Hè più grande chè ciò chì a vostra urganizazione permette.", "Ci hè più destinatarii chè ciò chì a vostra urganizazione permette.", "U limitu di tempu di e riunioni di a vostra urganizazione hè statu righjuntu.", "A vostra urganizazione ùn permette micca stu video o stu canale."],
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
  const offNames = new Set();
  // What's off for this person: settings turned off, plus rules that depend on who the person is.
  function work() {
    offNames.clear();
    for (const [app, fields] of Object.entries(data?.policies || {})) {
      for (const [field, value] of Object.entries(fields || {})) {
        if (value === false && !(app === "classroom" && field.startsWith("student") && !data.student)) offNames.add(app + "." + field);
      }
    }
    if (!data?.managed) return;
    for (const [app, on] of Object.entries(data.apps || {})) if (on === false) offNames.add("apps." + app);
    const { meet = {}, classroom = {} } = data.policies, sharing = data.sharing || {};
    if (sharing.studentRestricted) { offNames.add("drive.publicLinks"); offNames.add("meet.guestAccess"); }
    if (data.student && (meet.whoCanCreate === "staff" || sharing.studentRestricted || sharing.studentMeetCreation === false)) offNames.add("meet.createMeetings");
    // Studio's Create menu has nothing left in it
    if (["uploads", "liveStreaming", "posts", "createChannels"].every(field => offNames.has("supervidplayer." + field))) offNames.add("supervidplayer.create");
    if (offNames.has("meet.reactions") && offNames.has("meet.raiseHand")) offNames.add("meet.reactionsAndHand");
    const creators = { teachers: ["teacher"], staff: ["teacher", "staff"] }[classroom.whoCanCreate];
    if (creators && data.userType && !creators.includes(data.userType)) offNames.add("classroom.createClasses");
  }
  let offStyle = null;
  function apply() {
    work();
    const off = [...offNames];
    if (off.length || offStyle) {
      offStyle ||= (document.head || document.documentElement).appendChild(document.createElement("style"));
      offStyle.textContent = off.map(name => `[data-org-policy="${name}"] { display: none !important; }`).join("\n");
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
      data = { managed: Boolean(next.managed), policies: next.policies && typeof next.policies === "object" ? next.policies : {},
        userType: next.userType || null, student: next.student === true, apps: next.apps || {}, sharing: next.sharing || {} };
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
    off(name) { return offNames.has(name); },
    // Separators that would end up doubled, first, or last go too. isSep: how the app marks one.
    menu(items, isSep = item => item === "sep" || item === "-" || item?.sep === true) {
      if (!offNames.size) return items;
      const kept = [];
      for (const item of items) {
        if (isSep(item)) { if (kept.length && !isSep(kept[kept.length - 1])) kept.push(item); continue; }
        if (!item) continue;
        if (item.org && offNames.has(item.org)) continue;
        if (!item.children) { kept.push(item); continue; }
        const children = api.menu(item.children, isSep);
        if (children.length) kept.push({ ...item, children });
      }
      while (kept.length && isSep(kept[kept.length - 1])) kept.pop();
      return kept;
    },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    message(kind = "off") {
      const list = MESSAGES[locale()] || MESSAGES["en-US"];
      return list[{ off: 0, tooLarge: 1, tooMany: 2, timeLimit: 3, video: 4 }[kind] ?? 0];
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
   * refused with the organization message. The server also refuses the settings it enforces; hiding their controls here
   * keeps people from finding out by an error. Controls an app builds itself use data-org-policy instead. */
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
      uploads: "#uploadBtn, [data-action=\"upload\"]",
      sharing: "[data-action=\"album-share\"], [data-action=\"remote-share\"]",
      albums: "#newAlbumBtn, [data-action=\"new-album\"]",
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
  GUARDS.classroom = {
    studentPosts: "[data-compose]",
    studentComments: ".cr-comment-form",
    studentUnenroll: "[data-leave]",
    classCodes: "[data-code], [data-join], [data-copy-code], [data-reset-code], .cr-invite-link",
    classEvents: "[data-new-event]",
    inviteByEmail: "[data-invite]",
    gradeExport: "[data-export]",
    createClasses: "[data-create]",
  };
  // SuperVidPlayer and Studio: links, menu items, and buttons, which carry their label's translation key.
  const labeled = (...keys) => keys.map(key => `:is(a, button):has(> [data-mx-i18n="${key}"])`).join(", ");
  GUARDS.supervidplayer = {
    createChannels: "[data-svp-create-channel], #studioCreateMenu [data-value=\"channel\"], a[href*=\"/studio/create-channel\"], " + labeled("svpChCreate", "svpCreateChannel", "stCreateChannel"),
    uploads: "[data-svp-upload-open], #studioCreateMenu [data-value=\"upload\"], " + labeled("stUploadVideo"),
    create: "[data-mx-menu=\"studioCreateMenu\"]",
    liveStreaming: "a[href=\"/supervidplayer/studio/live\"], #studioCreateMenu [data-value=\"live\"]",
    posts: "a[href*=\"/channel?compose=1\"], #studioCreateMenu [data-value=\"post\"], [data-ch-composer], [data-ch-composer-slot], " + labeled("stCreatePost"),
    clips: "[data-svp-clips-link], a[href^=\"/supervidplayer/clips\"], .svp-short-action-wrap:has([data-mx-i18n-label=\"svpPxRemix\"]), [data-shorts=\"remix\"], " + labeled("svpClipsNew"),
    comments: "[data-watch-tab=\"comments\"], [data-watch-comments], [data-watch-comment-preview], [data-comments-composer], .svp-post-comments, .svp-short-action-wrap:has([data-mx-i18n-label=\"watchComments\"])",
    liveChat: "[data-watch-tab=\"chat\"], [data-watch-chat], [data-watch-chat-panel]",
    watchParties: "[data-watch-tab=\"party\"], #svpWatchPanelParty, .mx-menu-item[data-value=\"watch-party\"]",
    downloads: "[data-watch-download-anchor], [data-svp-downloads-link], a[href^=\"/supervidplayer/downloads\"], .mx-menu-item[data-value=\"offline\"], .mx-menu-item[data-value=\"mp4\"], " + labeled("playlistDownload"),
    shorts: "[data-svp-shorts-link], #svpChShortsTab, a[href^=\"/supervidplayer/shorts\"]",
    games: "a[href^=\"/supervidplayer/games\"], a[href^=\"/supervidplayer/game/\"]",
  };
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
    const marked = target.closest("[data-org-policy]")?.dataset.orgPolicy;
    if (marked && offNames.has(marked)) return marked.split(".");
    for (const app of pageApps) {
      for (const field of Object.keys(GUARDS[app] || {})) {
        if (offNames.has(app + "." + field)) { const selector = sel(app, field); if (selector && target.closest(selector)) return [app, field]; }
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
    if (code === "organization_video_blocked") return api.message("video");
    if (/Blocked$/.test(code) || code === "organization_blocked" || code === "appDisabledByOrganization") return api.message("off");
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
