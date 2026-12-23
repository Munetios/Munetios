/*!
 * SuperVidPlayer download settings (svp-download-settings.js): a Liquid Glass modal, loaded on every page.
 *   window.SVPDownloadSettings.open()   opens it (Downloads page header, Settings page "Downloads" button)
 *   window.SVPDownloadSettings.close()  closes it
 * Every setting is stored per account profile by SVPOffline.setPreferences() and applied right away.
 */
(() => {
  "use strict";
  if (window.SVPDownloadSettings) return;
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const ID = "svpDlSettingsDialog";
  const GB = 1024 ** 3;
  const offline = () => window.SVPOffline;
  const h = (...args) => window.SVPPosts.h(...args);
  const number = value => new Intl.NumberFormat(ui.locale).format(value);
  const bytes = value => window.SVPVideos?.formatBytes?.(value) || number(value);

  function ensureStyles() {
    if (document.querySelector('link[href="/supervidplayer/svp-downloads.css"]')) return;
    document.head.append(h("link", { rel: "stylesheet", href: "/supervidplayer/svp-downloads.css" }));
  }

  function select(key, value, options, onChange, note = null) {
    const id = "svpDlSet-" + key;
    const node = h("select", { class: "mu-select", id, "aria-describedby": note ? id + "-note" : null }, options.map(([v, label]) => h("option", { value: v, text: label })));
    node.value = String(value);
    if (node.value !== String(value) && options.length) node.value = options[0][0];
    node.addEventListener("change", () => onChange(node.value));
    return h("div", { class: "mx-select-field svp-dl-set-field" }, [
      h("label", { class: "mu-field-label", for: id, i18n: key }),
      node,
      note ? h("p", { class: "svp-dialog-note", id: id + "-note", i18n: note }) : null,
    ]);
  }

  function toggle(key, value, onChange, { disabled = false, note = null } = {}) {
    const input = h("input", { type: "checkbox", role: "switch", checked: value, disabled });
    input.addEventListener("change", () => onChange(input.checked));
    return h("li", {}, [h("label", { class: "mx-list-item" + (disabled ? " is-disabled" : "") }, [
      h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: key }), note ? h("span", { class: "mx-list-sub", i18n: note }) : null]),
      h("span", { class: "mx-switch" }, [input, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [ui.icon("check")])])]),
    ])]);
  }

  const group = (icon, key, children) => h("section", { class: "svp-dl-set-group", "aria-labelledby": "svpDlSetGroup-" + key }, [
    h("h3", { class: "svp-dl-set-heading", id: "svpDlSetGroup-" + key }, [ui.icon(icon), h("span", { i18n: key })]),
    ...children,
  ]);

  async function body() {
    const engine = offline();
    const prefs = engine.preferences();
    const set = change => engine.setPreferences(change);
    const qualities = ["2160", "1440", "1080", "720", "480", "360", "240", "144", "original"].map(value => [value, value === "original" ? ui.t("downloadOriginal") : value + "p"]);
    const warnings = [0, 1, 2, 5, 10, 25, 50, 100, 250].map(size => [String(size * GB), size ? bytes(size * GB) : ui.t("svpDlStorageWarnOff")]);
    if (prefs.storageWarning && !warnings.some(([v]) => Number(v) === Number(prefs.storageWarning))) warnings.push([String(prefs.storageWarning), bytes(prefs.storageWarning)]);
    const storage = await engine.storage().catch(() => ({ persisted: false }));

    // Notifications: a permission request, or the current state
    let notify = null;
    if ("Notification" in window) {
      if (Notification.permission === "default") {
        notify = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("bell"), h("span", { i18n: "downloadNotify" })]);
        notify.addEventListener("click", () => Notification.requestPermission().then(refresh));
      } else notify = h("p", { class: "svp-dialog-note svp-dl-set-status", tabindex: "-1", "data-svp-dl-set-focus": "notify" }, [ui.icon(Notification.permission === "granted" ? "bell-ring" : "bell-off"), h("span", { i18n: Notification.permission === "granted" ? "svpDlNotifyOn" : "svpDlNotifyBlocked" })]);
    }

    let persist = null;
    if (!storage.persisted && navigator.storage?.persist) {
      persist = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("shield-check"), h("span", { i18n: "svpDlPersist" })]);
      persist.addEventListener("click", async () => {
        const granted = await navigator.storage.persist().catch(() => false);
        ui.toast(ui.t(granted ? "downloadPersisted" : "svpDlPersistDenied"), { icon: granted ? "shield-check" : "info", type: granted ? "success" : undefined });
        refresh();
      });
    }

    const removeAll = h("button", { type: "button", class: "mu-btn mu-btn-danger" }, [ui.icon("trash-2"), h("span", { i18n: "downloadsRemoveAll" })]);
    removeAll.addEventListener("click", async () => {
      if (!await window.SVPVideos.confirm({ title: "downloadsRemoveAllTitle", body: "downloadsRemoveAllBody" })) return;
      try { await engine.removeAll(); ui.toast(ui.t("svpDlRemovedAll"), { icon: "trash-2" }); } catch (error) { ui.toast(window.SVPErrors.text(error, "downloadRemove"), { type: "error" }); }
    });

    const wifiOk = engine.network.wifiDetectable, meteredOk = engine.network.meteredDetectable;
    return h("div", { class: "svp-dialog-body svp-dl-set-body" }, [
      group("sliders-horizontal", "svpDlGroupQuality", [
        h("div", { class: "svp-settings-grid" }, [
          select("downloadDefaultQuality", prefs.quality, qualities, value => set({ quality: value }), "svpDlQualityNote"),
          select("downloadConcurrent", prefs.concurrency, [1, 2, 3, 4, 6, 8].map(value => [String(value), number(value)]), value => set({ concurrency: Number(value) })),
        ]),
        h("ul", { class: "mx-list mx-list-plain" }, [toggle("downloadAskQuality", prefs.askQuality, value => set({ askQuality: value }), { note: "svpDlAskQualityNote" })]),
      ]),
      group("wifi", "svpDlGroupNetwork", [h("ul", { class: "mx-list mx-list-plain" }, [
        toggle("downloadWifiOnly", prefs.wifiOnly && wifiOk, value => set({ wifiOnly: value }), { disabled: !wifiOk, note: wifiOk ? "svpDlWifiNote" : "downloadNetworkUnsupported" }),
        toggle("downloadPauseMetered", prefs.pauseMetered && meteredOk, value => set({ pauseMetered: value }), { disabled: !meteredOk, note: meteredOk ? "svpDlMeteredNote" : "downloadNetworkUnsupported" }),
        toggle("downloadAutoResume", prefs.autoResume, value => set({ autoResume: value }), { note: "svpDlAutoResumeNote" }),
      ])]),
      group("hard-drive", "svpDlGroupStorage", [
        h("ul", { class: "mx-list mx-list-plain" }, [toggle("downloadRemoveWatched", prefs.removeWatched, async value => { set({ removeWatched: value }); if (value) { const n = await engine.cleanupWatched(); if (n) ui.toast(plural("svpDlDeleted", n), { icon: "trash-2" }); } }, { note: "svpDlRemoveWatchedNote" })]),
        select("svpDlStorageWarn", prefs.storageWarning || 0, warnings, value => set({ storageWarning: Number(value) }), "svpDlStorageWarnNote"),
        h("p", { class: "svp-dialog-note", i18n: storage.persisted ? "downloadPersisted" : "downloadEvictionNote" }),
        h("div", { class: "svp-dl-set-actions", tabindex: "-1", "data-svp-dl-set-focus": "persist" }, [persist, removeAll]),
      ]),
      group("captions", "svpDlGroupMore", [
        h("ul", { class: "mx-list mx-list-plain" }, [toggle("downloadCaptions", prefs.captions, value => set({ captions: value }), { note: "svpDlCaptionsNote" })]),
        notify,
      ]),
    ]);
  }

  function plural(base, n) {
    let one = false;
    try { one = new Intl.PluralRules(ui.locale).select(n) === "one"; } catch { one = n === 1; }
    return ui.t(base + (one ? "One" : "Other"), { n: number(n) });
  }

  // Rebuilds the body after a permission prompt, keeping the scroll position and moving focus to the updated area
  async function refresh() {
    const dialog = document.getElementById(ID);
    const slot = dialog?.querySelector("[data-svp-dl-set-slot]");
    if (!slot) return;
    const scroll = dialog.querySelector(".mu-dialog")?.scrollTop || 0;
    const focusKey = document.activeElement && slot.contains(document.activeElement) ? document.activeElement.closest("[data-svp-dl-set-focus]")?.dataset.svpDlSetFocus
      || (document.activeElement.closest(".svp-dl-set-group:last-of-type") ? "notify" : null) : null;
    const next = await body();
    slot.replaceChildren(next);
    ui.translate(slot); ui.enhance(slot);
    slot.querySelectorAll("select.mu-select").forEach(node => controls.enhanceSelect?.(node));
    const panel = dialog.querySelector(".mu-dialog");
    if (panel) panel.scrollTop = scroll;
    if (focusKey) slot.querySelector('[data-svp-dl-set-focus="' + focusKey + '"]')?.focus();
  }

  async function open() {
    if (!offline()) return;
    ensureStyles();
    document.querySelectorAll("#" + CSS.escape(ID) + "[hidden]").forEach(node => node.remove());
    const slot = h("div", { "data-svp-dl-set-slot": "" }, [await body()]);
    const dialog = h("div", { class: "mu-modal svp-video-dialog svp-dl-settings", id: ID, hidden: true }, [
      h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": ID + "Title" }, [
        h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("settings")]), h("h2", { id: ID + "Title", i18n: "downloadSettings" })]),
        slot,
        h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-mu-close": "" }, [h("span", { i18n: "close" })])]),
      ]),
    ]);
    ui.translate(dialog); ui.enhance(dialog);
    controls.openModal(dialog);
    dialog.querySelectorAll("select.mu-select").forEach(node => controls.enhanceSelect?.(node));
  }

  function close() {
    const dialog = document.getElementById(ID);
    if (dialog && !dialog.hidden) controls.closeModal(dialog);
  }

  window.SVPDownloadSettings = Object.freeze({ open, close });
})();
