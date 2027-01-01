/*!
 * New SuperVidPlayer Account settings (/account), for the same Munetios account every other app uses. bootstrap.js loads it with
 * components/account.html.
 *
 *   /account                     on phones the list of sections, and Account beside it when there's room
 *   /account?section=security    one section (their names are in SECTIONS)
 *
 * Each section is made once and kept, and only what changed is written again. svp-munetios.js has the account itself.
 */
import "./svp-language-picker.js";
import { account as A, birthdayText, pickBirthday, words as say } from "./svp-munetios.js";
import { signOut } from "./svp-signin.js";
import { avatar, bone, el, field, iconButton, own, textButton, wordsOf } from "./svp-videos.js";
import { openDialog, whatFailed } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const UI = window.MunetiosUI;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const words = (key, vars) => say(key, vars, true); // the account pages' own texts first
const isOpen = () => pages.page() === "account";
const toast = (key, good = true) => ui.toast(words(key), good ? { icon: "check" } : { type: "error" });
const fails = (key) => { throw Object.assign(new Error(words(key)), { shown: true }); };

const SECTIONS = {
  account: ["user-round", "navAccount", accountSection],
  security: ["shield-check", "navSecurity", securitySection],
  sync: ["refresh-cw", "navSync", syncSection],
  workspaces: ["layers", "workspaces", workspacesSection],
  data: ["hand", "navData", dataSection],
};

/* ------------------------------------------------------------- pieces */
const card = (key, ...content) => el("section", "svp-stg-card liquid-glass", [key ? el("h3", "", words(key)) : null, ...content]);
const note = (key) => el("p", "svp-stg-note", words(key));
const buttons = (...content) => el("div", "svp-stg-buttons", content);
function button(icon, key, act, className = "mx-btn") {
  const node = textButton(className, icon, words(key));
  node.addEventListener("click", () => act(node));
  return node;
}
function row(icon, name, control = null, about = "") {
  const title = el("span", "svp-stg-name", name), sub = el("span", "svp-stg-about", about);
  sub.dir = "auto";
  sub.hidden = !about;
  const node = el("div", "svp-stg-row", [el("span", "svp-stg-lead", ui.icon(icon)), el("span", "svp-stg-words", [title, sub]), control]);
  node.about = (text) => { if (sub.textContent !== text) sub.textContent = text; sub.hidden = !text; };
  node.rename = (text) => { if (title.textContent !== text) title.textContent = text; };
  return node;
}
function flip(icon, name, read, write) {
  const input = el("input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  const words = el("span", "svp-stg-words", el("span", "svp-stg-name", name));
  const node = el("label", "svp-stg-row", [el("span", "svp-stg-lead", ui.icon(icon)), words, el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])]);
  node.update = () => { input.checked = read() === true; };
  input.addEventListener("change", async () => { input.disabled = true; try { await write(input.checked); } finally { input.disabled = false; node.update(); } });
  node.update();
  return node;
}
/** What was loaded couldn't be: it says so where it would be, with Try again. */
function missing(holder, key, again) {
  const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
  retry.dataset.svpRetry = "";
  retry.addEventListener("click", again);
  holder.replaceChildren(el("p", "svp-stg-note", words(key)), buttons(retry));
}
/** A dialog with boxes to fill in. `act(values)` runs with them; if it fails, the dialog stays and says why. */
function ask({ icon, title, body = "", boxes = [], extra = null, action, act, danger = false }) {
  const inputs = {};
  const nodes = boxes.map(({ name, label, type = "text", autocomplete = "off", value = "", max = 254, code = false }) => {
    const { box, input } = field("input", words(label), value);
    Object.assign(input, { type, autocomplete, maxLength: code ? 6 : max });
    if (code) { input.inputMode = "numeric"; input.dir = "ltr"; }
    inputs[name] = input;
    return box;
  });
  const wrong = el("p", "svp-dialog-error");
  wrong.setAttribute("role", "alert");
  const yes = textButton(`mx-btn mx-btn-filled${danger ? " svp-stg-danger" : ""}`, icon, words(action));
  const modal = openDialog(`svpAccount-${title}`, icon, words(title), [body ? el("p", "svp-search-explain", body) : null, extra, ...nodes, wrong].filter(Boolean), [yes], document.activeElement);
  const submit = async () => {
    if (yes.disabled) return;
    yes.disabled = true;
    wrong.textContent = "";
    try { await act(Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value]))); UI.closeModal(modal); } catch (error) {
      if (!error.shown) console.error("SuperVidPlayer could not change the account", error);
      wrong.textContent = error.shown ? error.message : words("securityFailed");
      yes.disabled = false;
    }
  };
  yes.addEventListener("click", submit);
  for (const input of Object.values(inputs)) input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void submit(); } });
  Object.values(inputs)[0]?.focus();
  return modal;
}
const PASSWORD = { name: "password", label: "password", type: "password", autocomplete: "current-password", max: 1024 };
const CODE = { name: "code", label: "authCode", autocomplete: "one-time-code", code: true };
const MAIL_CODE = { name: "emailCode", label: "emailCode", autocomplete: "one-time-code", code: true };
const need = () => { fails("securityFailed"); };

/* ------------------------------------------------------------- what the account's own settings are */
const ICONS = { dateStyle: "calendar", hourCycle: "clock", timeZone: "globe", maskEmail: "eye-off", showPictures: "image", syncHistory: "history", syncAppearance: "palette", syncSearchSettings: "search", syncShortcuts: "star", syncWorkspaces: "layers", syncDocuments: "file-text", syncInterval: "timer", syncOnReconnect: "wifi", syncInBackground: "monitor", syncOnDataSaver: "signal", exportFormatting: "braces", exportHistory: "history", exportAppearance: "palette", exportShortcuts: "star", exportEmail: "at-sign" };
function options(section) {
  const wrong = el("p", "svp-dialog-error");
  wrong.setAttribute("role", "alert");
  const save = (name, value) => { wrong.textContent = ""; try { A.settings.set(name, value); } catch (error) { console.error("SuperVidPlayer could not save the account setting", error); wrong.textContent = words("settingsSaveError"); } };
  const rows = A.settings.definitions.filter(([, where]) => where === section).map(([name, , , choices]) => {
    const label = words(`setting_${name}`), icon = ICONS[name] || "settings-2";
    if (!choices) return flip(icon, label, () => A.settings.get(name), (on) => save(name, on));
    const now = A.settings.get(name);
    const list = choices === "timeZones" ? ["auto", ...new Set(["UTC", Intl.DateTimeFormat().resolvedOptions().timeZone, ...(Intl.supportedValuesOf?.("timeZone") || []), ...(now === "auto" ? [] : [now])])] : choices;
    const box = ui.listbox({ label, value: now, options: list.map((value) => ({ value, label: choices === "timeZones" && value !== "auto" ? value.replaceAll("_", " ") : words(`settingOption_${value}`) })), onChange: (value) => save(name, value) });
    const node = row(icon, label, box);
    node.classList.add("has-choice");
    node.update = () => { if (box.value !== A.settings.get(name)) box.value = A.settings.get(name); };
    return node;
  });
  const node = el("div", "", [...rows, wrong]);
  node.update = () => rows.forEach((one) => one.update());
  return node;
}

/* ------------------------------------------------------------- Account */
let google = null; // { enabled, linked, hasPassword }
const noPassword = () => Boolean(google?.linked && !google.hasPassword);
const addPassword = () => { pages.go(pages.signin({ forgot: "1", continue: pages.account({ section: "security" }) })); scrollTo({ top: 0, behavior: "instant" }); };
function accountSection() {
  const face = el("span", "svp-account-face"), name = el("span", "svp-account-name"), mail = own("");
  const file = el("input");
  Object.assign(file, { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif", hidden: true });
  const change = button("camera", "changePicture", () => file.click()), remove = button("trash-2", "removePicture", () => picture(null));
  async function picture(value) {
    change.disabled = remove.disabled = true;
    try { await A.updateProfilePicture(value); toast("pictureSaved"); } catch (error) { console.error("SuperVidPlayer could not change the picture", error); toast("pictureFailed", false); } finally { change.disabled = remove.disabled = false; }
  }
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    if (!file.accept.split(",").includes(chosen.type) || chosen.size > 20 * 1024 * 1024) return toast("pictureInvalid", false);
    try {
      const bitmap = await createImageBitmap(chosen), side = Math.min(bitmap.width, bitmap.height), canvas = el("canvas");
      canvas.width = canvas.height = 256;
      canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
      bitmap.close();
      await picture(canvas.toDataURL("image/png"));
    } catch (error) { console.error("SuperVidPlayer could not read the picture", error); toast("pictureFailed", false); }
  });
  // The name and birthday keep what's typed until they're saved
  let birthday = "", edited = false;
  const box = field("input", words("name"), "", words("nameHelp"));
  Object.assign(box.input, { maxLength: 80, autocomplete: "name" });
  const day = el("span"), birth = el("button", "mx-btn svp-acc-date", [ui.icon("cake"), day]);
  birth.type = "button";
  const clear = iconButton("", "x", words("birthdayClear"));
  const paintDay = () => { day.textContent = birthdayText(birthday) || words("birthdayPlaceholder"); clear.hidden = !birthday; };
  const setDay = (value) => { birthday = value; edited = true; paintDay(); };
  birth.addEventListener("click", () => pickBirthday(birth, birthday, setDay));
  clear.addEventListener("click", () => { setDay(""); birth.focus(); });
  const save = textButton("mx-btn mx-btn-filled", "check", words("save"));
  save.type = "submit";
  const form = el("form", "svp-stg-form", [box.box, el("div", "svp-acc-group", [el("span", "svp-acc-label", words("birthday")), el("div", "svp-acc-birth", [birth, clear]), el("span", "svp-acc-help", words("birthdayHelp"))]), buttons(save)]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try { await A.updateProfile(box.input.value.trim(), { birthday: birthday || null }); edited = false; toast("profileSaved"); } catch (error) { console.error("SuperVidPlayer could not save the profile", error); toast(error?.code === "birthdayInvalid" ? "birthdayInvalid" : "nameFailed", false); } finally { save.disabled = false; }
  });
  const email = row("mail", words("email"), button("pencil", "changeEmail", changeEmail)), since = row("calendar-days", "");
  const connected = row("link-2", words("usedGoogle"), button("unlink", "disconnectGoogle", () => ask({ icon: "unlink", title: "disconnectGoogle", boxes: [PASSWORD], action: "disconnectGoogle", danger: true, async act({ password }) { await A.google.disconnect(password).catch(need); await loadGoogle(); } })));
  const looks = appearance(), own1 = options("account");
  const node = el("div", "svp-stg-cards", [
    card("profileTitle", el("div", "svp-account-who", [face, el("span", "svp-stg-words", [name, mail])]), buttons(change, remove, file), form),
    card("", email, since, connected),
    looks.node, card("", note("settingsDeviceHelp"), own1),
    card("", row("log-out", words("signOut"), button("log-out", "signOut", signOut))),
  ]);
  return { node, update() {
    const who = A.state.account;
    if (!who) return;
    const sign = `${who.picture}|${who.displayName}|${who.email}`;
    if (face.sign !== sign) { face.sign = sign; face.replaceChildren(avatar(who.displayName || who.email, who.picture, "lg")); name.textContent = who.displayName || who.email; mail.textContent = who.displayName ? who.email : ""; }
    remove.hidden = !who.picture;
    if (!box.input.matches(":focus") && !edited && box.kept !== who.displayName) { box.kept = who.displayName; box.input.value = who.displayName || ""; }
    if (!edited && (birthday !== (who.birthday || "") || !day.textContent)) { birthday = who.birthday || ""; paintDay(); }
    email.about(who.email);
    since.hidden = !who.createdAt;
    if (who.createdAt) since.rename(words("memberSince", { date: A.formatDate(who.createdAt) }));
    connected.hidden = !google?.linked;
    connected.querySelector("button").hidden = !google?.hasPassword;
    looks.update();
    own1.update();
  } };
}
function emailProblem(error) {
  fails({ emailCodeInvalid: "emailCodeInvalid", emailDeliveryUnavailable: "emailDeliveryUnavailable", createFailed: "emailTaken", invalidCredentials: "passwordWrong", twoFactorRequired: "twoFactorRequired" }[error.code] || "securityFailed");
}
const waits = (error) => { if (error.code !== "emailCodeCooldown") emailProblem(error); };
async function changeEmail() {
  if (noPassword()) return addPassword();
  await loadSecurity();
  ask({ icon: "mail", title: "changeEmail", boxes: [{ name: "email", label: "email", type: "email", autocomplete: "email" }, PASSWORD, ...(security?.twoFactor ? [CODE] : [])], action: "continue", async act({ email, password, code }) {
    const address = email.trim().toLowerCase();
    const finish = async (mailCode) => { await A.changeEmail(address, password, mailCode, code).catch(emailProblem); await loadSecurity(); toast("emailSaved"); };
    if (address.endsWith("@munetios.com")) return finish();
    await A.requestEmailChangeCode(address, password).catch(waits);
    setTimeout(() => ask({ icon: "mail-check", title: "changeEmail", body: words("emailCodeSent"), boxes: [MAIL_CODE], action: "save", act: ({ emailCode }) => finish(emailCode) }));
  } });
}
/** The font and accent color every Munetios app uses for this account. */
function appearance() {
  let accent = "", edited = false, forWho = null;
  const { box, input } = field("input", words("appearanceCustomFont"));
  input.maxLength = 255;
  const swatch = el("span", "svp-stg-swatch"), value = el("span");
  const pick = el("button", "mx-btn", [swatch, value]);
  pick.type = "button";
  pick.setAttribute("aria-label", words("appearanceAccent"));
  const reset = button("rotate-ccw", "appearanceDefault", () => { accent = ""; edited = true; paint(); });
  const wrong = el("p", "svp-dialog-error");
  wrong.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", "check", words("save"));
  save.type = "submit";
  const paint = () => { value.textContent = accent || words("appearanceDefault"); swatch.style.background = accent; swatch.hidden = !accent; reset.disabled = !accent; };
  input.addEventListener("input", () => { edited = true; });
  pick.addEventListener("click", () => UI.pickColor({ anchor: pick, allowReset: false, value: accent || "#8f5cff", labels: { color: words("appearanceAccent"), done: words("save") }, onPick(color) { accent = color; edited = true; paint(); } }));
  const form = el("form", "svp-stg-form", [box, row("palette", words("appearanceAccent"), el("span", "svp-account-two", [pick, reset])), wrong, buttons(save)]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const family = input.value.trim();
    wrong.textContent = "";
    if (family && !/^[\p{L}\p{M}\p{N} _.-]+$/u.test(family)) { wrong.textContent = words("appearanceInvalidFont"); return input.focus(); }
    save.disabled = true;
    try { await UI.appearance.save({ fontFamily: family, accentColor: accent }); edited = false; toast("appearanceSaved"); } catch (error) { console.error("SuperVidPlayer could not save the appearance", error); wrong.textContent = words("appearanceSaveFailed"); } finally { save.disabled = false; }
  });
  const node = card("itemAppearance", form);
  const update = () => {
    const now = UI.appearance?.get();
    node.hidden = !now;
    if (!now || edited && forWho === now.accountId) return;
    if (forWho === now.accountId && accent === now.accentColor && input.value === now.fontFamily) return;
    forWho = now.accountId; edited = false; accent = now.accentColor || ""; input.value = now.fontFamily || "";
    paint();
  };
  document.addEventListener("munetios-appearance-changed", update);
  paint();
  return { node, update };
}

/* ------------------------------------------------------------- Security */
let security = null;
async function loadSecurity() {
  try { security = await A.security.get(); } catch (error) { console.error("SuperVidPlayer could not load the account's security", error); security ??= null; }
  view?.update();
}
async function loadGoogle() {
  const id = A.state.account?.id;
  try { const found = await A.google.connection(); if (A.state.account?.id === id) google = found; } catch { /* the rest works without it */ }
  view?.update();
}
function codesDialog(codes) {
  const list = el("pre", "svp-account-codes", codes.join("\n"));
  list.dir = "ltr";
  setTimeout(() => ask({ icon: "download", title: "recoveryCodes", body: words("recoveryCodesHelp"), extra: list, action: "downloadRecoveryCodes", act() { saveFile(`${codes.join("\n")}\n`, "text/plain", "munetios-recovery-codes.txt"); } }));
}
function saveFile(content, type, name) {
  const link = el("a");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function twoFactor() {
  if (security?.twoFactor) return ask({ icon: "shield-off", title: "disable2fa", boxes: [PASSWORD, CODE], action: "disable2fa", danger: true, async act({ password, code }) { await A.security.action("disable", password, { code }).catch(need); await loadSecurity(); } });
  ask({ icon: "shield-check", title: "enable2fa", boxes: [PASSWORD], action: "continue", async act({ password }) {
    const setup = await A.security.action("setup", password).catch(need);
    const extra = el("div", "svp-account-setup");
    if (/^data:image\/gif;base64,[A-Za-z0-9+/]+=*$/.test(setup.qr || "")) { const image = el("img"); image.src = setup.qr; image.alt = words("scanAuthenticatorQr"); extra.append(image); }
    const key = field("input", words("orSetupKey"), setup.secret);
    key.input.readOnly = true;
    key.input.dir = "ltr";
    extra.append(key.box);
    setTimeout(() => ask({ icon: "key-round", title: "enable2fa", body: words("scanAuthenticatorQr"), extra, boxes: [CODE], action: "enable2fa", async act({ code }) {
      const { recoveryCodes } = await A.security.action("enable", password, { code }).catch(need);
      codesDialog(recoveryCodes);
      void loadSecurity();
    } }));
  } });
}
function recovery() {
  if (noPassword()) return addPassword();
  ask({ icon: "at-sign", title: "recoveryEmail", body: words("recoverySetupHelp"), boxes: [{ name: "email", label: "recoveryEmail", type: "email", value: security?.recoveryEmail || "" }, PASSWORD], action: "continue", async act({ email, password }) {
    const address = email.trim().toLowerCase();
    const finish = async (code) => { await A.security.action("recovery-email", password, { email: address, code }).catch(emailProblem); await loadSecurity(); toast("emailSaved"); };
    if (!address) return finish();
    await A.security.action("recovery-email/code", password, { email: address }).catch(waits);
    setTimeout(() => ask({ icon: "mail-check", title: "recoveryEmail", body: words("emailCodeSent"), boxes: [MAIL_CODE], action: "save", act: ({ emailCode }) => finish(emailCode) }));
  } });
}
function securitySection() {
  const add = button("key-round", "addPassword", addPassword, "mx-btn mx-btn-filled");
  const boxes = [["currentPassword", "current-password"], ["newPassword", "new-password"], ["confirmPassword", "new-password"]].map(([key, autocomplete], index) => {
    const made = field("input", words(key), "", index === 1 ? words("passwordWeak") : "");
    Object.assign(made.input, { type: "password", autocomplete, maxLength: 1024 });
    return made;
  });
  const [current, next, again] = boxes.map(({ input }) => input);
  const name = el("input");
  Object.assign(name, { type: "text", autocomplete: "username", hidden: true });
  const wrong = el("p", "svp-dialog-error");
  wrong.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", "check", words("changePassword"));
  save.type = "submit";
  const form = el("form", "svp-stg-form", [name, ...boxes.map(({ box }) => box), wrong, buttons(save)]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const stop = (key, input) => { wrong.textContent = words(key); input?.focus(); };
    wrong.textContent = "";
    if (!current.value) return stop("passwordWrong", current);
    if ([...next.value].length < 12) return stop("passwordWeak", next);
    if (next.value !== again.value) return stop("passwordMismatch", again);
    save.disabled = true;
    try { await A.changePassword(current.value, next.value); form.reset(); toast("passwordChanged"); void devices(); } catch (error) { console.error("SuperVidPlayer could not change the password", error); stop(error.code === "invalidCredentials" ? "passwordWrong" : "passwordFailed"); } finally { save.disabled = false; }
  });
  const factorButton = button("shield-check", "enable2fa", twoFactor), factor = row("smartphone", words("twoFactor"), factorButton);
  const codes = row("key-round", words("recoveryCodes"), button("refresh-cw", "newRecoveryCodes", () => ask({ icon: "key-round", title: "newRecoveryCodes", body: words("replaceRecoveryCodes"), boxes: [PASSWORD, { name: "code", label: "factorOrRecovery", autocomplete: "one-time-code" }], action: "continue", async act({ password, code }) { codesDialog((await A.security.action("recovery-codes", password, { code }).catch(need)).recoveryCodes); } })));
  const mail = row("at-sign", words("recoveryEmail"), button("pencil", "edit", recovery));
  const list = el("div", "", [bone("svp-stg-bone"), bone("svp-stg-bone")]);
  const others = button("log-out", "signOutOthers", () => ask({ icon: "log-out", title: "signOutOthers", body: words("confirmDevice"), action: "signOutDevice", danger: true, async act() { await A.revokeOtherSessions().catch(() => fails("revokeFailed")); await devices(); toast("othersSignedOut"); } }));
  others.hidden = true;
  let kept = "";
  async function devices() {
    try {
      const { sessions } = await A.sessions(), sign = JSON.stringify(sessions);
      others.hidden = !sessions.some((one) => !one.current);
      if (sign === kept) return;
      kept = sign;
      list.replaceChildren(...sessions.map((one) => {
        const [browser, system] = String(one.device || "Browser|Unknown").split("|");
        const text = words("deviceOn", { browser: browser === "Browser" ? words("browser") : browser, os: !system || system === "Unknown" ? words("unknownSystem") : system });
        return row(/^(iOS|Android)$/.test(system) ? "smartphone" : "monitor", text, one.current ? el("span", "svp-account-badge", words("thisDevice")) : button("log-out", "signOutDevice", () => ask({ icon: "log-out", title: "signOutDevice", body: words("confirmDevice"), action: "signOutDevice", danger: true, async act() { await A.revokeSession(one.id).catch(() => fails("revokeFailed")); await devices(); toast("deviceSignedOut"); } })), words("signedInOn", { date: A.formatTime(one.createdAt) }));
      }));
    } catch (error) {
      console.error("SuperVidPlayer could not load the devices", error);
      if (!kept) missing(list, "devicesFailed", () => void devices());
    }
  }
  const heading = card("changePassword", buttons(add), form);
  const node = el("div", "svp-stg-cards", [
    el("section", "svp-stg-card liquid-glass", row("lock", words("encryptionTitle"), null, words("encryptionBody"))),
    heading, card("", factor, codes, mail, note("recoverySetupHelp")), card("devicesTitle", list, buttons(others)),
  ]);
  return { node, load: () => { void loadSecurity(); void devices(); }, update() {
    add.parentNode.hidden = !noPassword();
    form.hidden = noPassword();
    const title = words(noPassword() ? "addPassword" : "changePassword"), top = heading.querySelector("h3");
    if (heading.said !== title) { heading.said = title; top.textContent = title; }
    name.value = A.state.account?.email || "";
    codes.hidden = !security?.twoFactor;
    factor.about(security ? words(security.twoFactor ? "enabled" : "disabled") : "");
    factorButton.disabled = !security;
    const act = words(security?.twoFactor ? "disable2fa" : "enable2fa");
    if (factorButton.said !== act) { factorButton.said = act; wordsOf(factorButton).textContent = act; }
    mail.about(security ? (security.recoveryEmail ? `${security.recoveryEmail} · ${words(security.recoveryVerified ? "recoveryVerified" : "unverified")}` : words("notSet")) : "");
  } };
}

/* ------------------------------------------------------------- Sync */
const bytes = (number) => new Intl.NumberFormat(ui.locale, { style: "unit", unit: number >= 1e9 ? "gigabyte" : number >= 1e6 ? "megabyte" : "kilobyte", maximumFractionDigits: 2 }).format(number / (number >= 1e9 ? 1e9 : number >= 1e6 ? 1e6 : 1000));
const STORED = [["documents", "itemDocuments", "#a78bfa"], ["spreadsheets", "itemSpreadsheets", "#86efac"], ["images", "itemImages", "#fb923c"], ["videos", "itemVideos", "#f472b6"], ["audio", "itemAudio", "#2dd4bf"], ["ls:search-history", "itemSearchHistory", "#67e8f9"], ["ls:appearance", "itemAppearance", "#f9a8d4"], ["ls:settings", "itemSettings", "#fcd34d"], ["ls:shortcuts", "itemShortcuts", "#6ee7b7"], ["ls:workspaces", "itemWorkspaces", "#93c5fd"]];
async function unlock() {
  try {
    const found = await A.google.connection();
    if (found.enabled && found.linked && !found.hasPassword) return location.assign(`/api/auth/google/start?${new URLSearchParams({ unlock: "1", continue: pages.account({ section: "sync" }) })}`);
  } catch { /* ask for the password then */ }
  ask({ icon: "lock-open", title: "unlockSync", body: words("unlockBody"), boxes: [PASSWORD], action: "unlockSync", async act({ password }) { await A.unlock(password).catch(() => fails("unlockFailed")); } });
}
function syncSection() {
  const now = button("refresh-cw", "syncNow", async () => {
    if (A.state.status === "locked") return unlock();
    if (!(await A.sync.now()) && A.state.status === "error") toast("syncFailed", false);
  }, "mx-btn mx-btn-filled");
  const status = row("cloud", "", now), add = button("key-round", "addPassword", addPassword);
  status.setAttribute("role", "status");
  const power = button("power", "turnOffSync", () => {
    if (!A.state.syncEnabled) return void A.sync.setEnabled(true);
    ask({ icon: "cloud-off", title: "turnOffSync", body: words("localSaving"), action: "turnOffSync", async act() { await A.sync.setEnabled(false); } });
  });
  const total = el("p", "svp-stg-note"), bar = el("div", "svp-account-storage"), legend = el("ul", "svp-account-legend");
  bar.setAttribute("role", "img");
  const own1 = options("sync");
  const node = el("div", "svp-stg-cards", [
    card("", status, buttons(add, power)), card("syncStorage", total, bar, legend, note("quotaHelp")), card("", note("settingsSyncHelp"), own1),
    card("deleteSynced", note("deleteSyncedBody"), buttons(button("cloud-off", "deleteSynced", () => ask({ icon: "cloud-off", title: "deleteSynced", body: words("deleteSyncedBody"), action: "deleteSynced", danger: true, async act() { await A.sync.reset().catch(() => fails("deleteSyncedFailed")); await storage(); toast("deleteSyncedDone"); } })))),
  ]);
  async function storage() { try { await A.sync.storage(); } catch (error) { console.error("SuperVidPlayer could not load the storage", error); if (!A.state.storage) total.textContent = words("loadFailed"); } }
  let kept = "", synced = false;
  return { node, load: () => { void storage(); if (!synced && A.state.syncEnabled && A.state.status !== "locked") { synced = true; void A.sync.now(); } }, update() {
    const state = A.state, when = state.lastSynced ? words("lastSynced", { time: A.formatTime(state.lastSynced) }) : words("notSyncedYet");
    const [name, about] = state.revocation ? [words("sessionSignedOut"), words("sessionSignInToSync")] : { paused: [words("syncOff"), words("localSaving")], full: [words("storageFull"), words("localSaving")], synced: [words("synced"), `${words("e2e")} · ${when}`], error: [words("syncFailed"), when], locked: [words("syncLocked"), words("unlockBody")] }[state.status] || [words("syncing"), words("e2e")];
    status.rename(name);
    status.about(about);
    const act = words(state.status === "locked" ? "unlockSync" : "syncNow");
    if (now.said !== act) { now.said = act; wordsOf(now).textContent = act; }
    now.disabled = ["syncing", "paused"].includes(state.status);
    const turn = words(state.syncEnabled ? "turnOffSync" : "turnOnSync");
    if (power.said !== turn) { power.said = turn; wordsOf(power).textContent = turn; }
    add.hidden = !(noPassword() && ["locked", "paused"].includes(state.status));
    own1.update();
    const sign = JSON.stringify(state.storage || "");
    if (!state.storage || kept === sign) return;
    kept = sign;
    const { used, quota, groups } = state.storage, known = new Set(STORED.map(([key]) => key));
    const other = Object.entries(groups).reduce((sum, [key, size]) => sum + (known.has(key) ? 0 : size), 0);
    total.textContent = `${bytes(used)} / ${bytes(quota)}`;
    bar.setAttribute("aria-label", total.textContent);
    const all = [...STORED, ["other", "otherItems", "#c4b5fd"]].map(([key, label, color]) => [words(label), key === "other" ? other : groups[key] || 0, color]);
    bar.replaceChildren(...all.filter(([, size]) => size).map(([, size, color]) => { const part = el("span"); part.style.cssText = `background:${color};flex-basis:${Math.min(100, (size / quota) * 100)}%`; return part; }));
    legend.replaceChildren(...all.map(([label, size, color]) => { const mark = el("span", "svp-account-dot"); mark.style.background = color; return el("li", "", [mark, el("span", "", label), el("span", "svp-stg-about", bytes(size))]); }));
  } };
}

/* ------------------------------------------------------------- Workspaces */
let remote = null;
const documents = (id) => Math.max(A.workspaces.localCounts()[id] || 0, remote?.[id] || 0);
function workspacesSection() {
  const list = el("div"), { box, input } = field("input", words("newWorkspace"));
  input.maxLength = 80;
  const make = textButton("mx-btn mx-btn-filled", "plus", words("create"));
  make.type = "submit";
  const form = el("form", "svp-account-make", [box, make]);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try { A.workspaces.create(input.value); input.value = ""; draw(); toast("wsCreated"); } catch (error) { toast(error.code === "wsNameRequired" ? "wsNameRequired" : "wsCreateFailed", false); }
  });
  let kept = "";
  function draw() {
    let all;
    try { all = A.workspaces.list().map((one) => ({ one, label: A.workspaces.label(one), count: documents(one.id), on: one.id === A.workspaces.active() })); } catch (error) { console.error("SuperVidPlayer could not load the workspaces", error); return missing(list, "wsLoadFailed", draw); }
    const sign = JSON.stringify(all);
    if (sign === kept) return;
    kept = sign;
    list.replaceChildren(...all.map(({ one, label, count, on }) => {
      // OmniWrite opens in a new tab, in this workspace
      const open = el("a", "mx-btn", [ui.icon("external-link"), el("span", "", words("open"))]);
      Object.assign(open, { href: "/omniwrite/", target: "_blank", rel: "noopener" });
      open.addEventListener("click", (event) => { try { A.workspaces.setActive(one.id); } catch (error) { event.preventDefault(); console.error("SuperVidPlayer could not open the workspace", error); toast("workspaceOpenFailed", false); } });
      const more = one.id === A.workspaces.PERSONAL ? [] : [
        button("pencil", "rename", () => ask({ icon: "pencil", title: "rename", boxes: [{ name: "name", label: "workspaceName", value: one.name, max: 80 }], action: "save", act({ name }) { try { A.workspaces.rename(one.id, name); } catch (error) { fails(error.code === "wsNameRequired" ? "wsNameRequired" : "wsRenameFailed"); } draw(); toast("wsRenamed"); } })),
        button("trash-2", "delete", () => ask({ icon: "trash-2", title: "delete", body: words("confirmDeleteWorkspace", { name: label }), action: "delete", danger: true, act() { try { A.workspaces.remove(one.id, documents(one.id)); } catch (error) { fails(["wsDeleteHasDocs", "wsDeletePersonal"].includes(error.code) ? error.code : "wsDeleteFailed"); } draw(); toast("wsDeleted"); } })),
      ];
      return el("div", "svp-account-space", [row("layers", label, on ? el("span", "svp-account-badge", words("active")) : null, words("documentsCount", { count })), buttons(open, ...more)]);
    }));
  }
  document.addEventListener("munetios-workspaces-changed", draw);
  return { node: el("div", "svp-stg-cards", [card("", note("workspacesBody"), list, form)]), update: draw, async load() { if (remote) return; try { remote = await A.sync.remoteWorkspaceCounts(); draw(); } catch { /* the ones here are counted */ } } };
}

/* ------------------------------------------------------------- Data & privacy */
function dataSection() {
  const face = flip("image", words("picturePrivacy"), () => A.state.account?.showProfilePictureToEveryone !== false, async (on) => { try { await A.updateProfilePicturePrivacy(on); } catch (error) { console.error("SuperVidPlayer could not change who sees the picture", error); toast("picturePrivacyFailed", false); } });
  const send = button("download", "export", async () => {
    try { saveFile(JSON.stringify(await A.sync.exportLocal(), null, A.settings.get("exportFormatting") === "pretty" ? 2 : 0), "application/json", `munetios-data-${new Date().toISOString().slice(0, 10)}.json`); } catch (error) { console.error("SuperVidPlayer could not export the data", error); toast("exportFailed", false); }
  });
  const takeout = el("a", "mx-btn", [ui.icon("import"), el("span", "", words("takeout"))]);
  takeout.href = "https://drive.munetios.com/drive/?import=takeout";
  const own1 = options("data");
  const remove = button("trash-2", "deleteAccount", () => ask({ icon: "trash-2", title: "deleteAccount", body: `${words("deleteAccountBody")} ${words("deleteAccountConfirm")}`, boxes: [PASSWORD, { name: "typed", label: "typeDelete" }], action: "deleteAccount", danger: true, async act({ password, typed }) {
    if (typed !== "DELETE") fails("typeDelete");
    try { await A.deleteAccount(password, typed); } catch (error) { fails(error.code === "invalidCredentials" ? "deleteAccountWrong" : "deleteAccountFailed"); }
    toast("accountDeleted");
    setTimeout(() => location.replace(pages.base), 900);
  } }), "mx-btn svp-stg-danger");
  return { node: el("div", "svp-stg-cards", [
    card("", face), card("exportTitle", note("exportBody"), buttons(send, takeout), note("settingsExportHelp"), own1), card("deleteAccount", note("deleteAccountBody"), buttons(remove)),
  ]), update() { face.update(); own1.update(); } };
}

/* ------------------------------------------------------------- what shows */
let parts, view = null;
const made = new Map();
const section = () => { const name = new URLSearchParams(location.search).get("section"); return Object.hasOwn(SECTIONS, name) ? name : ""; };
function make(name) {
  if (made.has(name)) return made.get(name);
  const [icon, key, build] = SECTIONS[name], one = build();
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
  mark.setAttribute("aria-hidden", "true");
  const back = iconButton("svp-stg-back", "arrow-left", t("back"));
  back.querySelector("icon").classList.add("mx-icon-flip");
  back.addEventListener("click", () => { pages.go(pages.account()); scrollTo({ top: 0, behavior: "instant" }); });
  const title = el("h2", "", words(key));
  title.id = `svpAccount-h-${name}`;
  title.tabIndex = -1;
  one.section = el("section", "svp-stg-section", [el("header", "svp-stg-head", [back, mark, el("div", "", [title, el("p", "", t("svpAccountLead"))])]), one.node]);
  one.section.setAttribute("aria-labelledby", title.id);
  parts.main.append(one.section);
  ui.enhance(one.section);
  made.set(name, one);
  return one;
}
let guest = null, starting = null;
/** Signed out, or it isn't known who's signed in: the headings and sections stay, and it says what to do. */
function instead(kind) {
  if (guest?.kind !== kind) {
    guest?.node.remove();
    const link = el("a", "mx-btn mx-btn-filled", [ui.icon(kind === "guest" ? "log-in" : "refresh-cw"), el("span", "", t(kind === "guest" ? "signIn" : "svpRetry"))]);
    if (kind === "guest") link.href = pages.signin({ continue: location.pathname + location.search });
    else { link.setAttribute("role", "button"); link.href = location.href; link.dataset.svpRetry = ""; link.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); starting = null; void show(); }); }
    guest = { kind, node: el("section", "svp-stg-card liquid-glass", el("div", "svp-stg-guest", [ui.icon(kind === "guest" ? "log-in" : "wifi-off"), el("p", "", kind === "guest" ? t("svpAccountGuest") : whatFailed("svpErrAccount", new TypeError("offline"))), link])) };
    parts.main.append(guest.node);
  }
  guest.node.hidden = false;
}
async function show() {
  if (!isOpen()) return;
  const open = section(), name = open || "account";
  parts.host.toggleAttribute("data-open", Boolean(open));
  for (const link of parts.nav.children) {
    if (link.dataset.section !== name) link.removeAttribute("aria-current"); else link.setAttribute("aria-current", open ? "page" : "true");
  }
  document.title = `${open ? `${words(SECTIONS[name][1])} - ` : ""}${t("svpAccountSettings")} - SuperVidPlayer`;
  if (!A.state.account && !starting) starting = A.refresh().catch(() => {});
  await starting;
  if (!isOpen() || (section() || "account") !== name) return;
  const here = A.state.account && !A.state.revocation;
  if (guest) guest.node.hidden = true;
  for (const [key, one] of made) one.section.hidden = !here || key !== name;
  if (!here) { view = null; return instead(A.state.offline && !A.state.revocation ? "offline" : "guest"); }
  const before = view;
  view = make(name);
  view.section.hidden = false;
  view.update();
  if (before !== view) view.load?.();
  if (!google) void loadGoogle();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.host = host.querySelector(".svp-stg");
  for (const [name, [icon, key]] of Object.entries(SECTIONS)) {
    const arrow = ui.icon("chevron-right");
    arrow.classList.add("mx-icon-flip", "svp-stg-arrow");
    const link = el("a", "svp-stg-link", [el("span", "svp-stg-lead", ui.icon(icon)), el("span", "", words(key)), arrow]);
    link.href = pages.account({ section: name });
    link.dataset.section = name;
    parts.nav.append(link);
  }
  ui.enhance(host);
  A.on(() => { if (isOpen() && view) { if (A.state.account && !A.state.revocation) view.update(); else { starting = Promise.resolve(); void show(); } } });
  document.addEventListener("munetios-account-settings-changed", () => view?.update());
  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  void show();
}
