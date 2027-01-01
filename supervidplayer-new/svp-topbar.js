/*!
 * New SuperVidPlayer top bar: sign-in or account button, Create (svp-create.js), notifications, and the app launcher.
 * bootstrap.js loads this together with components/topbar.html, so the fallback top bar never uses it.
 */
import setUpNotifications from "./svp-notifications.js";
import "./svp-create.js";
import { useChannel } from "./svp-comments.js";
import { bindGroup, bindTopbarButton } from "./svp-popover.js";
import { ownChannels, request as ask, whatFailed } from "./svp-search.js";
import { confirm } from "./svp-videos.js";

const ui = window.MunetiosExpressive;

async function request(url, body, method = "POST") {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    ...(body && { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Object.assign(new Error(`${url} returned ${response.status}`), { status: response.status, code: (await response.json().catch(() => null))?.error });
  return response.json();
}
/** NotComeOne can’t sign out. The server refuses it too, with the same rule (auth/router.js). */
const noSignOut = /\bNotComeOne\b/i.test(navigator.userAgent);

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}

const here = () => location.pathname + location.search + location.hash;
const safeImage = (url) => (/^(data:image\/(png|jpeg|webp|gif);base64,|\/(?!\/)|https:)/i.test(url || "") ? url : "");

function fillFace(face, name, picture) {
  const initial = name ? Array.from(name)[0].toUpperCase() : ui.icon("circle-user");
  if (!safeImage(picture)) return face.replaceChildren(initial);
  const image = el("img");
  image.alt = "";
  image.addEventListener("error", () => face.replaceChildren(initial), { once: true });
  image.src = picture;
  face.replaceChildren(image);
}

function menuItem(icon, key, href) {
  const item = el(href ? "a" : "button", "mx-menu-item");
  if (href) item.href = href;
  else item.type = "button";
  item.setAttribute("role", "menuitem");
  item.append(ui.icon(icon), el("span", "", ui.t(key)));
  return item;
}

/** A channel or an account in a menu. */
function whoItem(name, about, picture, act) {
  const face = el("span", "svp-account-face");
  face.setAttribute("aria-hidden", "true");
  fillFace(face, name, picture);
  const text = el("span", "svp-menu-text", el("bdi", "", name));
  if (about && about !== name) text.append(el("bdi", "svp-menu-sub", about));
  const item = el("button", "mx-menu-item", [face, text]);
  item.type = "button";
  item.addEventListener("click", act);
  return item;
}
const separator = () => { const line = el("div", "mx-menu-sep"); line.setAttribute("role", "separator"); return line; };

/* ------------------------------------------------------------- app launcher */
// A wrapper under the apps button, not a modal: the page behind it stays visible and usable
function setUpLauncher() {
  bindTopbarButton("appsBtn", (own) => {
    const title = el("h2", "svp-menu-title", ui.t("svpApps"));
    title.id = "svpAppsTitle";
    const closeButton = el("button", "mx-icon-btn", ui.icon("x"));
    closeButton.type = "button";
    closeButton.dataset.autofocus = "";
    closeButton.setAttribute("aria-label", ui.t("close"));
    closeButton.addEventListener("click", () => own.close(true));
    let content;
    if (navigator.onLine) {
      content = el("iframe", "svp-apps-frame");
      content.title = ui.t("svpApps");
      content.referrerPolicy = "no-referrer";
      content.src = "https://www.munetios.com/apps/";
    } else content = el("p", "svp-menu-note", ui.t("svpAppsOffline"));
    const panel = el("div", "svp-popover svp-apps-wrapper", [el("div", "svp-apps-header", [title, closeButton]), content]);
    panel.id = "svpAppsWrapper";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-labelledby", title.id);
    return { panel };
  }, { copies: false });
}

/* ------------------------------------------------------------- top bar */
export default function setUpTopbar(host) {
  const find = (id) => host.querySelector(`#${id}`);
  const signIn = find("signInBtn");
  const accountButton = find("accountBtn");
  const loading = find("accountLoading");
  const notifications = setUpNotifications();
  // Goes to Home on this page; opening it in a new tab still works
  host.querySelector(".svp-logo").addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.SVPPages.goHome();
  });
  let account = null;
  let known = false;
  let checking = false;
  let failing = false; // the last check didn't get an answer
  let dropped = false; // and someone went to another page since, so it offers Sign in

  const accountName = () => account?.displayName || account?.email || "";
  let others = []; // the other accounts signed in in this browser

  /* The account's channels, and the one in use. They're asked for when the menu opens. */
  let channels = null; // null until they're known
  let activeChannel = "";
  let channelsOf = ""; // whose they are
  let channelsProblem = null;
  async function loadChannels() {
    const id = account?.id;
    try {
      const [found, saved] = await Promise.all([ownChannels(), ask("/settings")]);
      if (id !== account?.id) return;
      channels = found;
      activeChannel = (channels.find((one) => one.id === saved.settings?.activeChannelId) || channels[0])?.id || "";
      channelsOf = id;
      channelsProblem = null;
    } catch (error) {
      console.error("SuperVidPlayer could not load the channels", error);
      channelsProblem = error;
    }
    for (const box of document.querySelectorAll("[data-svp-account-channels]")) box.replaceChildren(...channelItems());
  }
  function channelItems() {
    const known = channelsOf === account?.id ? channels : null;
    const say = (text) => [el("p", "svp-menu-note", text)];
    if (!known) return say(channelsProblem ? whatFailed("svpErrChannels", channelsProblem) : ui.t("loading"));
    if (!known.length) return say(ui.t("svpNoChannels"));
    return known.map((channel) => {
      const handle = channel.username || channel.handle;
      const item = whoItem(channel.name, handle ? `@${handle}` : "", channel.profilePictureUrl || channel.avatar, () => void switchChannel(channel));
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(channel.id === activeChannel));
      return item;
    });
  }
  async function switchChannel(channel) {
    accountMenu.close(true);
    if (channel.id === activeChannel) return;
    try {
      await ask("/settings", { method: "PATCH", body: { accountId: account?.id, settings: { activeChannelId: channel.id } } });
    } catch (error) {
      console.error("SuperVidPlayer could not switch channels", error);
      return ui.toast(whatFailed("svpErrSwitch", error), { type: "error" });
    }
    activeChannel = channel.id;
    useChannel(channel);
    ui.toast(ui.t("svpYcSwitched", { name: channel.name }), { icon: "square-user" });
    if (window.SVPPages.page() === "yours") window.SVPPages.go(window.SVPPages.yours({ channel: channel.id }));
  }
  async function switchAccount(id) {
    accountMenu.close(true);
    try {
      await request("/api/auth/switch", { accountId: id });
      window.SVPSettings.switched();
      location.reload();
    } catch (error) {
      console.error("SuperVidPlayer could not switch accounts", error);
      ui.toast(ui.t("svpAccountSwitchFailed"), { type: "error" });
      void checkSession();
    }
  }
  function otherAccounts() {
    const rows = others.map((one) => {
      const item = whoItem(one.displayName || one.email || "", one.email, one.picture, () => void switchAccount(one.id));
      item.setAttribute("role", "menuitem");
      return item;
    });
    const panel = el("div", "mx-menu svp-topbar-menu svp-more-group svp-account-group", rows.length ? rows : el("p", "svp-menu-note", ui.t("svpAccountNoOthers")));
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", ui.t("svpAccountSwitch"));
    return panel;
  }

  const accountMenu = bindTopbarButton("accountBtn", (own) => {
    const panel = el("div", "mx-menu svp-topbar-menu svp-account-menu");
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", ui.t("svpAccountMenu"));
    const face = el("span", "svp-account-face");
    face.setAttribute("aria-hidden", "true");
    fillFace(face, accountName(), account?.picture);
    const text = el("span", "svp-menu-text", el("bdi", "", accountName()));
    if (account?.email && account.email !== accountName()) text.append(el("bdi", "svp-menu-sub", account.email));
    const signOut = menuItem("log-out", "svpAccountSignOut");
    signOut.classList.add("is-danger");
    signOut.dataset.value = "signout";
    signOut.addEventListener("click", () => {
      own.close(true);
      if (noSignOut) return ui.toast(ui.t("svpAccountSignOutBlocked"), { type: "error" });
      const id = account?.id; // the one the question is about, even if another tab switches meanwhile
      confirm({
        id: "svpSignOutModal", icon: "log-out", title: ui.t("svpAccountSignOutTitle"), body: ui.t("svpAccountSignOutBody"), action: ui.t("svpAccountSignOut"), returnTo: document.getElementById("accountBtn"),
        fail: (error) => ui.toast(ui.t(error?.code === "signOutUnavailable" ? "svpAccountSignOutBlocked" : "svpAccountSignOutFailed"), { type: "error" }),
        async act() {
          await request("/api/auth/signout", { accountId: id });
          window.SVPSettings.signedOut();
          location.reload();
        },
      });
    });
    const title = el("h2", "svp-menu-title", ui.t("svpSettingsChannels"));
    const list = el("div", "svp-account-channels", channelItems());
    list.dataset.svpAccountChannels = "";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", ui.t("svpSettingsChannels"));
    const switcher = menuItem("repeat-2", "svpAccountSwitch");
    bindGroup(switcher, () => own.layer, otherAccounts);
    const add = menuItem("user-plus", "svpAccountAdd", window.SVPPages.signin({ add: "1" }));
    add.addEventListener("click", () => { add.href = window.SVPPages.signin({ add: "1", continue: here() }); });
    panel.append(
      el("div", "svp-menu-identity", [face, text]),
      separator(),
      title,
      list,
      separator(),
      menuItem("settings", "svpAccountSettings", window.SVPPages.account()),
      switcher,
      add,
      signOut,
    );
    return { panel, onOpen: () => void loadChannels() };
  });

  function render() {
    loading.hidden = known;
    const shown = Boolean(account) && !dropped;
    signIn.hidden = !known || shown;
    accountButton.hidden = !shown;
    if (!shown) return accountMenu.close();
    fillFace(accountButton.querySelector(".svp-account-face"), accountName(), account.picture);
    accountButton.dataset.mxI18nLabel = "accountFor";
    accountButton.dataset.mxI18nName = accountName();
    ui.translate(accountButton);
  }

  async function checkSession() {
    if (checking) return;
    checking = true;
    try {
      const data = await request("/api/auth/session");
      if (data.sessionRevoked && !data.account) { // an invalid session looks the same as an account that can't be reached
        if (!data.testMode) window.SVPSettings.sessionInvalid();
        throw new Error("The session is invalid");
      }
      const next = data.account || null;
      failing = dropped = false;
      if (known && next?.id !== account?.id || !window.SVPSettings.reachable()) void window.SVPSettings.refresh(); // signed in or out in another tab
      const changed = !known || next?.id !== account?.id;
      account = next;
      others = Array.isArray(data.accounts) ? data.accounts.filter((one) => one?.id && one.id !== next?.id) : [];
      known = true;
      if (changed) notifications.setSignedIn(Boolean(account));
      else void notifications.refresh();
    } catch {
      known = true; // a failed check keeps the last confirmed account until someone goes to another page, or offers Sign in
      failing = true;
    } finally {
      checking = false;
      render();
    }
  }

  signIn.addEventListener("click", () => { signIn.href = window.SVPPages.signin({ continue: here() }); });
  setUpLauncher();
  const moved = () => {
    if (!failing) return;
    dropped = true;
    render();
    void checkSession(); // it comes back as soon as the account answers
  };
  document.addEventListener("svp-route-change", moved);
  window.addEventListener("popstate", moved);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void checkSession(); });
  window.addEventListener("online", checkSession);
  window.addEventListener("munetios-test-error-change", checkSession);
  window.addEventListener("pageshow", (event) => { if (event.persisted) void checkSession(); });
  void checkSession();
}
