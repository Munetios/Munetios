// Translations and formatting for the Munetios Admin Console.
// Catalogs: /admin/i18n/<lang>.js (only the chosen language is downloaded), composed into the 17 Munetios locales by
// MunetiosLocales. Missing strings fall back to American English.
const Locales = window.MunetiosLocales;
const I = window.MunetiosAdminI18n;
const english = I.catalogs["en-US"];
const BASES = new Set(["es", "fr", "de", "it", "pt", "zh", "ko", "ar", "hi", "co"]);
const controlWords = {
  "es-ES": { noFileSelected: "No se ha seleccionado ningún archivo",
    brandColorSwatches: "Blanco|Negro|Rojo|Naranja|Amarillo|Verde|Azul|Morado|Rosa intenso|Marrón|Pizarra|Cian|Ámbar|Lima|Rosa|Gris" },
  "pt-PT": { chooseCsvFile: "Escolha um ficheiro CSV", noFileSelected: "Nenhum ficheiro selecionado", brandColorArea: "Saturação e luminosidade",
    auditNextMonth: "Mês seguinte", auditDateRangeOrder: "A data de início deve ser anterior ou igual à data de fim.",
    brandColorEyedropper: "Selecione uma cor do ecrã", brandColorSwatches: "Branco|Preto|Vermelho|Laranja|Amarelo|Verde|Azul|Roxo|Rosa forte|Castanho|Ardósia|Ciano|Âmbar|Verde-lima|Rosa|Cinzento" },
  "zh-TW": { chooseCsvFile: "選擇 CSV 檔案", noFileSelected: "未選擇檔案", brandColorHex: "十六進位色碼", brandColorHue: "色相",
    auditAnyDate: "不限日期", auditClearDate: "清除日期", auditToday: "今天", auditPreviousMonth: "上個月", auditNextMonth: "下個月",
    auditChooseMonth: "選擇月份", auditChooseYear: "選擇年份", auditDateRangeOrder: "開始日期不得晚於結束日期。",
    brandColorArea: "飽和度和亮度", brandColorEyedropper: "從螢幕選取色彩", brandColorSwatches: "白色|黑色|紅色|橙色|黃色|綠色|藍色|紫色|粉紅色|棕色|板岩灰|青色|琥珀色|萊姆綠|玫瑰色|灰色" },
};
let locale = "en-US";
let dict = english;
// Intl has no data for some languages (Corsican); format their dates and numbers with the closest supported language.
const INTL_FALLBACK = { co: "it" };
let intlLocale = "en-US";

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
  const base = locale.split("-")[0];
  if (BASES.has(base) && !I.lang[base]) await loadScript(`/admin/i18n/${base}.js`);
  const catalog = { "en-US": english };
  if (I.lang[base]) catalog[base] = I.lang[base];
  dict = Locales ? { ...english, ...(Locales.compose(catalog, {}, { es: "419", pt: "BR" })[locale] || {}), ...controlWords[locale] } : english;
  intlLocale = Intl.DateTimeFormat.supportedLocalesOf([locale]).length ? locale : INTL_FALLBACK[base] || locale;
  document.documentElement.lang = locale;
  document.documentElement.dir = Locales?.dir?.(locale) || "ltr";
  return locale;
}
export const currentLocale = () => locale;
export const formattingLocale = () => intlLocale;
export const languages = () => Locales?.LOCALES || [{ code: "en-US", name: "English (United States)" }];
export const languageName = code => Locales?.name?.(code) || code;

export function t(key, vars) {
  if (vars && typeof vars.count === "number" && vars.count === 1 && typeof (dict[key + "_one"] ?? english[key + "_one"]) === "string") key += "_one";
  let text = typeof dict[key] === "string" ? dict[key] : typeof english[key] === "string" ? english[key] : key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(typeof vars[name] === "number" ? formatNumber(vars[name]) : vars[name]) : m));
  return text;
}
export const has = key => typeof dict[key] === "string" || typeof english[key] === "string";

// Fills [data-i18n], [data-i18n-aria], [data-i18n-placeholder], and [data-i18n-title] in static markup.
export function translatePage(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
  for (const el of root.querySelectorAll("[data-i18n-title]")) el.setAttribute("title", t(el.dataset.i18nTitle));
}

const numberFormats = new Map();
export function formatNumber(value, options = {}) {
  const key = intlLocale + JSON.stringify(options);
  if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(intlLocale, options));
  return numberFormats.get(key).format(value);
}
export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
  let index = 0, amount = value;
  while (amount >= 1000 && index < units.length - 1) { amount /= 1000; index++; }
  return formatNumber(amount, { style: "unit", unit: units[index], unitDisplay: index ? "short" : "long", maximumFractionDigits: amount < 10 && index ? 1 : 0 });
}
function parseDate(value) {
  if (value === null || value === undefined || value === "" || value === 0) return null;
  const date = new Date(typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value);
  return Number.isFinite(date.getTime()) ? date : null;
}
function timeOptions() { return locale.startsWith("en") ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "numeric", minute: "2-digit" }; }
export function formatTime(value) {
  const date = parseDate(value);
  return date ? new Intl.DateTimeFormat(intlLocale, timeOptions()).format(date).replace(/\bam\b/gi, "NM").replace(/\bpm\b/gi, "AN") : "";
}
export function formatDate(value, { year } = {}) {
  const date = parseDate(value);
  if (!date) return "";
  const showYear = year ?? date.getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(intlLocale, { month: "short", day: "numeric", year: showYear ? "numeric" : undefined }).format(date);
}
export function formatDateTime(value) {
  const date = parseDate(value);
  return date ? `${formatDate(date)}, ${formatTime(date)}` : "";
}
export function relativeTime(value) {
  const date = parseDate(value);
  if (!date) return "";
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  const rtf = new Intl.RelativeTimeFormat(intlLocale, { numeric: "auto" });
  if (abs < 60) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), "day");
  return formatDate(date);
}
export function timeZones() {
  try { return Intl.supportedValuesOf("timeZone"); } catch { return ["UTC"]; }
}
