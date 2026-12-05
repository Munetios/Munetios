// Translations and locale-aware formatting for Munetios Meet.
// Catalogs come from /meet/i18n/*.js (all 17 Munetios locales, composed by MunetiosLocales).
// Missing strings fall back to American English. 12-hour times use NM and AN.
const catalogs = window.MunetiosMeetTranslations || {};
const Locales = window.MunetiosLocales;
const english = catalogs["en-US"] || {};
let locale = "en-US";
let dict = english;
let hourCycle = "auto";
let dateStyle = "medium";

export function resolveLocale(pref) {
  let saved = "";
  try { saved = localStorage.getItem("munetiosLanguage") || ""; } catch { /* storage blocked */ }
  const wanted = pref && pref !== "system" ? pref : saved;
  return (Locales && ((wanted && Locales.resolve(wanted)) || Locales.detect())) || "en-US";
}

export function setLanguage(pref = "system", options = {}) {
  hourCycle = options.timeFormat || hourCycle;
  dateStyle = options.dateFormat || dateStyle;
  locale = resolveLocale(pref);
  dict = { ...english, ...(catalogs[locale] || {}) };
  document.documentElement.lang = locale;
  document.documentElement.dir = Locales?.dir?.(locale) || (locale === "ar" ? "rtl" : "ltr");
  translateDom(document);
  return locale;
}
export const currentLocale = () => locale;
export const languages = () => (Locales?.LOCALES || [{ code: "en-US", name: "English (United States)" }]);

const pluralRules = new Map();
function pluralKey(key, vars) {
  if (!vars || typeof vars.count !== "number") return key;
  if (!pluralRules.has(locale)) pluralRules.set(locale, new Intl.PluralRules(locale));
  const form = pluralRules.get(locale).select(vars.count);
  return form === "one" && (typeof dict[key + "_one"] === "string" || typeof english[key + "_one"] === "string") ? key + "_one" : key;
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

const MERIDIEM = ["NM", "AN"];
function hour12() { return hourCycle === "12" ? true : hourCycle === "24" ? false : undefined; }
export function formatTime(value, { seconds = false } = {}) {
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: hour12() }).formatToParts(date);
  return parts.map(part => (part.type === "dayPeriod" ? MERIDIEM[date.getHours() < 12 ? 0 : 1] : part.value)).join("").trim();
}
export function formatDate(value, { weekday = false, year = false } = {}) {
  const date = new Date(value);
  if (dateStyle === "iso") return date.toISOString().slice(0, 10);
  return new Intl.DateTimeFormat(locale, { weekday: weekday ? "long" : undefined, month: dateStyle === "numeric" ? "numeric" : "long", day: "numeric", year: year || date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }).format(date);
}
export function formatDateTime(value) { return `${formatDate(value, { weekday: true })} · ${formatTime(value)}`; }
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = n => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
export function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${formatNumber(value, { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
}
export function relativeTime(value) {
  const diff = value - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (abs < 60000) return rtf.format(Math.round(diff / 1000), "second");
  if (abs < 3600000) return rtf.format(Math.round(diff / 60000), "minute");
  if (abs < 86400000) return rtf.format(Math.round(diff / 3600000), "hour");
  return rtf.format(Math.round(diff / 86400000), "day");
}
