// Translations and locale-aware formatting for Munetios Drive.
// Catalogs come from /drive/i18n/*.js (all 17 Munetios locales, composed by MunetiosLocales).
// Missing strings fall back to American English.
const catalogs = window.MunetiosDriveTranslations || {};
const Locales = window.MunetiosLocales;
const english = catalogs["en-US"] || {};
let locale = "en-US";
let dict = english;
let hourCycle = "auto";

export function resolveLocale(pref) {
    let saved = "";
    try { saved = localStorage.getItem("munetiosLanguage") || ""; } catch { /* storage blocked */ }
    const wanted = pref && pref !== "system" ? pref : saved;
    return (Locales && ((wanted && Locales.resolve(wanted)) || Locales.detect())) || "en-US";
}

export function setLanguage(pref = "system", options = {}) {
    hourCycle = options.timeFormat || hourCycle;
    locale = resolveLocale(pref);
    dict = { ...english, ...(catalogs[locale] || {}) };
    document.documentElement.lang = locale;
    document.documentElement.dir = Locales?.dir?.(locale) || (locale === "ar" ? "rtl" : "ltr");
    translateDom(document);
    return locale;
}
export const currentLocale = () => locale;
export const isRtl = () => document.documentElement.dir === "rtl";

const pluralRules = new Map();
function pluralKey(key, vars) {
    if (!vars || typeof vars.count !== "number") return key;
    if (!pluralRules.has(locale)) pluralRules.set(locale, new Intl.PluralRules(locale));
    return pluralRules.get(locale).select(vars.count) === "one" && (typeof dict[key + "_one"] === "string" || typeof english[key + "_one"] === "string") ? key + "_one" : key;
}

export function t(key, vars) {
    key = pluralKey(key, vars);
    let text = dict[key];
    if (typeof text !== "string") text = english[key];
    if (typeof text !== "string") text = key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(typeof vars[name] === "number" ? formatNumber(vars[name]) : vars[name]) : match));
    return text;
}

export function translateDom(root) {
    root.querySelectorAll("[data-label]").forEach(node => { node.textContent = t(node.dataset.label); });
    root.querySelectorAll("[data-label-aria]").forEach(node => {
        node.setAttribute("aria-label", t(node.dataset.labelAria));
        if (node.hasAttribute("data-tip")) node.dataset.tooltip = t(node.dataset.labelAria);
    });
    root.querySelectorAll("[data-label-placeholder]").forEach(node => { node.placeholder = t(node.dataset.labelPlaceholder); });
}

const numberFormats = new Map();
export function formatNumber(value, options = {}) {
    const key = locale + JSON.stringify(options);
    if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(locale, options));
    return numberFormats.get(key).format(value);
}

// Storage uses decimal units (50 GB = 50,000,000,000 bytes).
export function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    const units = [["byte", 1], ["kilobyte", 1e3], ["megabyte", 1e6], ["gigabyte", 1e9], ["terabyte", 1e12]];
    let [unit, size] = units[0];
    for (const entry of units) if (value >= entry[1]) [unit, size] = entry;
    const amount = value / size;
    const digits = unit === "byte" ? 0 : amount < 10 ? 1 : 0;
    // Bytes use the long form ("149 bytes"); larger units use the short form ("2.4 GB").
    try { return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: unit === "byte" ? "long" : "short", maximumFractionDigits: digits }).format(amount); }
    catch { return `${amount.toFixed(digits)} ${["B", "KB", "MB", "GB", "TB"][units.findIndex(item => item[0] === unit)]}`; }
}

const hour12 = () => (hourCycle === "12" ? true : hourCycle === "24" ? false : undefined);

export function formatTime(ms) {
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12: hour12() }).formatToParts(new Date(ms))
        .map(({ type, value }) => type === "dayPeriod" && locale.startsWith("en") ? value.replaceAll(".", "").toUpperCase() : value)
        .join("");
}
export function formatDate(ms, { withTime = false, long = false } = {}) {
    if (!ms) return "";
    const date = new Date(ms);
    const options = long ? { dateStyle: "long" } : { year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric", month: "short", day: "numeric" };
    const text = new Intl.DateTimeFormat(locale, options).format(date);
    return withTime ? `${text}, ${formatTime(ms)}` : text;
}
// "Today", "Yesterday", or a date, for file lists.
export function formatRelative(ms) {
    if (!ms) return "";
    const date = new Date(ms), today = new Date();
    const startOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOf(today) - startOf(date)) / 86_400_000);
    if (days === 0) return formatTime(ms);
    if (days === 1) return t("yesterday");
    return formatDate(ms);
}
export function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    if (seconds < 60) return t("secondsLeft", { count: Math.max(1, Math.round(seconds)) });
    if (seconds < 3600) return t("minutesLeft", { count: Math.round(seconds / 60) });
    return t("hoursLeft", { count: Math.round(seconds / 360) / 10 });
}
export function daysLeft(ms) {
    return Math.max(0, Math.ceil((ms - Date.now()) / 86_400_000));
}
export function localeList() {
    return (Locales?.LOCALES || []).map(item => ({ code: item.code, name: item.name }));
}
