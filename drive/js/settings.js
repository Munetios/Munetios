// Settings and the appearance studio. Controls are generated from the shared schema (drive-schema.js),
// apply instantly, and save to the Munetios account (Settings follow the account to every device).
import { state, emit, on } from "./state.js";
import { get } from "./api.js";
import { t, formatBytes, formatTime, localeList } from "./i18n.js";
import { el, icon, iconButton, button, dialog, select, switchControl, slider, colorField, settingRow, segmented, toast, errorToast, confirmDialog, promptDialog, downloadBlob, pickFiles, alertBox, emptyState } from "./ui.js";
import { savePreference, resetPreference, replacePreferences, saveExtra } from "./customize.js";
import { clearHistory } from "./search.js";
import * as Offline from "./offline.js";
import * as Vault from "./vault.js";

const Schema = window.MunetiosDriveSchema;
const label = path => t("pref_" + path.replace(/\./g, "_"));
const optionLabel = value => t("opt_" + String(value));
const value = path => Schema.getPath(state.prefs, path);
let handlers = {};
export function setHandlers(next) { handlers = { ...handlers, ...next }; }

export const SECTIONS = [
    ["general", "tune"], ["appearance", "palette"], ["notifications", "notifications"], ["privacy", "shield_lock"], ["offline", "offline_pin"],
    ["storage", "cloud"], ["sharing", "group"], ["uploads", "swap_vert"], ["language", "translate"], ["accessibility", "accessibility_new"],
    ["shortcuts", "keyboard"], ["apps", "apps"],
];

/* ---------------------------------------------------------------- generated controls */
function resetButton(path, after) {
    return iconButton("restart_alt", t("resetSetting"), () => { resetPreference(path); after?.(); }, { class: "mu-icon-btn mu-icon-btn-sm drive-reset" });
}
const numberFormat = path => path.includes("alpha") || path.includes("opacity") || path.includes("brightness") ? v => Number(v).toFixed(2)
    : path.includes("saturation") ? v => v + "%" : path.includes("blur") ? v => v + " px" : path.includes("Size") || path.endsWith("Width") || path.includes("size") ? v => v + " px"
    : path.includes("letterSpacing") ? v => v + " em" : path.includes("Minutes") ? v => t("minutesCount", { count: v }) : path.includes("Days") ? v => (v ? t("daysCount", { count: v }) : t("never")) : v => String(v);

export function control(path, rerender) {
    const rule = Schema.SCHEMA[path];
    const current = value(path);
    const set = next => savePreference(path, next);
    switch (rule.type) {
        case "bool": return settingRow(label(path), t("prefHelp_" + path.replace(/\./g, "_")) === "prefHelp_" + path.replace(/\./g, "_") ? null : t("prefHelp_" + path.replace(/\./g, "_")), switchControl(label(path), current, set));
        case "number": return el("div", { class: "drive-slider-row" }, el("div", { class: "drive-grow" }, slider(label(path), rule, current, set, numberFormat(path))), resetButton(path, rerender));
        case "enum":
            if (rule.values.length <= 3 && path !== "uploads.chunkSizeMB") return settingRow(label(path), null, segmented(label(path), rule.values.map(v => ({ value: v, label: optionLabel(v) })), current, set));
            return settingRow(label(path), null, select(label(path), rule.values.map(v => ({ value: v, label: path === "uploads.chunkSizeMB" ? `${v} MB` : optionLabel(v) })), current, set));
        case "color": return settingRow(label(path), null, el("div", { class: "drive-color-control" }, colorField(label(path), current.toUpperCase(), next => { if (next) set(next.toLowerCase()); }), resetButton(path, rerender)));
        case "locale": return settingRow(label(path), null, select(label(path), [{ value: "system", label: optionLabel("system") }, ...localeList().map(item => ({ value: item.code, label: item.name }))], current, next => { set(next); try { localStorage.setItem("munetiosLanguage", next === "system" ? "" : next); } catch { /* blocked */ } rerender?.(); }));
        case "font": {
            const choices = Schema.FONT_CHOICES.map(font => ({ value: font, label: font === "Munetios UI v4 Font" ? `${font} (${t("default")})` : font }));
            if (current.startsWith("local:")) choices.push({ value: current, label: current.slice(6) });
            choices.push({ value: "__local", label: t("installedFont") });
            return settingRow(label(path), null, select(label(path), choices, current, async next => {
                if (next !== "__local") return set(next);
                const name = await promptDialog({ title: t("installedFont"), label: t("fontName"), iconName: "font_download", help: t("installedFontHelp") });
                if (name) set("local:" + name.trim());
                rerender?.();
            }));
        }
        case "list": {
            const wrap = el("div", { class: "drive-chip-list", role: "group", "aria-label": label(path) });
            for (const option of rule.of) {
                const on = current.includes(option);
                wrap.append(el("button", { type: "button", class: "mu-chip" + (on ? " is-active" : ""), "aria-pressed": String(on), onclick: () => { set(on ? current.filter(entry => entry !== option) : [...current, option]); rerender?.(); } }, path === "layout.navHidden" ? t("nav_" + option) : option));
            }
            return el("div", { class: "drive-setting-block" }, el("span", { class: "mu-row-title", text: label(path) }), wrap);
        }
        case "order": {
            const listNode = el("ol", { class: "drive-order-list" });
            current.forEach((entry, index) => listNode.append(el("li", {}, el("span", { text: t("nav_" + entry) }),
                iconButton("arrow_upward", t("moveUp"), () => { const next = [...current]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; set(next); rerender?.(); }, { class: "mu-icon-btn mu-icon-btn-sm", disabled: index === 0 || undefined }),
                iconButton("arrow_downward", t("moveDown"), () => { const next = [...current]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; set(next); rerender?.(); }, { class: "mu-icon-btn mu-icon-btn-sm", disabled: index === current.length - 1 || undefined }))));
            return el("div", { class: "drive-setting-block" }, el("span", { class: "mu-row-title", text: label(path) }), listNode, resetButton(path, rerender));
        }
        case "driveFile": {
            const nameNode = el("span", { class: "mu-muted", text: current ? t("loading") : t("none") });
            if (current) get(`/items/${current}`).then(data => { nameNode.textContent = data.item.name; }).catch(() => { nameNode.textContent = t("none"); });
            return settingRow(label(path), null, el("div", { class: "drive-color-control" }, nameNode,
                button(t("chooseFromDrive"), async () => { const id = await pickImage(); if (id) { set(id); savePreference("appearance.background.type", "image"); rerender?.(); } }, { iconName: "image" }),
                current ? iconButton("close", t("clear"), () => { set(""); rerender?.(); }, { class: "mu-icon-btn mu-icon-btn-sm" }) : null));
        }
        case "shortcuts": return shortcutsEditor(rerender);
        default: return null;
    }
}
const group = (title, paths, rerender) => el("section", { class: "drive-settings-group" }, el("h3", { class: "mu-section-label", text: title }), paths.map(path => control(path, rerender)));

// Picks an image from Drive for the background.
function pickImage() {
    return new Promise(async resolve => {
        let done = false;
        const finish = id => { if (!done) { done = true; resolve(id); d.close(); } };
        const grid = el("div", { class: "drive-image-grid" }, el("span", { class: "mu-skeleton drive-skeleton-block" }));
        const d = dialog({ title: t("chooseFromDrive"), iconName: "image", size: "mu-dialog-lg", content: [grid], onClose: () => { if (!done) { done = true; resolve(null); } }, actions: [button(t("cancel"), () => d.close())] });
        try {
            const { items } = await get("/search?type=image&owner=me&limit=200");
            const images = items.filter(item => item.kind === "file" && !item.locked && /^(png|jpe?g|webp|gif|avif)$/.test(item.ext));
            grid.replaceChildren(...(images.length ? images.map(item => el("button", { type: "button", class: "drive-image-choice", "aria-label": item.name, onclick: () => finish(item.id) },
                item.thumbnail ? el("img", { src: item.thumbnail, alt: "" }) : icon("image"), el("span", { text: item.name }))) : [emptyState("image", t("noImages"), t("noImagesDetail"))]));
        } catch (error) { errorToast("errLoad", error); }
    });
}

function shortcutsEditor(rerender) {
    const map = value("shortcuts.map");
    const rows = Object.keys(map).map(action => {
        const key = el("button", { type: "button", class: "mu-btn drive-key-record", "aria-label": t("changeShortcutFor", { action: t("shortcut_" + action) }) }, map[action] || t("off"));
        key.addEventListener("click", () => {
            key.textContent = t("pressKeys");
            const listener = event => {
                event.preventDefault(); event.stopPropagation();
                if (event.key === "Escape") { cleanup(); key.textContent = map[action] || t("off"); return; }
                if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
                const parts = [];
                if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
                if (event.altKey) parts.push("Alt");
                const k = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
                if (event.shiftKey && k.length === 1 && /[A-Z]/.test(k)) parts.push("Shift");
                parts.push(k === "?" ? "?" : k);
                const combo = parts.join("+");
                const conflict = Object.keys(map).find(other => other !== action && map[other] && map[other].toLowerCase() === combo.toLowerCase());
                cleanup();
                if (conflict) { toast(t("shortcutConflict", { action: t("shortcut_" + conflict) }), "error"); key.textContent = map[action] || t("off"); return; }
                savePreference("shortcuts.map", { ...map, [action]: combo });
                rerender?.();
            };
            const cleanup = () => document.removeEventListener("keydown", listener, true);
            document.addEventListener("keydown", listener, true);
        });
        return settingRow(t("shortcut_" + action), null, el("div", { class: "drive-color-control" }, key, iconButton("block", t("turnOffShortcut"), () => { savePreference("shortcuts.map", { ...map, [action]: "" }); rerender?.(); }, { class: "mu-icon-btn mu-icon-btn-sm" })));
    });
    return el("div", { class: "drive-settings-group" }, rows, button(t("resetShortcuts"), () => { resetPreference("shortcuts.map"); rerender?.(); }, { iconName: "restart_alt" }));
}

/* ---------------------------------------------------------------- appearance (shared by Settings and the studio) */
function appearance(rerender) {
    const p = state.prefs.appearance;
    const themes = Array.isArray(state.prefsRaw.themes) ? state.prefsRaw.themes : [];
    return [
        group(t("theme"), ["appearance.mode", "appearance.accent", "appearance.accentGradient", ...(p.accentGradient ? ["appearance.accent2", "appearance.gradientAngle"] : []), "appearance.folderColor", "appearance.highContrast"], rerender),
        group(t("palette"), ["appearance.customPalette", ...(p.customPalette ? ["appearance.palette.background", "appearance.palette.surface", "appearance.palette.text", "appearance.palette.muted"] : [])], rerender),
        group(t("background"), ["appearance.background.type", ...(p.background.type === "color" ? ["appearance.background.color"] : p.background.type === "gradient" ? ["appearance.background.from", "appearance.background.to", "appearance.background.angle"] : p.background.type === "image" ? ["appearance.background.image", "appearance.background.position", "appearance.background.size"] : []), ...(p.background.type !== "default" ? ["appearance.background.brightness", "appearance.background.opacity"] : [])], rerender),
        group(t("liquidGlass"), ["appearance.glass.alpha", "appearance.glass.blur", "appearance.glass.saturation", "appearance.glass.brightness", "appearance.border.color", "appearance.border.opacity", "appearance.shadow", "appearance.radius", "appearance.hover", "appearance.animationSpeed"], rerender),
        group(t("typography"), ["typography.uiFont", "typography.size", "typography.weight", "typography.width", "typography.roundness", "typography.letterSpacing", "typography.lineHeight", "typography.stylisticSets"], rerender),
        group(t("layoutSection"), ["layout.defaultView", "layout.gridSize", "layout.iconSize", "layout.density", "layout.sidebarWidth", "layout.sidebarPosition", "layout.sidebarCollapsed", "layout.showThumbnails", "layout.showStorageMeter", "layout.navOrder", "layout.navHidden"], rerender),
        el("section", { class: "drive-settings-group" }, el("h3", { class: "mu-section-label", text: t("themes") }),
            el("div", { class: "drive-theme-list" }, themes.map((theme, index) => el("div", { class: "drive-theme mu-card" }, el("span", { text: theme.name }),
                button(t("apply"), () => { replacePreferences({ ...state.prefsRaw, ...theme.data }); rerender?.(); }),
                iconButton("delete", t("deleteTheme"), () => { saveExtra("themes", themes.filter((_, i) => i !== index)); rerender?.(); }, { class: "mu-icon-btn mu-icon-btn-sm" })))),
            el("div", { class: "drive-button-row" },
                button(t("saveTheme"), async () => {
                    const name = await promptDialog({ title: t("saveTheme"), label: t("themeName"), value: t("myTheme"), iconName: "palette" });
                    if (!name) return;
                    saveExtra("themes", [...themes, { name, data: Schema.sanitize(state.prefsRaw, Schema.THEME_PREFIXES) }]);
                    rerender?.();
                }, { iconName: "bookmark_add" }),
                button(t("exportTheme"), () => downloadBlob(new Blob([JSON.stringify({ name: "Munetios Drive theme", app: "munetios-drive", data: Schema.sanitize(state.prefsRaw, Schema.THEME_PREFIXES) }, null, 2)], { type: "application/json" }), "munetios-drive-theme.json"), { iconName: "download" }),
                button(t("importTheme"), async () => {
                    const [file] = await pickFiles({ accept: ".json,application/json", multiple: false });
                    if (!file) return;
                    try {
                        const parsed = JSON.parse(await file.text());
                        const data = Schema.sanitize(parsed.data || parsed, Schema.THEME_PREFIXES);
                        if (!Object.keys(data).length) throw new Error("empty");
                        replacePreferences({ ...state.prefsRaw, ...data });
                        toast(t("themeImported"), "success");
                        rerender?.();
                    } catch { toast(t("errThemeImport"), "error"); }
                }, { iconName: "upload" }),
                button(t("resetAppearance"), async () => {
                    if (!(await confirmDialog({ title: t("resetAppearance"), message: t("resetAppearanceBody"), confirm: t("reset") }))) return;
                    const next = { ...state.prefsRaw };
                    delete next.appearance; delete next.typography; delete next.layout;
                    replacePreferences(next);
                    rerender?.();
                }, { iconName: "restart_alt" }))),
    ];
}
// Customize button: the appearance studio as a dialog, so changes preview live on Drive behind it.
export function openStudio() {
    const body = el("div", { class: "drive-studio" });
    const render = () => { const top = body.scrollTop; body.replaceChildren(...appearance(render)); body.scrollTop = top; };
    render();
    dialog({ title: t("customizeDrive"), iconName: "palette", size: "mu-dialog-lg", className: "drive-studio-dialog", content: [body] });
}

/* ---------------------------------------------------------------- Settings page */
export async function show(section = "general") {
    const sections = state.guest ? SECTIONS.filter(([key]) => !["notifications", "offline", "sharing", "apps"].includes(key)) : SECTIONS;
    if (!sections.some(([key]) => key === section)) section = "general";
    const view = document.getElementById("driveView");
    const nav = el("nav", { class: "drive-settings-nav mu-nav", "aria-label": t("settingsSections") },
        sections.map(([key, iconName]) => el("a", { class: "mu-nav-item" + (key === section ? " is-active" : ""), href: `#/settings/${key}`, "aria-current": key === section ? "page" : undefined }, icon(iconName), el("span", { text: t("settings_" + key) }))));
    const content = el("div", { class: "drive-settings-content" });
    view.replaceChildren(el("div", { class: "drive-settings mu-scroll" }, el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: t("settings") }), el("div", { class: "drive-settings-layout" }, nav, content)));
    const render = async () => {
        const top = content.parentElement.parentElement.scrollTop;
        content.replaceChildren(el("h2", { class: "mu-h-section", text: t("settings_" + section) }), ...(await sectionContent(section, render)));
        content.parentElement.parentElement.scrollTop = top;
    };
    await render();
}

async function sectionContent(section, rerender) {
    switch (section) {
        case "general": return [group(t("settings_general"), ["general.startPage", "general.openFiles", "general.confirmTrash", "general.sort", "general.sortDir", "layout.defaultView", "layout.foldersFirst", "layout.showDetails"], rerender)];
        case "appearance": return appearance(rerender);
        case "notifications": return [
            group(t("inApp"), ["notifications.shares", "notifications.comments", "notifications.uploads"], rerender),
            settingRow(label("notifications.desktop"), t("desktopNotificationsHelp"), switchControl(label("notifications.desktop"), value("notifications.desktop"), async on => {
                if (on && "Notification" in window && Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") { toast(t("errNotificationPermission"), "error"); rerender(); return; }
                savePreference("notifications.desktop", on);
            })),
        ];
        case "privacy": return state.guest ? [
            group(t("privacySection"), ["privacy.recordViews", "privacy.searchHistory"], rerender),
            button(t("clearSearchHistory"), () => { clearHistory(); toast(t("searchHistoryCleared"), "success"); }, { iconName: "history_toggle_off" }),
        ] : privacy(rerender);
        case "offline": return offline(rerender);
        case "storage": {
            const usage = state.usage || { used: 0, quota: 50e9, reserved: 0 };
            return [el("div", { class: "mu-card drive-settings-card" }, el("p", { text: t("usedOf", { used: formatBytes(usage.used), total: formatBytes(usage.quota), percent: Math.round((usage.used / usage.quota) * 1000) / 10 }) }),
                state.guest ? null : el("p", { class: "mu-muted", text: t("storageNote") }), el("a", { class: "mu-btn mu-btn-primary", href: "#/storage" }, icon("cloud"), t("manageStorage"))),
                el("section", { class: "drive-settings-group" }, el("h3", { class: "mu-section-label", text: t("trash") }), el("p", { class: "mu-muted drive-dialog-text", text: t("trashRetention") }), el("a", { class: "mu-btn", href: "#/trash" }, icon("delete"), t("openTrash")))];
        }
        case "sharing": return [group(t("settings_sharing"), ["sharing.defaultLinkRole", "sharing.defaultLinkDays", "sharing.defaultLinkDownload", "sharing.notifyPeople"], rerender), el("p", { class: "mu-muted drive-dialog-text", text: t("sharingNote") })];
        case "uploads": return state.guest ? [group(t("settings_uploads"), ["uploads.duplicates"], rerender)] :
            [group(t("settings_uploads"), ["uploads.concurrency", "uploads.chunkSizeMB", "uploads.duplicates", "uploads.detectDuplicates", "uploads.thumbnails", "uploads.preserveModified"], rerender), el("p", { class: "mu-muted drive-dialog-text", text: t("uploadsNote") })];
        case "language": return [group(t("settings_language"), ["language.locale", "language.timeFormat"], rerender), el("p", { class: "mu-muted drive-dialog-text", text: t("timePreview", { time: formatTime(Date.now()) }) })];
        case "accessibility": return [group(t("settings_accessibility"), ["accessibility.reduceMotion", "accessibility.focusRing", "accessibility.underlineLinks", "accessibility.announceProgress", "appearance.highContrast", "typography.size"], rerender)];
        case "shortcuts": return [settingRow(label("shortcuts.enabled"), t("shortcutsHelp"), switchControl(label("shortcuts.enabled"), value("shortcuts.enabled"), on => savePreference("shortcuts.enabled", on))), control("shortcuts.map", rerender)];
        case "apps": return apps(rerender);
        default: return [];
    }
}

async function privacy(rerender) {
    let hasVault = false;
    try { hasVault = await Vault.hasVault(); } catch { /* offline */ }
    return [
        el("section", { class: "drive-settings-group" }, el("h3", { class: "mu-section-label", text: t("encryption") }),
            alertBox("info", "shield", t("encryptedAtRestTitle"), t("encryptedAtRestBody")),
            alertBox("success", "lock", t("lockedFilesTitle"), t("lockedFilesBody")),
            el("div", { class: "drive-button-row" },
                !hasVault ? button(t("setUpLockedFiles"), async () => { await handlers.unlockVault?.(); rerender(); }, { iconName: "lock", primary: true }) : null,
                hasVault && !Vault.unlocked() ? button(t("unlock"), async () => { await handlers.unlockVault?.(); rerender(); }, { iconName: "lock_open" }) : null,
                hasVault && Vault.unlocked() ? button(t("lockNow"), () => { Vault.lock(); toast(t("vaultLocked"), "success"); rerender(); }, { iconName: "lock" }) : null,
                hasVault ? button(t("changePassphrase"), () => changePassphrase(), { iconName: "password" }) : null)),
        group(t("privacySection"), ["privacy.recordViews", "privacy.searchHistory", "privacy.lockTimeoutMinutes"], rerender),
        el("div", { class: "drive-button-row" },
            button(t("clearSearchHistory"), () => { clearHistory(); saveExtra("recentSearches", []); toast(t("searchHistoryCleared"), "success"); }, { iconName: "history_toggle_off" }),
            el("a", { class: "mu-btn", href: "/account/" }, icon("manage_accounts"), t("manageAccount"))),
        el("p", { class: "mu-muted drive-dialog-text", text: t("privacyNote") }),
    ];
}
function changePassphrase() {
    const current = el("input", { class: "mu-input", type: "password", autocomplete: "current-password" });
    const next = el("input", { class: "mu-input", type: "password", autocomplete: "new-password" });
    const confirmField = el("input", { class: "mu-input", type: "password", autocomplete: "new-password" });
    const d = dialog({
        title: t("changePassphrase"), iconName: "password", size: "mu-dialog-md",
        content: [el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("currentPassphrase") }), current),
            el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("newPassphrase") }), next),
            el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("confirmPassphrase") }), confirmField)],
        actions: [button(t("cancel"), () => d.close()), button(t("save"), async () => {
            if (next.value.length < 8) { toast(t("errPassphraseShort"), "error"); return; }
            if (next.value !== confirmField.value) { toast(t("errPassphraseMatch"), "error"); return; }
            try { await Vault.changePassphrase(current.value, next.value); d.close(); toast(t("passphraseChanged"), "success"); }
            catch (error) { toast(error.message === "wrongPassphrase" ? t("errWrongPassphrase") : t("errVault"), "error"); }
        }, { primary: true })],
    });
}
async function offline(rerender) {
    const files = await Offline.listOffline();
    const usage = await Offline.offlineUsage();
    const pending = await Offline.pendingCount();
    return [
        window.MunetiosOrgPolicies?.allowed("drive", "offlineFiles") === false ? null : group(t("settings_offline"), ["offline.enabled", "offline.metadata"], rerender),
        el("p", { class: "mu-muted drive-dialog-text", text: t("offlineUsage", { count: usage.count, size: formatBytes(usage.bytes) }) }),
        pending ? alertBox("warning", "sync", t("pendingChanges", { count: pending }), t("pendingChangesDetail"), [button(t("syncNow"), async () => { await Offline.flush(); rerender(); })]) : null,
        el("ul", { class: "drive-offline-list" }, files.map(entry => el("li", {}, icon("offline_pin", true), el("span", { text: entry.item?.name || entry.id }), el("span", { class: "mu-muted", text: formatBytes(entry.blob?.size || 0) }),
            iconButton("delete", t("removeOfflineCopy"), async () => { await Offline.removeOffline(entry.id); rerender(); }, { class: "mu-icon-btn mu-icon-btn-sm" })))),
        files.length ? button(t("removeAllOffline"), async () => {
            if (!(await confirmDialog({ title: t("removeAllOffline"), message: t("removeAllOfflineBody"), confirm: t("remove"), danger: true }))) return;
            for (const entry of files) await Offline.removeOffline(entry.id);
            rerender();
        }, { iconName: "delete_sweep", danger: true }) : null,
    ];
}
function apps(rerender) {
    const app = (key, name, iconName, description, href) => el("div", { class: "drive-app-row mu-card" }, el("span", { class: "mu-icon-circle" }, icon(iconName)),
        el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: name }), el("span", { class: "mu-row-subtitle", text: description })),
        el("a", { class: "mu-icon-btn", href, target: "_blank", rel: "noopener", "aria-label": t("openApp", { app: name }) }, icon("open_in_new")),
        key ? switchControl(name, value("apps." + key), on => { savePreference("apps." + key, on); rerender(); }) : null);
    return [
        el("p", { class: "mu-muted drive-dialog-text", text: t("appsIntro") }),
        app(null, "Munetios Accounts", "account_circle", t("appAccounts", { email: state.account?.email || "" }), "/account/"),
        app("omniwrite", "Munetios OmniWrite", "edit_document", t("appOmniwrite"), "/omniwrite/"),
        app("sheets", "Munetios Sheets", "table_chart", t("appSheets"), "/omniwrite/#/sheets"),
        app("supanotes", "Munetios SupaNotes", "sticky_note_2", t("appSupanotes"), "/supanotes/"),
        app("photos", "Munetios Photos", "photo_library", t("appPhotos"), "/photos/"),
        app("mail", "Munetios Mail", "mail", t("appMail"), "/mail/"),
        el("p", { class: "mu-muted drive-dialog-text", text: t("officeNote") }),
    ];
}
on("vaultChanged", () => { if (state.route.name === "settings") emit("rerenderSettings"); });
