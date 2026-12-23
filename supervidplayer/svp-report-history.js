/*!
 * SuperVidPlayer Report history (components/report-history.html): reports this account sent (GET /library/reports),
 * with a preview of what was reported, status, details, and Withdraw / Request another review (POST /library/reports).
 * Reports need an account, so signed-out viewers see why and can keep browsing.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-report-history-view]");
  const root = page.querySelector("[data-report-history-page]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h, plural, fullDate } = posts;
  const videos = window.SVPVideos;
  const lifecycle = new AbortController();
  const STATUSES = ["pending", "reviewed", "action_taken", "no_violation", "withdrawn"];
  const TYPES = ["video", "channel", "post", "comment"];
  const STATUS_LOOK = { pending: ["clock", ""], reviewed: ["eye", ""], action_taken: ["shield-check", "is-ok"], no_violation: ["circle-minus", "is-warning"], withdrawn: ["undo-2", ""] };
  const TYPE_ICON = { video: "film", channel: "user-round", post: "message-square-text", comment: "message-circle" };
  let reports = [], status = "all", type = "all";
  try { const params = new URLSearchParams(location.search); if (STATUSES.includes(params.get("status"))) status = params.get("status"); if (TYPES.includes(params.get("type"))) type = params.get("type"); } catch { /* optional */ }

  const api = (operation, path, options = {}) => window.SVPApi.request(operation, path, { signal: lifecycle.signal, ...options });
  const fail = error => { if (error?.name !== "AbortError") ui.toast(ui.t("svpRepHistSaveFailed"), { type: "error" }); };
  const date = value => { const parsed = new Date(value || ""); return Number.isFinite(parsed.getTime()) ? fullDate(parsed) : ""; };
  // Reasons are saved as string keys from the report dialog (reportSpam…); older or free-text reasons show as written
  const reasonText = value => { const translated = ui.t(value); return translated && translated !== value ? translated : value || "—"; };

  function targetHref(report) {
    const target = report.target || {};
    if (target.unavailable) return null;
    if (report.targetKind === "video") return videos.watchUrl({ id: report.targetId });
    if (report.targetKind === "channel") return posts.channelUrl({ id: target.id || report.targetId, username: target.username });
    if (report.targetKind === "post") return posts.postUrl({ id: report.targetId, channel: target.channel });
    if (report.type === "comment" && target.parentKind === "video") return videos.watchUrl({ id: target.parentId });
    if (report.type === "comment" && target.parentKind === "post") return posts.postUrl({ id: target.parentId, channel: target.parentChannel });
    return null;
  }
  function preview(report) {
    const target = report.target || {};
    const href = targetHref(report);
    let media, title, sub = null;
    if (target.unavailable) {
      media = h("span", { class: "svp-rep-media", "aria-hidden": "true" }, [ui.icon("eye-off")]);
      title = h("span", { i18n: "svpRepHistTargetUnavailable" });
    } else if (report.targetKind === "video") {
      const image = videos.safeMedia(target.thumbnail);
      media = h("span", { class: "svp-rep-media svp-rep-thumb", "aria-hidden": "true" }, [image ? h("img", { src: image, alt: "", loading: "lazy" }) : ui.icon("film")]);
      title = h("bdi", { dir: "auto", text: target.title || "" });
      sub = target.channelName ? h("bdi", { class: "svp-rep-sub", text: target.channelName }) : null;
    } else if (report.targetKind === "channel") {
      media = h("span", { class: "svp-rep-media svp-rep-avatar", "aria-hidden": "true" }, [posts.avatar(target, "mx-avatar-lg")]);
      title = h("bdi", { dir: "auto", text: target.name || "" });
      sub = target.username ? h("bdi", { class: "svp-rep-sub", text: "@" + target.username }) : null;
    } else {
      media = h("span", { class: "svp-rep-media", "aria-hidden": "true" }, [ui.icon(TYPE_ICON[report.type] || "flag")]);
      title = h("bdi", { dir: "auto", class: "svp-rep-quote", text: target.text || "" });
      const author = report.type === "comment" ? target.authorName : target.channel?.name;
      sub = author ? h("span", { class: "svp-rep-sub", text: ui.t(report.type === "comment" ? "svpRepHistCommentBy" : "svpRepHistPostBy", { name: author }) }) : null;
    }
    const heading = h("h2", { class: "svp-rep-title" }, [href ? h("a", { href }, [title]) : title]);
    return h("div", { class: "svp-rep-target" }, [media, h("div", { class: "svp-rep-target-text" }, [heading, sub])]);
  }
  function chip(icon, key, tone = "") { return h("span", { class: "svp-chip-status " + tone }, [ui.icon(icon), h("span", { i18n: key })]); }

  function card(report) {
    const [statusIcon, tone] = STATUS_LOOK[report.status] || STATUS_LOOK.pending;
    const rows = [
      ["svpRepHistReason", reasonText(report.reason)],
      ["svpRepHistDetails", report.explanation || ui.t("svpRepHistNoDetails")],
      report.decision ? ["svpRepHistDecision", report.decision] : null,
      ["svpRepHistSent", date(report.createdAt)],
      report.reviewedAt ? ["svpRepHistReviewedOn", date(report.reviewedAt)] : null,
      report.withdrawnAt ? ["svpRepHistWithdrawnOn", date(report.withdrawnAt)] : null,
      report.reviewAppeal ? ["svpRepHistAppealLabel", ui.t("svpRepHistAppealPending", { date: date(report.reviewAppeal.submittedAt) })] : null,
      report.reviewAppeal?.reason ? ["svpRepHistAppealReasonLabel", report.reviewAppeal.reason] : null,
    ].filter(Boolean);
    const actions = [];
    if (report.canWithdraw) {
      const withdraw = h("button", { type: "button", class: "mx-btn" }, [ui.icon("undo-2"), h("span", { i18n: "svpRepHistWithdraw" })]);
      withdraw.addEventListener("click", () => withdrawReport(report, withdraw));
      actions.push(withdraw);
    }
    if (report.canAppeal) {
      const appeal = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("message-square-reply"), h("span", { i18n: "svpRepHistAppeal" })]);
      appeal.addEventListener("click", () => appealReport(report));
      actions.push(appeal);
    }
    const href = targetHref(report);
    if (href) actions.push(h("a", { class: "mx-btn", href }, [ui.icon("external-link"), h("span", { i18n: "svpRepHistOpen" })]));
    const details = h("details", { class: "svp-rep-details" }, [
      h("summary", {}, [ui.icon("chevron-down"), h("span", { i18n: "svpRepHistShowDetails" })]),
      h("dl", { class: "svp-rep-dl" }, rows.flatMap(([key, value]) => [h("dt", { i18n: key }), h("dd", { dir: "auto", text: value })])),
      actions.length ? h("div", { class: "svp-toolbar" }, actions) : null,
    ]);
    return h("li", {}, [h("article", { class: "mx-card svp-rep-card", "data-report-id": report.id }, [
      h("div", { class: "svp-vcard-badges" }, [
        chip(TYPE_ICON[report.type] || "flag", report.appeal ? "svpRepHistChannelAppeal" : "svpRepHistKind_" + report.type),
        chip(statusIcon, "svpRepHistStatus_" + report.status, tone),
        report.reviewAppeal ? chip("message-square-reply", "svpRepHistAppealRequested") : null,
      ]),
      preview(report),
      h("p", { class: "svp-rep-summary" }, [h("span", { text: reasonText(report.reason) }), h("span", { "aria-hidden": "true", text: " · " }), h("span", { text: ui.t("svpRepHistReported", { date: date(report.createdAt) }) })]),
      details,
    ])]);
  }

  async function withdrawReport(report, button) {
    if (!await videos.confirm({ title: "svpRepHistWithdrawTitle", body: "svpRepHistWithdrawBody", action: "svpRepHistWithdraw", icon: "undo-2" })) return;
    button.disabled = true;
    try { replace((await api("saveChanges", "/library/reports", { method: "POST", body: { id: report.id, action: "withdraw" } })).report); ui.toast(ui.t("svpRepHistWithdrawn"), { icon: "undo-2" }); }
    catch (error) { button.disabled = false; fail(error); }
  }
  function appealReport(report) {
    document.querySelectorAll("#" + CSS.escape("svpRepHistAppeal") + "[hidden]").forEach(node => node.remove());
    const textarea = h("textarea", { rows: "4", maxlength: "4000", placeholder: " ", required: true, "aria-describedby": "svpRepHistAppealStatus" });
    const status = h("p", { class: "svp-dialog-status", id: "svpRepHistAppealStatus", role: "status" });
    const send = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "svpRepHistAppealSend" })]);
    const dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpRepHistAppeal", hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpRepHistAppealTitle" }, [
      h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("message-square-reply")]), h("h2", { id: "svpRepHistAppealTitle", i18n: "svpRepHistAppealTitle" })]),
      h("div", { class: "svp-dialog-body" }, [
        h("p", { class: "svp-dialog-text", i18n: "svpRepHistAppealBody" }),
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [textarea, h("span", { class: "mx-field-label", i18n: "svpRepHistAppealReason" })])])]),
        status,
      ]),
      h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "cancel" })]), send]),
    ])]);
    send.addEventListener("click", async () => {
      const reason = textarea.value.trim();
      if (!reason) { status.textContent = ui.t("svpRepHistAppealEmpty"); textarea.focus(); return; }
      send.disabled = true;
      try {
        replace((await api("saveChanges", "/library/reports", { method: "POST", body: { id: report.id, action: "appeal", reason } })).report);
        controls.closeModal(dialog);
        ui.toast(ui.t("svpRepHistAppealSent"), { icon: "check" });
      } catch (error) { status.textContent = ui.t("svpRepHistSaveFailed"); if (error?.name === "AbortError") return; }
      finally { send.disabled = false; }
    });
    const observer = new MutationObserver(() => { if (dialog.hidden) { observer.disconnect(); setTimeout(() => dialog.remove(), 400); } });
    ui.translate(dialog); ui.enhance(dialog);
    document.body.append(dialog);
    controls.openModal(dialog);
    observer.observe(dialog, { attributes: true, attributeFilter: ["hidden"] });
  }
  function replace(updated) {
    if (!updated) return;
    reports = reports.map(item => item.id === updated.id ? updated : item);
    const node = list.querySelector(`[data-report-id="${CSS.escape(updated.id)}"]`)?.closest("li");
    if (!node) return renderList();
    const open = node.querySelector("details")?.open;
    const next = card(updated);
    if (open) next.querySelector("details").open = true;
    node.replaceWith(next);
    ui.translate(next); ui.enhance(next);
    renderSummary();
  }

  // ------------------------------------------------------------------ rendering
  const list = h("div", { class: "svp-hist-panel", "aria-live": "polite" });
  const summary = h("p", { class: "svp-page-sub" });
  const select = (name, values, current, onChange) => {
    const node = h("select", { class: "mu-select" }, ["all", ...values].map(value => h("option", { value, i18n: name + "_" + value })));
    node.value = current;
    node.addEventListener("change", () => onChange(node.value), { signal: lifecycle.signal });
    return node;
  };
  const statusSelect = select("svpRepHistStatus", STATUSES, status, value => { status = value; syncAddress(); renderList(); });
  const typeSelect = select("svpRepHistType", TYPES, type, value => { type = value; syncAddress(); renderList(); });
  function syncAddress() {
    const params = new URLSearchParams();
    if (status !== "all") params.set("status", status);
    if (type !== "all") params.set("type", type);
    try { history.replaceState(history.state, "", location.pathname + (params.size ? "?" + params : "")); } catch { /* optional */ }
  }
  const shown = () => reports.filter(report => (status === "all" || report.status === status) && (type === "all" || report.type === type));
  function renderSummary() {
    const pending = reports.filter(report => report.status === "pending").length;
    summary.textContent = reports.length ? plural("svpRepHistCount", reports.length) + (pending ? " · " + ui.t("svpRepHistPendingCount", { n: new Intl.NumberFormat(ui.locale).format(pending) }) : "") : ui.t("svpRepHistSub");
  }
  function renderList() {
    const values = shown();
    let content;
    if (!reports.length) {
      content = h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon("flag")]), h("h2", { i18n: "svpRepHistEmpty" }), h("p", { i18n: "svpRepHistEmptyBody" })]);
    } else if (!values.length) {
      const reset = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("filter-x"), h("span", { i18n: "svpRepHistClearFilters" })]);
      reset.addEventListener("click", () => {
        status = type = "all"; statusSelect.value = typeSelect.value = "all";
        controls.refreshSelect?.(statusSelect); controls.refreshSelect?.(typeSelect);
        syncAddress(); renderList();
      });
      content = h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover", "aria-hidden": "true" }, [ui.icon("search-x")]), h("h2", { i18n: "svpRepHistNoMatch" }), reset]);
    } else content = h("ul", { class: "svp-list svp-rep-list" }, values.map(card));
    list.replaceChildren(content);
    list.removeAttribute("aria-busy");
    ui.translate(list); ui.enhance(list);
  }
  function renderError() {
    const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
    retry.addEventListener("click", refresh);
    list.replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("span", { class: "mx-shape mx-shape-burst", "aria-hidden": "true" }, [ui.icon("circle-alert")]), h("p", { i18n: "svpRepHistLoadFailed" }), retry]));
    ui.translate(list); ui.enhance(list);
  }
  async function refresh() {
    list.setAttribute("aria-busy", "true");
    list.replaceChildren(h("div", { class: "svp-list" }, Array.from({ length: 3 }, () => h("div", { class: "mx-skeleton svp-rep-skeleton", "aria-hidden": "true" }))));
    try { reports = (await api("request", "/library/reports")).reports || []; renderSummary(); renderList(); }
    catch (error) { if (error?.name !== "AbortError") renderError(); }
  }
  function mountSignedOut() {
    root.replaceChildren(
      h("div", { class: "svp-page-head" }, [h("h1", { id: "svpRepHistTitle", i18n: "reportHistory" })]),
      h("div", { class: "svp-empty" }, [
        h("span", { class: "mx-shape mx-shape-cookie mx-shape-morph", "aria-hidden": "true" }, [ui.icon("flag")]),
        h("h2", { i18n: "svpRepHistGuestTitle" }), h("p", { i18n: "svpRepHistGuestBody" }),
        h("div", { class: "svp-toolbar" }, [
          h("a", { class: "mx-btn mx-btn-filled", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }) }, [ui.icon("log-in"), h("span", { i18n: "signIn" })]),
          h("a", { class: "mx-btn", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "svpHistBrowse" })]),
        ]),
      ]),
    );
    root.setAttribute("aria-labelledby", "svpRepHistTitle");
    root.removeAttribute("aria-busy");
    ui.translate(root); ui.enhance(root);
  }
  function mount() {
    root.replaceChildren(
      h("div", { class: "svp-page-head" }, [h("div", {}, [h("h1", { id: "svpRepHistTitle", i18n: "reportHistory" }), summary])]),
      h("p", { class: "svp-hist-note" }, [ui.icon("lock"), h("span", { i18n: "svpRepHistPrivate" })]),
      h("div", { class: "svp-toolbar" }, [
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "svpRepHistStatus" }), statusSelect]),
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "svpRepHistType" }), typeSelect]),
      ]),
      list,
    );
    root.setAttribute("aria-labelledby", "svpRepHistTitle");
    root.removeAttribute("aria-busy");
    renderSummary();
    ui.translate(root); ui.enhance(root);
    controls.enhanceSelect?.(statusSelect); controls.enhanceSelect?.(typeSelect);
  }

  document.addEventListener("mx-locale", () => { renderSummary(); if (!list.hasAttribute("aria-busy") && reports.length) renderList(); }, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => { lifecycle.abort(); document.getElementById("svpRepHistAppeal")?.remove(); }, { once: true });
  page.setAttribute("data-svp-report-history-ready", "");
  window.SVPSettings.ready.then(() => {
    if (lifecycle.signal.aborted) return;
    if (!window.SVPSettings.getAccountId()) { mountSignedOut(); return; }
    mount(); refresh();
  });
})();
