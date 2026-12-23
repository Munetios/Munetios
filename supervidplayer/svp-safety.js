/*!
 * SuperVidPlayer account safety (svp-safety.js): blocked accounts, policies and account deletion.
 *
 *   SVPSafety.has(channelId)               is this account blocked?
 *   SVPSafety.toggle({ id, name })         asks, then blocks or unblocks
 *   SVPSafety.openBlocked()                list of blocked accounts, with Unblock
 *   SVPSafety.openDelete()                 asks for the password, then deletes the account and everything it published
 *   SVPSafety.erase(password)              the deletion itself (the TV app has its own page for it)
 *   SVPSafety.policies                     { privacy, terms, contact }
 *
 * Signed in, the list belongs to the account and follows it to other devices. Signed out, it stays on this device.
 * Blocked accounts are removed from every list the server sends, so no page needs to know about blocking.
 */
(() => {
  "use strict";
  if (window.SVPSafety) return;
  const KEY = "svp-blocked-accounts", API = "/api/supervidplayer";
  const policies = Object.freeze({ privacy: "https://munetios.com/policies/#privacy", terms: "https://munetios.com/policies/#terms", contact: "https://munetios.com/policies/#contact" });
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const accountId = () => window.SVPSettings?.getAccountId?.() || null;
  // Before the session is confirmed, the remembered account decides, so nothing blocked flashes on screen
  const profile = () => String(accountId() || !window.SVPSettings?.isIdentityReady?.() && read("svp-account-identity", null)?.account?.id || "guest");
  let memory = {};
  const all = () => { const saved = read(KEY, null); return saved && typeof saved === "object" ? saved : memory; };
  const list = () => (all()[profile()] || []).filter(item => item && typeof item.id === "string");
  function save(items) {
    memory = { ...all(), [profile()]: items };
    try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* kept in memory */ }
    document.dispatchEvent(new CustomEvent("svp-blocked-change"));
  }
  const has = id => id != null && list().some(item => item.id === String(id));

  // ------------------------------------------------------------------ blocked accounts disappear from server lists
  const skipped = /^\/api\/supervidplayer\/(?:blocks|studio|moderation|channels|session|account|settings)(?:\/|$)/;
  function strip(value, blocked) {
    let changed = false;
    const owned = item => item && typeof item === "object" && (blocked.has(String(item.channelId ?? "")) || blocked.has(String(item.channel?.id ?? "")) || blocked.has(String(item.id ?? "")) && ("username" in item || "handle" in item));
    const walk = node => {
      if (Array.isArray(node)) {
        for (let index = node.length - 1; index >= 0; index--) if (owned(node[index])) { node.splice(index, 1); changed = true; } else walk(node[index]);
      } else if (node && typeof node === "object") for (const child of Object.values(node)) if (child && typeof child === "object") walk(child);
    };
    walk(value);
    return changed;
  }
  const request = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await request(input, init);
    try {
      const items = list();
      if (!items.length || !response.ok) return response;
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
      const method = (init?.method || input?.method || "GET").toUpperCase();
      if (method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(API + "/") || skipped.test(url.pathname) || !/json/.test(response.headers.get("Content-Type") || "")) return response;
      const data = await response.clone().json();
      if (!strip(data, new Set(items.map(item => item.id)))) return response;
      return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers: response.headers });
    } catch { return response; }
  };

  // ------------------------------------------------------------------ parts
  const ui = () => window.MunetiosExpressive, t = (key, values) => ui().t(key, values);
  const controls = () => window.MunetiosUI;
  function el(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === false || value == null) continue;
      if (name === "text") node.textContent = value; else if (name === "i18n") node.dataset.mxI18n = value; else if (name === "onclick") node.addEventListener("click", value); else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children.filter(Boolean));
    return node;
  }
  const button = (key, classes, attributes = {}) => el("button", { type: "button", class: classes, ...attributes }, [el("span", { i18n: key })]);
  function dialog(id, icon, title, body, actions) {
    document.getElementById(id)?.remove();
    const node = el("div", { class: "mu-modal svp-video-dialog", id, hidden: true }, [
      el("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": id + "Title" }, [
        el("div", { class: "mx-dialog-hero" }, [el("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui().icon(icon)]), el("h2", { id: id + "Title", i18n: title })]),
        body, el("div", { class: "mu-dialog-actions" }, actions)])]);
    document.body.append(node); ui().translate(node); ui().enhance(node);
    controls().openModal(node);
    return node;
  }
  const close = node => { if (!node.hidden) controls().closeModal(node); };

  // ------------------------------------------------------------------ block and unblock
  async function set(channel, action) {
    const id = String(channel.id);
    if (accountId()) {
      const response = await request(API + "/blocks", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channelId: id, action }) });
      if (response.ok) save((await response.json()).blocks);
      // A server without this endpoint, or a channel that's gone: the choice still applies on this device
      else if (response.status === 404) local(); else throw new Error("block_failed");
    } else local();
    function local() { save(action === "block" ? [{ id, name: channel.name || "" }, ...list().filter(item => item.id !== id)] : list().filter(item => item.id !== id)); }
    if (action === "block") for (const node of document.querySelectorAll(`[data-channel-id="${CSS.escape(id)}"]`)) if (!node.matches("main, section, body")) node.remove();
    window.SVPComments?.reload?.();
  }
  const reportChannel = channel => window.SVPVideos.reportDialog({ operation: "request", send: (reason, explanation) => window.SVPApi.request("request", "/channel/report", { method: "POST", body: { channelId: channel.id, reason, explanation } }) });
  async function unblock(channel) {
    try { await set(channel, "unblock"); ui().toast(t("svpBlockUndone", { name: channel.name || "" }), { icon: "user-check" }); return true; }
    catch { ui().toast(t("svpBlockFailed"), { type: "error" }); return false; }
  }
  function toggle(channel) {
    if (has(channel.id)) return unblock(channel);
    return new Promise(resolve => {
      const ok = button("svpBlock", "mu-btn mu-btn-danger");
      const status = el("p", { class: "svp-dialog-status", role: "status" });
      const node = dialog("svpBlockDialog", "user-x", "svpBlockTitle", el("div", { class: "svp-dialog-body" }, [el("p", { class: "svp-dialog-text" }, [el("bdi", { text: channel.name || "" })]), el("p", { class: "svp-dialog-text", i18n: "svpBlockBody" }), status]), [button("cancel", "mx-btn", { "data-mu-close": "" }), ok]);
      ok.addEventListener("click", async () => {
        ok.disabled = true;
        try {
          await set(channel, "block");
          close(node); resolve(true);
          ui().toast(t("svpBlockDone", { name: channel.name || "" }), { icon: "user-x", actions: [{ label: t("svpBlockReport"), onClick: () => reportChannel(channel) }, { label: t("svpUnblock"), onClick: () => void unblock(channel) }] });
        } catch { ok.disabled = false; status.textContent = t("svpBlockFailed"); }
      });
    });
  }
  function openBlocked() {
    const body = el("div", { class: "svp-dialog-body" });
    const draw = () => {
      const items = list();
      body.replaceChildren(items.length ? el("ul", { class: "mx-list" }, items.map(item => el("li", { class: "mx-list-item" }, [el("span", { class: "mx-list-text" }, [el("bdi", { class: "mx-list-title", text: item.name || item.id })]),
        button("svpUnblock", "mx-btn mx-btn-tonal", { onclick: async event => { event.currentTarget.disabled = true; await unblock(item); draw(); } })]))) : el("p", { class: "svp-dialog-text", i18n: "svpBlockNone" }));
      ui().translate(body); ui().enhance(body);
    };
    draw();
    dialog("svpBlockedDialog", "user-x", "svpBlockManage", body, [button("close", "mx-btn mx-btn-filled", { "data-mu-close": "" })]);
  }

  // ------------------------------------------------------------------ delete the account
  // The same password proof the Munetios sign-in page sends: the password itself never leaves this device (account-core.js)
  async function passwordProof(password, email) {
    const text = new TextEncoder(), key = await crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode("munetios-auth-v1:" + email.trim().toLowerCase()), iterations: 310000 }, key, 256);
    return [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  }
  async function send(url, method, body) {
    const response = await request(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw Object.assign(new Error("delete_failed"), { code: (await response.json().catch(() => ({}))).error });
  }
  // Deletes everything in SuperVidPlayer, then the Munetios account
  async function erase(password) {
    const { account } = await (await request("/api/auth/session", { cache: "no-store", credentials: "same-origin" })).json();
    const body = { password: await passwordProof(password, account.email), confirmation: "DELETE" };
    // SuperVidPlayer content first: it needs the account to still exist. Trying again after a failure is safe.
    await send(API + "/account", "DELETE", body);
    await send("/api/auth/delete", "POST", body);
    for (const key of ["svp-account-identity", "munetios-account-cache"]) try { localStorage.removeItem(key); } catch { /* none */ }
  }
  const field = (name, label, attributes) => el("label", { class: "mx-field" }, [el("span", { class: "mx-field-box" }, [el("span", { class: "mx-field-control" }, [el("input", { name, required: true, placeholder: " ", ...attributes }), el("span", { class: "mx-field-label", i18n: label })])])]);
  function openDelete() {
    if (!accountId()) { location.assign("/signin/?" + new URLSearchParams({ continue: location.pathname + location.search + location.hash })); return; }
    const status = el("p", { class: "svp-dialog-status", role: "alert" });
    const form = el("form", { class: "svp-dialog-body", id: "svpDeleteAccountForm" }, [el("p", { class: "svp-dialog-text", i18n: "svpDeleteBody" }),
      field("password", "svpDeletePassword", { type: "password", autocomplete: "current-password" }), field("confirmation", "svpDeleteType", { type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false" }), status]);
    const submit = el("button", { type: "submit", form: "svpDeleteAccountForm", class: "mu-btn mu-btn-danger", disabled: true }, [el("span", { i18n: "svpDeleteAccount" })]);
    const ready = () => { submit.disabled = !form.elements.password.value || form.elements.confirmation.value.trim().toUpperCase() !== "DELETE"; };
    form.addEventListener("input", ready);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true; form.setAttribute("aria-busy", "true"); status.textContent = "";
      try {
        await erase(form.elements.password.value);
        close(node); ui().toast(t("svpDeleteDone"), { type: "success" });
        setTimeout(() => location.replace("/supervidplayer/home"), 1200);
      } catch (error) { status.textContent = t(error.code === "invalidCredentials" ? "svpDeleteWrong" : "svpDeleteFailed"); form.removeAttribute("aria-busy"); ready(); }
    });
    const node = dialog("svpDeleteAccountDialog", "trash-2", "svpDeleteAccount", form, [button("cancel", "mx-btn", { "data-mu-close": "" }), submit]);
  }

  // The account's own list, from the server
  async function sync() {
    if (!accountId()) return;
    try { const response = await request(API + "/blocks", { credentials: "same-origin", cache: "no-store" }); if (response.ok) save((await response.json()).blocks); } catch { /* the saved copy stays */ }
  }
  const start = () => Promise.resolve(window.SVPSettings?.ready).catch(() => {}).then(sync);
  if (document.readyState === "complete") void start(); else window.addEventListener("load", start, { once: true });

  window.SVPSafety = Object.freeze({ has, list, toggle, unblock, set, openBlocked, openDelete, erase, sync, policies });
})();
