(() => {
  "use strict";

  const ui = window.MunetiosExpressive;
  const settings = window.SVPSettings;
  const topbar = document.querySelector(".svp-app > .mx-topbar-sticky");
  let menu, modal, confirm, signOutStatus;
  const storageKey = "svp-account-identity";
  let account = null;
  let accounts = [];
  let revoked = false;
  let sessionKnown = false;
  let sessionRequest;
  let channelRequest;
  let channels = null;
  let channelError = false;
  let cachedChannel = null;
  let page = "main";
  let busy = false;
  let signOutAccountId = null;
  let signOutMessage = "";

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function readIdentity(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch { return null; }
  }

  function rememberIdentity() {
    try {
      if (!account) localStorage.removeItem(storageKey);
      else {
        const { id, displayName, email, picture } = account;
        const channel = selectedChannel();
        const snapshot = JSON.stringify({
          account: { id, displayName, email, picture },
          channel: channel && { id: channel.id, name: channel.name, username: handle(channel), avatar: channel.avatar },
        });
        if (localStorage.getItem(storageKey) !== snapshot) localStorage.setItem(storageKey, snapshot);
      }
    } catch {}
  }

  function accountName(user) {
    return user?.displayName || user?.email || "";
  }

  function selectedChannel() {
    if (!channels) return cachedChannel;
    const activeId = settings.getAccountId() === account?.id ? settings.get().activeChannelId : null;
    return channels.find((channel) => channel.id === activeId) || channels[0] || null;
  }

  function returnLink(path, key, params = {}) {
    return path + "?" + new URLSearchParams({ ...params, [key]: location.pathname + location.search + location.hash });
  }

  function fillAvatar(node, name, picture) {
    const fallback = name ? element("span", "", Array.from(name)[0].toUpperCase()) : ui.icon("circle-user");
    if (!/^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=]+$/i.test(picture || "")) {
      node.replaceChildren(fallback);
      return;
    }
    const img = element("img");
    img.alt = "";
    img.addEventListener("error", () => img.replaceWith(fallback), { once: true });
    img.src = picture;
    node.replaceChildren(img);
  }

  function avatar(name, picture) {
    const node = element("span", "mx-avatar mx-avatar-sm svp-account-avatar");
    node.setAttribute("aria-hidden", "true");
    fillAvatar(node, name, picture);
    return node;
  }

  function details(name, subtitle) {
    const node = element("span", "mx-list-text");
    node.append(element("bdi", "mx-list-title", name));
    if (subtitle && subtitle !== name) node.append(element("bdi", "mx-list-sub", subtitle));
    return node;
  }

  function handle(channel) {
    const username = channel.username || channel.handle;
    return username ? "@" + username.replace(/^@/, "") : "";
  }

  function item(action, label, icon, href) {
    const node = element(href ? "a" : "button", "mx-menu-item");
    if (href) node.href = href;
    else node.type = "button";
    node.dataset.value = action;
    node.tabIndex = -1;
    node.setAttribute("role", "menuitem");
    const caption = element("span");
    caption.dataset.mxI18n = label;
    node.append(ui.icon(icon), caption);
    return node;
  }

  function identityItem(action, id, name, subtitle, picture) {
    const node = element("button", "mx-menu-item");
    node.type = "button";
    node.dataset.value = action;
    node.dataset.id = id;
    node.tabIndex = -1;
    node.setAttribute("role", "menuitem");
    node.append(avatar(name, picture), details(name, subtitle));
    return node;
  }

  function caption(key) {
    const node = element("div", "svp-account-menu-caption");
    node.dataset.mxI18n = key;
    return node;
  }

  function renderMenu(focusValue, resetScroll = false) {
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const scroll = menu.scrollTop;
    const nodes = [];
    if (page === "switch") {
      const back = item("back", "svpMenuBack", "arrow-left");
      back.firstElementChild.classList.add("mx-icon-flip");
      nodes.push(back);
      if (!accounts.length) nodes.push(caption("svpAccountNoOthers"));
      for (const user of accounts) {
        nodes.push(identityItem("switch-account", user.id, accountName(user), user.email, user.picture));
      }
      nodes.push(item("add", "svpAccountAdd", "user-plus", returnLink("/signin/", "continue", { add: "1" })));
    } else {
      const channel = selectedChannel();
      const name = channel?.name || accountName(account) || ui.t("svpAccountMenu");
      const picture = channel?.avatar || channel?.profilePictureUrl || account?.picture;
      const heading = element("div", "svp-account-menu-heading");
      heading.append(avatar(name, picture), details(name, channel ? handle(channel) : account?.email));
      nodes.push(heading);
      if (revoked) {
        nodes.push(caption("svpAccountInvalid"));
        nodes.push(item("reauth", "svpAccountSignInAgain", "log-in", returnLink("/signin/", "continue")));
      }
      if (revoked) {
        // An invalid session can't load the account's channels
        nodes.push(element("hr", "mx-menu-sep"), caption("svpSettingsChannels"), caption("svpChannelsFailed"));
      } else if (channels?.length) {
        nodes.push(element("hr", "mx-menu-sep"), caption("svpSettingsChannels"));
        for (const entry of channels) {
          const row = identityItem("channel", entry.id, entry.name, handle(entry), entry.avatar);
          if (entry.id === channel?.id) {
            row.setAttribute("aria-current", "true");
            row.append(ui.icon("check"));
          }
          nodes.push(row);
        }
      } else if (!revoked) {
        nodes.push(caption(channelError ? "svpChannelsFailed" : channels ? "svpNoChannels" : "loading"));
      }
      const switcher = item("switch", "svpAccountSwitch", "repeat-2");
      switcher.setAttribute("aria-haspopup", "menu");
      const signOut = item("signout", "svpAccountSignOut", "log-out");
      signOut.classList.add("is-danger");
      nodes.push(element("hr", "mx-menu-sep"));
      // Studio is where creators manage their channels; it opens on the selected channel
      if (!revoked) nodes.push(item("studio", "svpAccountStudio", "clapperboard", "/supervidplayer/studio" + (channel?.id ? "?channel=" + encodeURIComponent(channel.id) : "")));
      nodes.push(
        item("settings", "svpAccountSettings", "settings", returnLink("/account/", "from")),
        item("add", "svpAccountAdd", "user-plus", returnLink("/signin/", "continue", { add: "1" })),
        switcher,
        signOut,
      );
    }
    menu.dataset.mxI18nLabel = page === "switch" ? "svpAccountSwitch" : "svpAccountMenu";
    menu.replaceChildren(...nodes);
    ui.translate(menu);
    if (!menu.hidden && (focused || focusValue)) {
      const items = nodes.filter((node) => node.matches(".mx-menu-item"));
      const target = items.find((node) => node.dataset.value === (focusValue || focused?.dataset.value) &&
        (focusValue || node.dataset.id === focused?.dataset.id));
      (target || items[0]).focus({ preventScroll: true });
      menu.scrollTop = resetScroll ? 0 : scroll;
    }
  }

  // Create menu: Upload video, Create post and Go live need a channel you own or manage. svp-render.js takes the
  // menu out of the page while it's closed (it's put back when it opens), so looking it up by id found nothing once
  // the channels had loaded and the items stayed hidden: only "Your videos" showed. The menu element is kept from
  // when the topbar renders, and the items are set again just before it opens.
  let knownCreateMenu = null;
  function renderCreateMenu() {
    const createMenu = document.getElementById("svpCreateMenu") || knownCreateMenu;
    if (!createMenu) return;
    const createTrigger = topbar.querySelector('[data-mx-menu="svpCreateMenu"]');
    if (createTrigger) ui.bindMenu(createTrigger, createMenu, { portal: true, multiple: true, boundary: topbar });
    const showProfile = Boolean(account || revoked);
    const canPublish = showProfile && Boolean(channels?.some(channel => channel.isOwner || ["owner", "manager", "editor", "limitedEditor"].includes(channel.role)) || revoked && cachedChannel);
    createMenu.querySelectorAll("[data-svp-requires-channel]").forEach(node => { node.hidden = !canPublish; });
    const createChannel = createMenu.querySelector("[data-svp-create-channel]");
    if (createChannel) createChannel.hidden = !showProfile;
  }
  // On window, capturing: runs before the menu code (which listens on document) opens the menu
  window.addEventListener("click", event => {
    const trigger = event.target.closest?.('[data-mx-menu="svpCreateMenu"]');
    if (trigger) {
      renderCreateMenu();
      const create = document.getElementById('svpCreateMenu') || knownCreateMenu;
      if (create) ui.bindMenu(trigger, create, { portal: true, multiple: true, boundary: topbar });
    }
  }, true);
  window.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " " || event.key === "ArrowDown") && event.target.closest?.('[data-mx-menu="svpCreateMenu"]')) renderCreateMenu();
  }, true);
  // Each Create menu the topbar renders (it's removed again right away, so it's taken from the records)
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      const menu = node.id === "svpCreateMenu" ? node : node.querySelector?.("#svpCreateMenu");
      if (menu && menu !== knownCreateMenu) { knownCreateMenu = menu; renderCreateMenu(); }
    }
  }).observe(document.body, { childList: true, subtree: true });

  function renderProfile() {
    const trigger = topbar.querySelector("[data-svp-account]");
    const signin = topbar.querySelector("[data-svp-signin]");
    if (!trigger || !signin) return;
    const hasIdentity = Boolean(account || revoked);
    const showProfile = Boolean(account && !revoked);
    trigger.hidden = !showProfile;
    signin.hidden = showProfile;
    signin.href = returnLink("/signin/", "continue");
    if (sessionKnown) signin.classList.remove("svp-auth-pending");
    topbar.querySelector("[data-svp-create]").hidden = !hasIdentity;
    renderCreateMenu();
    trigger.closest(".mx-topbar").classList.toggle("svp-signed-in", showProfile);
    // Invalid sessions keep Create available while the account control becomes Sign in.
    trigger.closest(".mx-topbar").classList.toggle("svp-session-invalid", Boolean(revoked));
    trigger.querySelector("[data-svp-account-error]").hidden = !revoked;
    if (!showProfile) return;
    const channel = selectedChannel();
    const name = channel?.name || accountName(account);
    fillAvatar(trigger.querySelector("[data-svp-account-face]"), name, channel?.avatar || channel?.profilePictureUrl || account?.picture);
    const label = name ? ui.t("accountFor", { name }) : ui.t("svpAccountMenu");
    trigger.setAttribute("aria-label", revoked ? label + ". " + ui.t("svpAccountInvalid") : label);
  }

  async function request(path, payload) {
    const response = await fetch("/api/" + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      ...(payload && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    });
    if (!response.ok) throw Object.assign(new Error("Account request failed"), { status: response.status });
    return response.json();
  }

  function loadChannels() {
    if (!account || revoked || channelRequest) return channelRequest;
    const id = account.id;
    channelRequest = (async () => {
      try {
        const [data] = await Promise.all([request("supervidplayer/channels"), settings.ready]);
        if (id !== account?.id || revoked) return;
        if (data.accountId !== id || !Array.isArray(data.channels)) throw new Error("Invalid channels response");
        channels = data.channels;
        channelError = false;
        cachedChannel = selectedChannel();
        rememberIdentity();
      } catch (error) {
        if (id !== account?.id || revoked) return;
        if (error.status === 401) void refreshSession();
        channelError = true;
      } finally {
        channelRequest = null;
        renderProfile();
        if (menu && !menu.hidden) renderMenu();
      }
    })();
    return channelRequest;
  }

  document.addEventListener("svp-channels-change", loadChannels);
  // Other parts of the app ask whether the session is invalid (expired, revoked) rather than signed out
  function showInvalidFollow() {
    const { h } = window.SVPPosts, controls = window.MunetiosUI;
    const id = 'svpInvalidFollow-' + crypto.randomUUID();
    const error = h('p', {role:'alert', hidden:true});
    const signout = h('button', {type:'button', class:'mx-btn mx-btn-tonal'}, [ui.icon('log-out'), h('span',{i18n:'svpAccountSignOut'})]);
    const wrapper = h('div', {class:'mu-modal', id, hidden:true, 'data-svp-invalid-follow':''}, [
      h('div',{class:'mu-dialog liquid-glass',role:'dialog','aria-modal':'true','aria-labelledby':id+'Title'},[
        h('h2',{id:id+'Title',i18n:'svpFollowSessionInvalidTitle'}),
        h('p',{i18n:'svpFollowSessionInvalidBody'}),error,
        h('div',{class:'mu-dialog-actions'},[
          h('button',{type:'button',class:'mx-btn mx-btn-text','data-mu-close':''},[h('span',{i18n:'close'})]),
          signout,
          h('a',{class:'mx-btn mx-btn-filled',href:returnLink('/signin/','continue')},[ui.icon('log-in'),h('span',{i18n:'signIn'})]),
        ]),
      ]),
    ]);
    signout.addEventListener('click',async()=>{
      signout.disabled=true;error.hidden=true;
      try { await request('auth/signout', account?.id ? {accountId:account.id} : {}); try { localStorage.removeItem(storageKey); localStorage.removeItem('munetios-account-cache'); } catch {} location.reload(); }
      catch { error.textContent=ui.t('svpAccountSignOutFailed'); error.hidden=false; signout.disabled=false; }
    });
    ui.translate(wrapper);ui.enhance(wrapper);controls.openModal(wrapper);
  }
  async function requireFollow() { await refreshSession(); if (!revoked) return true; showInvalidFollow(); return false; }
  window.SVPAccount = Object.freeze({
    requireFollow, showInvalidFollow,
    get revoked() { return revoked; },
    get known() { return sessionKnown; },
    cachedChannel: () => cachedChannel || readIdentity(storageKey)?.channel || null,
    async check() { await refreshSession(); return { revoked, account }; },
  });

  function refreshSession() {
    if (busy || sessionRequest) return sessionRequest;
    sessionRequest = (async () => {
      try {
        const data = await request("auth/session");
        if (busy) return;
        const wasRevoked = revoked;
        const previousId = account?.id;
        const nextRevoked = Boolean(data.sessionRevoked && !data.account);
        const firstSession = !sessionKnown;
        if (sessionKnown && data.account && (wasRevoked || previousId !== data.account.id)) {
          location.reload();
          return;
        }
        if (nextRevoked) {
          const remembered = readIdentity(storageKey);
          account ||= remembered?.account || readIdentity("munetios-account-cache");
          cachedChannel ||= remembered?.account?.id === account?.id ? remembered?.channel : null;
        } else if (data.account) {
          const remembered = readIdentity(storageKey);
          account = data.account;
          if (previousId !== account.id && remembered?.account?.id === account.id) cachedChannel = remembered.channel;
          rememberIdentity();
        } else {
          account = cachedChannel = channels = null;
          rememberIdentity();
        }
        const changed = revoked !== nextRevoked;
        revoked = nextRevoked;
        if (changed || firstSession) document.dispatchEvent(new CustomEvent("svp-session-change", { detail: { revoked } }));
        accounts = Array.isArray(data.accounts) ? data.accounts : [];
        const firstCheck = !sessionKnown;
        sessionKnown = true;
        if (!revoked && account && (firstCheck || menu && !menu.hidden)) void loadChannels();
      } catch (error) {
        if (error.status === 401 && (account || revoked)) { revoked = true; document.dispatchEvent(new CustomEvent('svp-session-change', {detail:{revoked:true}})); }
        // A temporary failure leaves the last confirmed session visible.
      } finally {
        sessionRequest = null;
        renderProfile();
        if (menu && !menu.hidden) renderMenu();
      }
    })();
    return sessionRequest;
  }

  function showSignOutMessage(key) {
    signOutMessage = key;
    if (signOutStatus) signOutStatus.textContent = key ? ui.t(key) : "";
  }

  async function changeAccount(action, accountId) {
    if (busy) return;
    busy = true;
    if (action === "signout") {
      confirm.disabled = true;
      showSignOutMessage("svpAccountSigningOut");
    }
    try {
      await request("auth/" + action, { accountId });
      try { localStorage.removeItem(storageKey); } catch {}
      location.reload();
    } catch {
      busy = false;
      if (action === "signout") {
        confirm.disabled = false;
        showSignOutMessage("svpAccountSignOutFailed");
        if (!modal.hidden) confirm.focus();
        else ui.toast(ui.t("svpAccountSignOutFailed"), { type: "error" });
      } else {
        ui.toast(ui.t("svpAccountSwitchFailed"), { type: "error" });
      }
      void refreshSession();
    }
  }

  topbar.addEventListener("component-rendered", () => {
    renderProfile();
    void refreshSession();
    setTimeout(() => topbar.querySelector("[data-svp-signin]")?.classList.remove("svp-auth-pending"), 2000);
  });
  function createMenuWrapper() {
    const wrapper = menu.cloneNode(true);
    wrapper.dataset.svpChromeWrapper = 'account';
    let wrapperPage = "main";
    const handle = callback => event => {
      const original = menu; const originalPage = page; page = wrapperPage;
      menu = wrapper;
      try { callback(event); wrapperPage = page; }
      finally { menu = original; page = originalPage; }
    };
    wrapper.addEventListener('mx-select', handle(selectMenuItem));
    
    return wrapper;
  }
  topbar.addEventListener("click", (event) => {
    const signin = event.target.closest("[data-svp-signin]");
    if (signin) signin.href = returnLink("/signin/", "continue");
    const trigger = event.target.closest("[data-svp-account]");
    if (!menu) return;
    if (trigger) ui.bindMenu(trigger, menu, { portal: true, multiple: true, boundary: topbar, createMenu: createMenuWrapper });
    if (trigger && menu.hidden) {
      page = "main";
      renderMenu();
      void refreshSession();
    }
  });

  function selectMenuItem(event) {
    const { value, item: row } = event.detail;
    if (value === "switch" || value === "back") {
      event.preventDefault();
      page = value === "switch" ? "switch" : "main";
      renderMenu(value === "switch" ? "back" : "switch", true);
    } else if (value === "switch-account") {
      void changeAccount("switch", row.dataset.id);
    } else if (value === "signout" && !busy) {
      signOutAccountId = account?.id ?? null;
      showSignOutMessage("");
      ui.translate(modal);
      queueMicrotask(() => window.MunetiosUI.openModal(modal));
    } else if (value === "channel" && row.getAttribute("aria-current") !== "true") {
      const id = account?.id;
      if (!revoked && id) {
        settings.save({ activeChannelId: row.dataset.id }, { expectedAccountId: id }).catch(() => {
          ui.toast(ui.t("svpSavePreferenceFailed"), { type: "error" });
          void refreshSession();
        });
      } else ui.toast(ui.t("svpAccountInvalid"), { type: "error" });
    }
  }
  window.SVPOverlays.ready.then(() => {
    menu = document.getElementById("svpAccountMenu");
    modal = document.getElementById("svpAccountSignOut");
    confirm = modal.querySelector("[data-svp-signout-confirm]");
    signOutStatus = modal.querySelector("[data-svp-signout-status]");
    menu.addEventListener("mx-select", selectMenuItem);
    confirm.addEventListener("click", () => void changeAccount("signout", signOutAccountId));
  });

  document.addEventListener("svp-settings-change", () => {
    if (!account || revoked || !channels) return;
    cachedChannel = selectedChannel();
    rememberIdentity();
    renderProfile();
    if (menu && !menu.hidden) renderMenu();
  });
  ui.onLocale(() => {
    renderProfile();
    if (menu && !menu.hidden) renderMenu();
    showSignOutMessage(signOutMessage);
  });
  const checkVisibleSession = () => {
    if (document.visibilityState === "visible") void refreshSession();
  };
  document.addEventListener("visibilitychange", checkVisibleSession);
  window.addEventListener("online", checkVisibleSession);
  window.addEventListener("pageshow", (event) => { if (event.persisted) checkVisibleSession(); });
  setInterval(checkVisibleSession, 15000);
})();
