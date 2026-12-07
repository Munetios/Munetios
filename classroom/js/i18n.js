// Translations and locale-aware formatting for Munetios Classroom.
// Catalogs: /classroom/i18n/<lang>.js (only the chosen language is downloaded), composed into the 17 Munetios locales
// by MunetiosLocales. Missing strings fall back to American English. 12-hour times use NM and AN.
const Locales = window.MunetiosLocales;
const I = window.MunetiosClassroomI18n;
const english = I.catalogs["en-US"];
const BASES = new Set(["es", "fr", "de", "it", "pt", "zh", "ko", "ar", "hi", "co"]);
let locale = "en-US";
let dict = english;
let hourCycle = "auto";

function stored(key) { try { return localStorage.getItem(key) || ""; } catch { return ""; } }
function loadScript(src) {
  return new Promise(resolve => {
    const tag = document.createElement("script");
    tag.src = src; tag.onload = () => resolve(true); tag.onerror = () => resolve(false);
    document.head.appendChild(tag);
  });
}

export async function setLanguage(pref) {
  const wanted = pref && pref !== "system" ? pref : stored("munetiosLanguage");
  locale = (Locales && ((wanted && Locales.resolve(wanted)) || Locales.detect())) || "en-US";
  hourCycle = stored("munetios-classroom-hours") || "auto";
  const base = locale.split("-")[0];
  if (BASES.has(base) && !I.lang[base]) await loadScript(`/classroom/i18n/${base}.js`);
  const catalog = { "en-US": english };
  if (I.lang[base]) catalog[base] = I.lang[base];
  dict = Locales ? { ...english, ...(Locales.compose(catalog, {}, { es: "419", pt: "BR" })[locale] || {}) } : english;
  document.documentElement.lang = locale;
  document.documentElement.dir = Locales?.dir?.(locale) || "ltr";
  return locale;
}
export const currentLocale = () => locale;
export const languages = () => Locales?.LOCALES || [{ code: "en-US", name: "English (United States)" }];
export function setHourCycle(value) { hourCycle = value; try { localStorage.setItem("munetios-classroom-hours", value); } catch { /* this session only */ } }
export const currentHourCycle = () => hourCycle;

export function t(key, vars) {
  if (vars && typeof vars.count === "number" && vars.count === 1 && typeof (dict[key + "_one"] ?? english[key + "_one"]) === "string") key += "_one";
  let text = typeof dict[key] === "string" ? dict[key] : typeof english[key] === "string" ? english[key] : key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(typeof vars[name] === "number" ? formatNumber(vars[name]) : vars[name]) : m));
  return text;
}

const numberFormats = new Map();
export function formatNumber(value, options = {}) {
  const key = locale + JSON.stringify(options);
  if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(locale, options));
  return numberFormats.get(key).format(value);
}
const MERIDIEM = ["NM", "AN"];
const hour12 = () => (hourCycle === "12" ? true : hourCycle === "24" ? false : undefined);
function parseDate(value) {
  if (typeof value === "string") {
    value = value.trim();
    if (!value) return null;
    if (/^-?\d+$/.test(value)) value = Number(value);
  } else if (typeof value !== "number" && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
export function formatTime(value) {
  const date = parseDate(value);
  if (!date) return "";
  const parts = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12: hour12() }).formatToParts(date);
  return parts.map(part => (part.type === "dayPeriod" ? MERIDIEM[date.getHours() < 12 ? 0 : 1] : part.value)).join("").trim();
}
export function formatDate(value, { weekday = false, year } = {}) {
  const date = parseDate(value);
  if (!date) return "";
  const showYear = year ?? date.getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, { weekday: weekday ? "short" : undefined, month: "short", day: "numeric", year: showYear ? "numeric" : undefined }).format(date);
}
export function formatDateTime(value) {
  const date = parseDate(value);
  return date ? `${formatDate(date, { weekday: true })} · ${formatTime(date)}` : "";
}
export function formatMonth(date) { return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(date); }
export function relativeTime(value) {
  const date = parseDate(value);
  if (!date) return "";
  const diff = date.getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (abs < 60000) return rtf.format(Math.round(diff / 1000), "second");
  if (abs < 3600000) return rtf.format(Math.round(diff / 60000), "minute");
  if (abs < 86400000) return rtf.format(Math.round(diff / 3600000), "hour");
  if (abs < 7 * 86400000) return rtf.format(Math.round(diff / 86400000), "day");
  return formatDate(date);
}
// "Due tomorrow, 3:00 AN" style text for a due date.
export function dueText(dueAt) {
  const date = parseDate(dueAt);
  if (!date) return t("noDueDate");
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const day = Math.round((new Date(date).setHours(0, 0, 0, 0) - start) / 86400000);
  const time = formatTime(date);
  if (day === 0) return t("dueToday", { time });
  if (day === 1) return t("dueTomorrow", { time });
  return t("dueOn", { date: formatDate(date, { weekday: true }), time });
}
export function translateDom(root) {
  root.querySelectorAll("[data-i18n]").forEach(node => { node.textContent = t(node.dataset.i18n); });
  root.querySelectorAll("[data-i18n-aria]").forEach(node => node.setAttribute("aria-label", t(node.dataset.i18nAria)));
  root.querySelectorAll("[data-i18n-placeholder]").forEach(node => { node.placeholder = t(node.dataset.i18nPlaceholder); });
}
