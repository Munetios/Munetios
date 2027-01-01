/*!
 * New SuperVidPlayer and the Munetios account: svp-signin.js and svp-account.js use it. It loads the same account code every
 * Munetios app uses (/account/account-core.js), so it's the same accounts, the same database and the same encryption.
 * The password never leaves the browser: that code makes the sign-in secret and the encryption key from it.
 */
const ui = window.MunetiosExpressive;

const loaded = new Map();
function script(address) {
  if (!loaded.has(address)) loaded.set(address, new Promise((resolve, reject) => {
    const node = document.createElement("script");
    node.src = address;
    node.async = false; // they run in this order
    node.onload = resolve;
    node.onerror = () => { node.remove(); loaded.delete(address); reject(new Error(`${address} could not load`)); };
    document.head.append(node);
  }));
  return loaded.get(address);
}
window.MunetiosAccountConfig ||= { autoSync: false, autoRefresh: false }; // it only syncs when Account settings asks
await Promise.all([
  "/account/account-i18n.js", "/signin/translations.js", "/account/account-core.js",
].map((address, index) => (window.MunetiosAccount && index !== 1 ? null : script(address))));

export const account = window.MunetiosAccount;
account.setLocaleSource(() => ui.locale);
const catalogs = [window.MunetiosSigninTranslations, window.MunetiosAccountStrings.catalog];
/** A text of the account pages, in the reader's language. The account's own texts come first with `own`. */
export function words(key, vars = {}, own = false) {
  const from = own ? [...catalogs].reverse() : catalogs;
  const text = from.map((all) => all[ui.locale]?.[key]).find(Boolean) || from.map((all) => all["en-US"][key]).find(Boolean) || key;
  return Object.entries(vars).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, value), text).replaceAll("'", "\u2019");
}
/** The birthday calendar: `value` is YYYY-MM-DD or "". */
export function pickBirthday(anchor, value, onPick) {
  const now = new Date(), two = (number) => String(number).padStart(2, "0");
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  window.MunetiosUI.pickDate({
    anchor, value: value || `${now.getFullYear() - 25}-01-01`, min: "1900-01-01", max: today, locale: ui.locale, allowClear: Boolean(value),
    labels: { previous: words("pickerPrevious"), next: words("pickerNext"), today: words("pickerToday"), clear: words("birthdayClear"), date: words("birthday"), chooseYear: words("pickerChooseYear"), chooseMonth: words("pickerChooseMonth") },
    onPick(day) { if (day !== undefined) onPick(day && day <= today ? day : ""); anchor.focus(); },
  });
}
export const birthdayText = (day) => (day ? new Intl.DateTimeFormat(ui.locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00Z`)) : "");
