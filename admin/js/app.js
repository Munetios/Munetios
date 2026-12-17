// Munetios Admin Console: shell, organization switcher, navigation, and routing (#/section/page/id).
import { setLanguage, t, translatePage } from "./i18n.js";
import { api, orgApi } from "./api.js";
import { h, icon, clear, loading, errorState, errorText, empty, button, select, breadcrumbs } from "./ui.js";
import { initPalette, openPalette } from "./palette.js";

const ORG_KEY = "munetios-admin-org";
const NAV = [
  { id: "home", icon: "space_dashboard", label: "nav_home", permission: "org.read" },
  { id: "directory", icon: "groups", label: "nav_directory", items: [
    ["users", "nav_users", "users.read"], ["groups", "nav_groups", "groups.read"], ["units", "nav_units", "ous.read"], ["departments", "nav_departments", "users.read"]] },
  { id: "apps", icon: "apps", label: "nav_apps", items: [
    ["list", "nav_munetiosApps", "apps.read"], ["access", "nav_appAccess", "apps.read"], ["policies", "nav_appPolicies", "apps.read"], ["settings", "nav_appSettings", "apps.read"]] },
  { id: "devices", icon: "devices", label: "nav_devices", items: [
    ["managed", "nav_managedDevices", "devices.read"], ["policies", "nav_devicePolicies", "devices.read"], ["browsers", "nav_browserManagement", "devices.read"]] },
  { id: "security", icon: "shield", label: "nav_security", items: [
    ["authentication", "nav_authentication", "security.read"], ["access", "nav_accessControls", "roles.read"], ["passwords", "nav_passwordPolicies", "security.read"],
    ["two-step", "nav_twoStep", "security.read"], ["sessions", "nav_sessions", "security.read"], ["alerts", "nav_alerts", "security.read"]] },
  { id: "data", icon: "database", label: "nav_data", items: [
    ["sharing", "nav_sharing", "apps.read"], ["retention", "nav_retention", "data.read"], ["storage", "nav_storage", "data.read"], ["exports", "nav_exports", "data.export"]] },
  { id: "reporting", icon: "monitoring", label: "nav_reporting", items: [
    ["audit", "nav_audit", "audit.read"], ["accounts", "nav_accountActivity", "reports.read"], ["apps", "nav_appUsage", "reports.read"], ["security", "nav_securityActivity", "reports.read"]] },
  { id: "education", icon: "school", label: "nav_education", education: true, items: [
    ["students", "nav_students", "users.read"], ["teachers", "nav_teachers", "users.read"], ["classrooms", "nav_classrooms", "education.read"],
    ["grades", "nav_gradeLevels", "education.read"], ["safety", "nav_studentSafety", "education.read"]] },
  { id: "webfilter", icon: "filter_alt", label: "nav_webfilter", education: true, items: [
    ["policies", "nav_filteringPolicies", "webfilter.manage"], ["scenes", "nav_scenes", "webfilter.manage"], ["free-time", "nav_freeTime", "webfilter.manage"],
    ["browsers", "nav_managedBrowsers", "webfilter.manage"], ["extension", "nav_extension", "webfilter.manage"]] },
  { id: "organization", icon: "domain", label: "nav_organization", items: [
    ["profile", "nav_profile", "org.read"], ["domains", "nav_domains", "domains.read"], ["branding", "nav_branding", "org.read"], ["roles", "nav_roles", "roles.read"], ["settings", "nav_settings", "org.read"]] },
  { id: "support", icon: "support", label: "nav_support", permission: "org.read" },
];
// Page modules, loaded on first visit.
const PAGES = {
  home: () => import("./pages/home.js"),
  directory: () => import("./pages/directory.js"),
  apps: () => import("./pages/apps.js"),
  devices: () => import("./pages/devices.js"),
  security: () => import("./pages/security.js"),
  data: () => import("./pages/data.js"),
  reporting: () => import("./pages/reporting.js"),
  education: () => import("./pages/education.js"),
  webfilter: () => import("./pages/webfilter.js"),
  organization: () => import("./pages/organization.js"),
  support: () => import("./pages/support.js"),
};

const main = document.getElementById("adMain");
const sidebar = document.getElementById("adSidebar");
const topbar = document.getElementById("adTopbar");
const menuButton = document.getElementById("adMenu");
const menuIcon = menuButton.querySelector(".mu-icon");
const scrim = document.getElementById("adScrim");
const orgSlot = document.getElementById("adOrgSwitcher");
const compactLayout = matchMedia("(max-width: 1080px)");
const ctx = {
  me: null, org: null, access: null, catalog: null,
  can(permission) { return Boolean(this.access && (this.access.isSuper || this.access.permissions.includes("*") || this.access.permissions.includes(permission))); },
  get isEducation() { return this.org?.type === "education"; },
  navigate(route) { location.hash = "#/" + route; },
  async reloadOrg() { await loadOrg(this.org.id); renderNav(); },
  title(text) { document.title = `${text} · ${t("appName")}`; },
};
window.MunetiosAdmin = ctx;

function storedOrg() { try { return localStorage.getItem(ORG_KEY) || ""; } catch { return ""; } }
function rememberOrg(id) { try { localStorage.setItem(ORG_KEY, id); } catch { /* this session only */ } }

async function loadOrg(orgId) {
  const data = await orgApi(orgId);
  ctx.org = data.organization;
  ctx.access = data.access;
  ctx.catalog = data.catalog;
  rememberOrg(orgId);
  applyBranding();
}
function applyBranding() {
  const brand = document.getElementById("adBrandOrg");
  brand.textContent = ctx.org?.name || "";
  brand.parentElement.title = brand.textContent;
  document.getElementById("adBrandLogo").src = ctx.org?.logo || "/munetios-logo-icon.png";
  const membership = ctx.me.organizations.find(org => org.id === ctx.org.id);
  if (membership) membership.name = ctx.org.name;
  const picker = orgSlot.querySelector("select");
  const option = picker && Array.from(picker.options).find(item => item.value === ctx.org.id);
  if (option && option.textContent !== ctx.org.name) {
    option.textContent = ctx.org.name;
    window.MunetiosUI.refreshSelect(picker);
  }
  const color = /^#[0-9a-f]{6}$/i.test(ctx.org?.brandColor || "") ? ctx.org.brandColor : "";
  document.documentElement.style.setProperty("--ad-org-accent", color || "var(--ad-accent)");
}

function routeParts() {
  const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
  try {
    const parts = raw.split("/").filter(Boolean).map(decodeURIComponent);
    return parts.length ? parts : ["home"];
  } catch { return ["home"]; }
}
function allowedItems(group) {
  if (group.education && !ctx.isEducation) return [];
  if (!group.items) return ctx.can(group.permission) ? [[group.id, group.label]] : [];
  return group.items.filter(([, , permission]) => ctx.can(permission));
}
function firstAllowed() {
  for (const group of NAV) {
    const items = allowedItems(group);
    if (items.length) return group.items ? `${group.id}/${items[0][0]}` : group.id;
  }
  return "home";
}

function renderNav() {
  const [section, page] = routeParts();
  const groups = [];
  for (const group of NAV) {
    const items = allowedItems(group);
    if (!items.length) continue;
    if (!group.items) {
      groups.push(h("a.ad-nav-link", { href: "#/" + group.id, "aria-current": section === group.id ? "page" : null }, icon(group.icon), h("span", t(group.label))));
      continue;
    }
    const open = section === group.id;
    const listId = "adNav-" + group.id;
    groups.push(h("div.ad-nav-group" + (open ? ".is-open" : ""),
      h("button.ad-nav-heading", { type: "button", "aria-expanded": String(open), "aria-controls": listId, onclick: event => {
        const wrap = event.currentTarget.parentElement;
        const expanded = !wrap.classList.contains("is-open");
        wrap.classList.toggle("is-open", expanded);
        event.currentTarget.setAttribute("aria-expanded", String(expanded));
      } }, icon(group.icon), h("span", t(group.label)), icon("expand_more", "ad-nav-chevron")),
      h("ul.ad-nav-list", { id: listId }, items.map(([id, label]) => h("li",
        h("a.ad-nav-link.ad-nav-sublink", { href: `#/${group.id}/${id}`, "aria-current": open && page === id ? "page" : null }, h("span", t(label))))))));
  }
  const theme = window.MunetiosUI?.theme?.get?.() || "system";
  clear(sidebar,
    h("nav.ad-nav", { "aria-label": t("adminNavigation") }, groups),
    h("div.ad-nav-footer",
      h("p.ad-nav-footer-label", { id: "adThemeLabel" }, t("appearance")),
      h("div.mu-segmented.ad-theme", { role: "group", "aria-labelledby": "adThemeLabel" }, ["system", "light", "dark"].map(value =>
        h("button", { type: "button", "aria-pressed": String(theme === value), onclick: event => {
          window.MunetiosUI?.theme?.set?.(value);
          for (const b of event.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === event.currentTarget));
        } }, t("theme_" + value))))));
}

function renderOrgSwitcher() {
  const admins = ctx.me.organizations.filter(org => org.admin && org.status === "active");
  if (admins.length < 2) { clear(orgSlot); orgSlot.hidden = true; return; }
  const picker = select(admins.map(org => [org.id, org.name]), ctx.org.id, { "aria-label": t("switchOrganization") });
  picker.addEventListener("change", async () => {
    if (picker.value === ctx.org.id) return;
    picker.disabled = true;
    window.MunetiosUI.refreshSelect(picker);
    ++routeToken;
    clear(main, loading());
    try {
      await loadOrg(picker.value);
      if (location.hash !== "#/home") location.hash = "#/home";
      else route();
    } catch (error) {
      picker.value = ctx.org.id;
      clear(main, errorState(errorText(error, "err_loadOrganization"), route));
    } finally {
      picker.disabled = false;
      window.MunetiosUI.refreshSelect(picker);
    }
  });
  clear(orgSlot, picker);
  orgSlot.hidden = false;
}

let routeToken = 0;
async function route() {
  if (!ctx.org) return;
  closeDrawer();
  window.MunetiosUI.closePicker();
  let [section, ...rest] = routeParts();
  const group = NAV.find(item => item.id === section);
  const allowed = group && allowedItems(group);
  if (!group || !allowed.length || (group.items && rest[0] && !allowed.some(([id]) => id === rest[0]))) {
    if (section !== "home" || !ctx.can("org.read")) { location.replace("#/" + firstAllowed()); return; }
  }
  if (group?.items && !rest[0]) { location.replace(`#/${section}/${allowed[0][0]}`); return; }
  renderNav();
  const token = ++routeToken;
  clear(main, loading());
  window.scrollTo(0, 0);
  try {
    const module = await PAGES[section]();
    if (token !== routeToken) return;
    const container = h("div.ad-page");
    clear(main, container);
    await module.render(container, ctx, rest);
    if (token !== routeToken) return;
    addBreadcrumbs(container, group, rest);
    const heading = container.querySelector("h1");
    if (heading && document.activeElement !== heading && !main.contains(document.activeElement)) heading.focus({ preventScroll: true });
  } catch (error) {
    if (token !== routeToken) return;
    console.error("Admin page failed", error);
    clear(main, errorState(errorText(error, "err_loadPage"), route));
  }
}

// Section › page (› item, on detail pages such as one person or group).
function addBreadcrumbs(container, group, rest) {
  if (!group?.items || !rest[0]) return;
  const item = group.items.find(([id]) => id === rest[0]);
  if (!item) return;
  const trail = [[t(group.label), `#/${group.id}/${allowedItems(group)[0][0]}`], [t(item[1]), `#/${group.id}/${item[0]}`]];
  const heading = container.querySelector("h1");
  if (rest[1] && heading) trail.push([heading.textContent]);
  const header = container.querySelector(".ad-page-header") || container.firstElementChild;
  header?.before(breadcrumbs(trail));
}

// What the command palette can open: every page the administrator may use, and the quick actions they're allowed.
function palettePages() {
  const pages = [];
  for (const group of NAV) {
    for (const [id, label] of allowedItems(group)) {
      pages.push(group.items
        ? { icon: group.icon, label: t(label), hint: t(group.label), href: `#/${group.id}/${id}` }
        : { icon: group.icon, label: t(group.label), hint: "", href: `#/${group.id}` });
    }
  }
  return pages;
}
function paletteActions() {
  return [
    ctx.can("users.create") && { icon: "person_add", label: t("quick_addUser"), href: "#/directory/users?add=1" },
    ctx.can("users.create") && { icon: "forward_to_inbox", label: t("quick_invite"), href: "#/directory/users?invite=1" },
    ctx.can("users.create") && { icon: "upload_file", label: t("importCsv"), href: "#/directory/users?import=1" },
    ctx.can("groups.manage") && { icon: "group_add", label: t("quick_createGroup"), href: "#/directory/groups?add=1" },
    ctx.can("devices.manage") && { icon: "add_to_queue", label: t("addDevice"), href: "#/devices/managed?add=1" },
    ctx.can("domains.manage") && { icon: "language", label: t("quick_addDomain"), href: "#/organization/domains?add=1" },
    ctx.can("audit.read") && { icon: "history", label: t("quick_audit"), href: "#/reporting/audit" },
  ].filter(Boolean);
}

function setDrawerOpen(open) {
  document.body.classList.toggle("ad-drawer-open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  menuIcon.textContent = open ? "close" : "menu";
  sidebar.inert = !open && compactLayout.matches;
  main.inert = open;
  for (const control of topbar.children) {
    if (control !== menuButton) control.inert = open;
  }
}
function openDrawer() {
  topbar.querySelector('.mu-account-trigger[aria-expanded="true"]')?.click();
  const picker = orgSlot.querySelector("select");
  if (picker) window.MunetiosUI.refreshSelect(picker);
  setDrawerOpen(true);
  (sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector("a, button"))?.focus();
}
function closeDrawer(restoreFocus = false) {
  const wasOpen = document.body.classList.contains("ad-drawer-open");
  setDrawerOpen(false);
  if (wasOpen && restoreFocus) menuButton.focus();
}
new ResizeObserver(() => {
  const height = Math.ceil(topbar.getBoundingClientRect().height);
  document.body.style.setProperty("--ad-topbar-height", `${height}px`);
}).observe(topbar);
menuButton.addEventListener("click", () => (document.body.classList.contains("ad-drawer-open") ? closeDrawer(true) : openDrawer()));
scrim.addEventListener("click", () => closeDrawer(true));
sidebar.addEventListener("click", event => {
  const link = event.target.closest("a[href]");
  if (link?.hash === location.hash) closeDrawer(true);
});
compactLayout.addEventListener("change", () => closeDrawer());
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.body.classList.contains("ad-drawer-open")) closeDrawer(true);
});
document.querySelector(".mu-skip-link").addEventListener("click", event => {
  event.preventDefault();
  closeDrawer();
  main.focus();
});

// Signed-in account without an organization to administer: explain, and offer to create one.
function renderNoOrganizations() {
  sidebar.hidden = true;
  const memberships = ctx.me.organizations;
  clear(main, h("div.ad-page.ad-page-narrow",
    h("h1.mu-h-display.ad-title", { tabindex: "-1" }, t("noAdminTitle")),
    h("p.mu-muted.ad-subtitle", ctx.me.managed ? t("noAdminManaged") : t("noAdminBody")),
    memberships.length ? h("section.mu-card.ad-section", h("h2.mu-h-title.ad-section-title", t("yourOrganizations")),
      h("ul.ad-plain-list", memberships.map(org => h("li.ad-row", icon(org.type === "education" ? "school" : "business_center"), h("span", org.name), h("span.mu-muted", t("member_" + org.kind)))))) : null,
    ctx.me.managed ? null : empty("add_business", t("createOrganizationPrompt"), h("a.mu-btn.mu-btn-primary", { href: "/admin/new" }, icon("add"), h("span", t("createOrganization"))))));
  main.querySelector("h1").focus();
}

async function start() {
  await setLanguage();
  translatePage();
  document.title = t("appName");
  try {
    ctx.me = await api("/me");
  } catch (error) {
    if (error.status === 401) { location.replace("/signin?continue=" + encodeURIComponent("/admin/" + location.hash)); return; }
    clear(main, errorState(errorText(error, "err_loadOrganization"), () => location.reload()));
    return;
  }
  document.getElementById("adActions").hidden = false;
  const params = new URLSearchParams(location.search);
  const admins = ctx.me.organizations.filter(org => org.admin && org.status === "active");
  if (!admins.length) { renderNoOrganizations(); return; }
  const wanted = [params.get("org"), storedOrg()].find(id => id && admins.some(org => org.id === id)) || admins[0].id;
  try {
    await loadOrg(wanted);
  } catch (error) {
    clear(main, errorState(errorText(error, "err_loadOrganization"), () => location.reload()));
    return;
  }
  if (params.has("org")) history.replaceState(null, "", "/admin/" + location.hash);
  sidebar.hidden = menuButton.hidden = false;
  renderOrgSwitcher();
  initPalette(ctx, { pages: palettePages, actions: paletteActions });
  const searchButton = document.getElementById("adSearch");
  searchButton.hidden = false;
  searchButton.addEventListener("click", openPalette);
  window.addEventListener("hashchange", route);
  route();
}
start();
