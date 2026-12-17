// Applies Drive preferences instantly through CSS variables and body attributes, and saves them to the
// Munetios account so they follow it across devices. Same model as Munetios Mail's customization,
// with Drive's own settings (background images come from the person's Drive).
import { state, emit } from "./state.js";
import { put, ApiError, contentUrl } from "./api.js";
import { toast, debounce } from "./ui.js";
import { t, setLanguage } from "./i18n.js";
import { localBlob } from "./guest.js";

// Organization policy (managed accounts): offline files can be turned off. The person's preference stays saved;
// the organization's setting wins while it applies.
const organizationPrefs = prefs => {
    if (prefs?.offline && window.MunetiosOrgPolicies?.allowed("drive", "offlineFiles") === false) prefs.offline.enabled = false;
    return prefs;
};

const Schema = window.MunetiosDriveSchema;
const root = document.documentElement;
const UI = window.MunetiosUI;

const hexToRgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
const rgba = (hex, alpha) => `rgba(${hexToRgb(hex).join(", ")}, ${alpha})`;
const mix = (a, b, amount) => { const [x, y] = [hexToRgb(a), hexToRgb(b)]; return "#" + x.map((value, i) => Math.round(value + (y[i] - value) * amount).toString(16).padStart(2, "0")).join(""); };
const luminance = hex => { const [r, g, b] = hexToRgb(hex).map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

function fontStack(value) {
    if (!value || value === "Munetios UI v4 Font") return "'Munetios UI v4 Font', system-ui, sans-serif";
    if (value.startsWith("local:")) return `"${value.slice(6).replace(/"/g, "")}", 'Munetios UI v4 Font', system-ui, sans-serif`;
    return /^(serif|sans-serif|monospace|system-ui)$/.test(value) ? `${value}, 'Munetios UI v4 Font'` : `"${value}", 'Munetios UI v4 Font', system-ui, sans-serif`;
}

let backgroundUrl = null, backgroundId = null;
async function applyBackground(background) {
    const set = (name, value) => root.style.setProperty(name, value);
    const layer = document.querySelector(".drive-backdrop");
    layer?.classList.toggle("is-image", background.type === "image");
    if (background.type !== "image" && backgroundUrl) { URL.revokeObjectURL(backgroundUrl); backgroundUrl = null; backgroundId = null; }
    if (background.type === "color") set("--drive-bg-image", `linear-gradient(${background.color}, ${background.color})`);
    else if (background.type === "gradient") set("--drive-bg-image", `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`);
    else if (background.type === "image" && background.image) {
        if (backgroundId !== background.image) {
            const workspace = state.account?.id;
            try {
                let blob;
                if (state.guest) blob = await localBlob(background.image);
                else {
                    const response = await fetch(contentUrl(background.image), { credentials: "same-origin" });
                    if (response.ok) blob = await response.blob();
                }
                if (workspace !== state.account?.id) return;
                if (blob?.type.startsWith("image/")) {
                    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
                    backgroundUrl = URL.createObjectURL(blob);
                    backgroundId = background.image;
                }
            } catch { /* keeps the default background */ }
        }
        set("--drive-bg-image", backgroundUrl ? `url("${backgroundUrl}")` : "none");
    } else set("--drive-bg-image", "none");
    set("--drive-bg-size", background.size === "tile" ? "auto" : background.size);
    set("--drive-bg-repeat", background.size === "tile" ? "repeat" : "no-repeat");
    set("--drive-bg-position", background.position);
    set("--drive-bg-brightness", String(background.brightness));
    set("--drive-bg-opacity", String(background.opacity));
}

export function apply(prefs) {
    const { appearance: a, typography: ty, layout: l, accessibility: ax } = prefs;
    const set = (name, value) => root.style.setProperty(name, value);
    UI.theme.set(a.mode);
    const dark = root.getAttribute("data-mu-theme") !== "light";
    set("--mu-accent", a.accent);
    set("--drive-accent-2", a.accentGradient ? a.accent2 : a.accent);
    set("--drive-accent-fill", a.accentGradient ? `linear-gradient(${a.gradientAngle}deg, ${a.accent}, ${a.accent2})` : a.accent);
    set("--mu-current-bg", rgba(a.accent, dark ? 0.26 : 0.13));
    set("--mu-current-border", rgba(a.accent, 0.32));
    set("--mu-current-text", dark ? mix(a.accent, "#ffffff", 0.7) : mix(a.accent, "#000000", 0.35));
    set("--drive-folder", a.folderColor);
    // Liquid Glass: alpha 0.01-0.50, blur 0-2px, saturation, brightness (backdrop-filter only, never filter).
    const glassBase = a.customPalette ? a.palette.surface : dark ? "#2e1060" : "#ffffff";
    const glassEnd = a.customPalette ? mix(a.palette.surface, a.palette.background, 0.5) : dark ? "#140834" : "#f4f6fd";
    const alpha = Math.min(0.5, Math.max(0.01, a.glass.alpha));
    set("--mu-glass", `linear-gradient(180deg, ${rgba(glassBase, alpha)}, ${rgba(glassEnd, Math.max(0.01, alpha - 0.04))})`);
    set("--mu-tile-glass", rgba(glassEnd, alpha));
    set("--mu-blur", `blur(${Math.min(2, a.glass.blur)}px) saturate(${a.glass.saturation}%) brightness(${a.glass.brightness})`);
    set("--mu-border", rgba(a.border.color === "#ffffff" && !dark ? "#1d2433" : a.border.color, a.border.opacity));
    set("--mu-shadow", `0 18px 48px rgba(8, 3, 26, ${0.32 * a.shadow}), inset 0 1px 0 rgba(255, 255, 255, ${0.08 * Math.min(1, a.shadow)})`);
    set("--drive-radius", String(a.radius));
    set("--drive-speed", String(a.animationSpeed || 0.0001));
    document.body.dataset.hover = a.hover;
    if (a.customPalette) {
        set("--mu-bg", a.palette.background);
        set("--mu-text", a.palette.text);
        set("--mu-text-muted", a.palette.muted);
        set("--mu-icon", a.palette.text);
        root.style.colorScheme = luminance(a.palette.background) < 0.4 ? "dark" : "light";
    } else {
        for (const name of ["--mu-bg", "--mu-text", "--mu-text-muted", "--mu-icon"]) root.style.removeProperty(name);
        root.style.removeProperty("color-scheme");
    }
    document.body.classList.toggle("high-contrast", a.highContrast);
    void applyBackground(a.background);
    set("--drive-font", fontStack(ty.uiFont));
    set("--drive-fs", ty.size + "px");
    set("--drive-fw", String(ty.weight));
    set("--drive-ls", ty.letterSpacing + "em");
    set("--drive-lh", String(ty.lineHeight));
    set("--drive-font-variation", `"wdth" ${ty.width}, "ROND" ${ty.roundness}`);
    set("--drive-font-features", ty.stylisticSets.length ? ty.stylisticSets.map(s => `"${s}" 1`).join(", ") : "normal");
    set("--drive-sidebar-w", l.sidebarWidth + "px");
    set("--drive-grid-size", l.gridSize + "px");
    set("--drive-icon", l.iconSize + "px");
    document.body.dataset.density = l.density;
    document.body.classList.toggle("sidebar-end", l.sidebarPosition === "end");
    document.body.classList.toggle("sidebar-collapsed", l.sidebarCollapsed);
    document.body.classList.toggle("no-thumbnails", !l.showThumbnails);
    document.body.classList.toggle("reduce-motion", ax.reduceMotion === "on" || a.animationSpeed === 0);
    document.body.classList.toggle("allow-motion", ax.reduceMotion === "off");
    document.body.classList.toggle("underline-links", ax.underlineLinks);
    document.body.classList.toggle("focus-always", ax.focusRing === "always");
    document.getElementById("navToggle")?.setAttribute("aria-expanded", String(!l.sidebarCollapsed));
}

/* ---------------------------------------------------------------- saving */
let saving = Promise.resolve();
const enqueueSave = debounce(id => { saving = saving.then(() => { if (id === (state.account?.id ?? null)) return push(); }); }, 700);
const pushSoon = () => enqueueSave(state.account?.id ?? null);

async function push() {
    const boot = state.boot;
    // Signed in but Drive couldn't load: the change shows on this device, and the person learns it wasn't saved.
    if (!boot && window.MunetiosAccount?.state.account) { toast(t("errSettings"), "error", { actions: [{ label: t("tryAgain"), onClick: () => pushSoon() }] }); return; }
    if (!boot || !state.account) return;
    try {
        const preferences = await put("/preferences", { data: state.prefsRaw, baseVersion: boot.preferences.version });
        if (state.boot === boot) boot.preferences = preferences;
    } catch (error) {
        if (state.boot !== boot) return;
        if (error instanceof ApiError && error.code === "preferencesConflict") {
            // Another device saved first: apply this device's changes on top of the newer copy.
            const server = error.data.server;
            const merged = mergeDeep(server.data, state.prefsRaw);
            try {
                state.boot.preferences = await put("/preferences", { data: merged, baseVersion: server.version });
                state.prefsRaw = state.boot.preferences.data;
            } catch { toast(t("errSettings"), "error", { actions: [{ label: t("tryAgain"), onClick: () => pushSoon() }] }); }
        } else if (error instanceof ApiError && (error.code === "offline" || error.code === "network")) {
            window.addEventListener("online", () => pushSoon(), { once: true });
        } else toast(t("errSettings"), "error", { actions: [{ label: t("tryAgain"), onClick: () => pushSoon() }] });
    }
}
function mergeDeep(base, overlay) {
    const out = JSON.parse(JSON.stringify(base || {}));
    for (const [key, value] of Object.entries(overlay || {})) out[key] = value && typeof value === "object" && !Array.isArray(value) ? mergeDeep(out[key], value) : value;
    return out;
}

export function loadPreferences(data) {
    state.prefsRaw = data || {};
    state.prefs = organizationPrefs(Schema.resolved(state.prefsRaw));
    apply(state.prefs);
    setLanguage(state.prefs.language.locale, { timeFormat: state.prefs.language.timeFormat });
}
// Changes one preference, applies it immediately, and saves it.
export function savePreference(path, value) {
    const rule = Schema.SCHEMA[path];
    const clean = rule ? Schema.cleanValue(rule, value) : undefined;
    if (clean === undefined) return;
    Schema.setPath(state.prefsRaw, path, clean);
    state.prefs = organizationPrefs(Schema.resolved(state.prefsRaw));
    apply(state.prefs);
    if (path.startsWith("language.")) setLanguage(state.prefs.language.locale, { timeFormat: state.prefs.language.timeFormat });
    emit("prefsChanged", path);
    pushSoon();
}
export function resetPreference(path) {
    const keys = path.split(".");
    let node = state.prefsRaw;
    for (const key of keys.slice(0, -1)) { if (!node?.[key]) return; node = node[key]; }
    delete node[keys[keys.length - 1]];
    state.prefs = organizationPrefs(Schema.resolved(state.prefsRaw));
    apply(state.prefs);
    emit("prefsChanged", path);
    pushSoon();
}
export function replacePreferences(data) {
    state.prefsRaw = JSON.parse(JSON.stringify(data || {}));
    state.prefs = organizationPrefs(Schema.resolved(state.prefsRaw));
    apply(state.prefs);
    setLanguage(state.prefs.language.locale, { timeFormat: state.prefs.language.timeFormat });
    emit("prefsChanged", "*");
    pushSoon();
}
export function saveExtra(key, value) {
    state.prefsRaw[key] = value;
    pushSoon();
}
export const preference = path => Schema.getPath(state.prefs, path);
export function flushPreferences() { pushSoon(); return saving; }
