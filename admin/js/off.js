// Shown instead of an app's page (Munetios Search, Munetios Meet, SuperVidPlayer) when the signed-in account is managed by an
// organization that turned the app off, requires 2-Step Verification first, or suspended the account. The server
// sends people here; this page asks the server again and goes back to the app as soon as it's allowed.
import { t } from "./i18n.js";
import { api } from "./api.js";
import { h, icon, notice, errorText } from "./ui.js";
import { boot, show } from "./onboard.js";

const APPS = {
  search: { name: "pf_apps_search", icon: "search", target: () => "/" },
  supervidplayer: { name: "pf_apps_supervidplayer", icon: "smart_display", target: () => (location.hostname.endsWith("munetios.com") ? "https://supervidplayer.net/" : "/supervidplayer/") },
  meet: { name: "pf_apps_meet", icon: "videocam", target: () => (location.hostname.endsWith("munetios.com") ? "https://meet.munetios.com/" : "/meet/") },
};

// Stops a back-and-forth if the app's server and this page briefly disagree (each keeps a short policy cache).
function bounced(app) {
  const key = "munetiosOffBounce:" + app;
  try {
    const recent = JSON.parse(sessionStorage.getItem(key) || "[]").filter(time => Date.now() - time < 60000);
    recent.push(Date.now());
    sessionStorage.setItem(key, JSON.stringify(recent));
    return recent.length > 3;
  } catch { return false; }
}

async function start() {
  const id = new URLSearchParams(location.search).get("app");
  const app = APPS[id] ? id : "search";
  const { name, target } = APPS[app];
  const root = await boot(name);
  const appName = t(name);
  const actions = h("div.ad-inline-actions",
    h("a.mu-btn.mu-btn-primary", { href: "/account/" }, icon("manage_accounts"), h("span", t("yourAccount"))),
    h("a.mu-btn", { href: location.pathname + location.search }, icon("refresh"), h("span", t("tryAgain"))));
  try {
    await api(`/access/check?app=${app}`);
    if (!bounced(app)) { location.replace(target()); return; }
    show(root, h("h1.mu-h-display.ad-title", appName), notice(t("err_policyChanged"), { tone: "warning" }), actions);
  } catch (error) {
    if (error.code === "signedOut" && !bounced(app)) { location.replace(target()); return; }
    const icons = h("div.ad-off-icon", icon(APPS[app].icon));
    if (error.code === "appDisabledByOrganization") {
      show(root, icons, h("h1.mu-h-display.ad-title", t("offTitle", { app: appName })), h("p", t("offBody", { app: appName })), actions);
    } else if (error.code === "twoStepRequired") {
      show(root, icons, h("h1.mu-h-display.ad-title", t("err_twoStepRequired")), h("p", t("offTwoStepBody", { app: appName })), actions);
    } else if (error.code === "accountSuspended") {
      show(root, icons, h("h1.mu-h-display.ad-title", t("err_accountSuspended")), h("p", t("offSuspendedBody")), actions);
    } else {
      show(root, icons, h("h1.mu-h-display.ad-title", appName), notice(errorText(error), { tone: "warning" }), actions);
    }
  }
}

start();
