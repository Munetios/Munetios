/*!
 * New SuperVidPlayer sign in and Create account (/signin and /signup), with the same Munetios accounts as every other app.
 * bootstrap.js loads it with components/signin.html.
 *
 *   ?continue=/supervidplayer-new/…   where to go afterwards (only addresses on this site)
 *   ?add=1      another account, next to the one that's signed in        ?forgot=1   starts with Forgot password
 *   ?google=…   what came back from Google (see below)                   #reset=…&email=…   the link in a reset email
 *
 * Everything the Munetios sign-in page can do is here: two-factor and recovery codes, a @munetios.com address or your own with
 * an email code, the sign-up check with letters when it's needed, and forgotten passwords and addresses.
 * Signing in with Google and accounts for a business or a school aren't offered here, on purpose. Google can still send someone
 * back here: Account settings asks it to confirm who you are if your account has no password.
 */
import "./svp-language-picker.js";
import { account as Account, birthdayText, pickBirthday, words } from "./svp-munetios.js";
import { avatar, choiceChips, confirm, el, field, iconButton, own, textButton, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const KNOWN = ["invalidCredentials", "passwordWeak", "createFailed", "tooManyAttempts", "signupRateLimited", "emailCodeRequired", "emailCodeInvalid", "emailCodeCooldown", "emailDeliveryUnavailable", "birthdayInvalid", "termsRequired", "signupChallengeInvalid", "signupCaptchaRequired", "signupCaptchaInvalid", "signupCaptchaPrompt", "passwordMismatch", "twoFactorRequired", "googleSignInFailed"];
const say = (failure) => (failure?.code === "twoFactorRequired" ? words("factorOrRecovery") : words(KNOWN.includes(failure?.code) ? failure.code : "unavailable"));
const problem = (code) => Object.assign(new Error(code), { code });

let parts;
let step = ""; // "", verify, factor, captcha, lookup, reset, code, password, session
let busy = false;
const params = () => new URLSearchParams(location.search);
const isOpen = () => pages.page() === "signin";
const creating = () => /\/signup\/?$/.test(location.pathname) || params().get("mode") === "signup";
const adding = () => params().get("add") === "1";
function destination() {
  const asked = params().get("continue") || "";
  return /^\/(?!\/)[^\s\\]*$/.test(asked) && !/^(\/supervidplayer-new)?\/sign(in|up)(?![\w-])/.test(asked) ? asked : pages.base;
}

/* ------------------------------------------------------------- pieces */
function input(label, { type = "text", autocomplete = "off", help = "", mode = "", max = 254, ltr = false } = {}) {
  const { box, input: node } = field("input", label, "", help);
  Object.assign(node, { type, autocomplete, maxLength: max, spellcheck: false });
  node.autocapitalize = "none";
  if (mode) node.inputMode = mode;
  if (ltr) node.dir = "ltr";
  const wrong = el("p", "svp-acc-error");
  wrong.setAttribute("role", "alert");
  const row = el("div", "svp-acc-field", [box, wrong]);
  if (type === "password") {
    const eye = iconButton("svp-acc-eye", "eye", words("showPassword"));
    eye.setAttribute("aria-pressed", "false");
    eye.addEventListener("click", () => {
      const show = node.type === "password";
      node.type = show ? "text" : "password";
      eye.setAttribute("aria-pressed", String(show));
      eye.setAttribute("aria-label", words(show ? "hidePassword" : "showPassword"));
      eye.querySelector("icon").replaceWith(ui.icon(show ? "eye-off" : "eye"));
    });
    row.append(eye);
    row.classList.add("has-eye");
  }
  const made = { node: row, input: node, get value() { return node.value; }, set value(value) { node.value = value; }, wrong(key) { wrong.textContent = key ? words(key) : ""; node.setAttribute("aria-invalid", String(Boolean(key))); return Boolean(key); } };
  node.addEventListener("input", () => made.wrong(""));
  return made;
}
const button = (icon, text, act, className = "mx-btn") => { const node = textButton(className, icon, text); if (act) node.addEventListener("click", act); return node; };
const quiet = (icon, key, act) => button(icon, words(key), act, "mx-btn mx-btn-text");
/** One step: its fields, and what its main button does. */
function panel(names, content, icon, action, act) {
  const error = el("p", "svp-acc-error is-form");
  error.setAttribute("role", "alert");
  const submit = textButton("mx-btn mx-btn-filled svp-acc-submit", icon, action);
  submit.type = "submit";
  const form = el("form", "svp-acc-form", [...content, error, submit]);
  form.noValidate = true;
  Object.assign(form, { names, error, submit });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error.textContent = "";
    submit.disabled = true;
    form.setAttribute("aria-busy", "true");
    wordsOf(submit).textContent = words("working");
    try { await act(); } catch (failure) {
      if (!KNOWN.includes(failure?.code)) console.error("SuperVidPlayer could not sign in", failure);
      if (failure?.code !== "shown") error.textContent = say(failure);
    } finally {
      busy = submit.disabled = false;
      form.removeAttribute("aria-busy");
      wordsOf(submit).textContent = action;
    }
  });
  return form;
}
const stop = (first) => { first.input.focus(); return problem("shown"); };
const wrongEmail = (box) => { const value = box.value.trim(); return !value ? "emailRequired" : value.length > 254 || /[^\x21-\x7e]/.test(value) || !/^[^@]+@[^@]+\.[^@]+$/.test(value) ? "emailInvalid" : ""; };
/** Marks what's wrong, and goes to the first one. Each item is [box, key or ""]. */
function check(list) {
  const bad = list.filter(([box, key]) => box.wrong(key));
  if (bad.length) throw stop(bad[0][0]);
}

/* ------------------------------------------------------------- the sign-up check */
let challenge = null, asking = null;
function newChallenge(letters = false) {
  const asked = asking = Account.getSignupChallenge(letters).then((data) => {
    if (asking !== asked) return challenge;
    challenge = { ...data, ready: performance.now() + data.wait };
    for (const { box, image } of captchas) {
      box.value = "";
      box.group.hidden = !data.image;
      if (data.image) image.src = data.image; else image.removeAttribute("src");
    }
    return challenge;
  }).finally(() => { if (asking === asked) asking = null; });
  return asked;
}
const ready = async () => asking || (challenge?.expires > Date.now() ? challenge : newChallenge());
const captchas = [];
function captcha() {
  const box = input(words("signupCaptchaPrompt"), { max: 5, ltr: true });
  const image = el("img");
  image.alt = words("signupCaptchaImage");
  const again = iconButton("", "refresh-cw", words("signupCaptchaRefresh"));
  again.addEventListener("click", async () => { try { await newChallenge(true); box.input.focus(); } catch (error) { ui.toast(say(error), { type: "error" }); } });
  box.group = el("div", "svp-acc-captcha", [el("div", "svp-acc-letters", [image, again]), box.node]);
  box.group.hidden = true;
  captchas.push({ box, image });
  return box;
}
const trap = () => { const node = el("input"); Object.assign(node, { type: "text", name: "companyWebsite", tabIndex: -1, autocomplete: "off" }); const box = el("div", "svp-acc-trap", node); box.setAttribute("aria-hidden", "true"); box.input = node; return box; };
/** Some work for this device, so sign-ups can't be made by the thousands. */
async function solve(token) {
  const encoder = new TextEncoder();
  for (let work = 0; work < 1000000; work++) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(`${token}:${work}`)));
    if (hash[0] === 0 && hash[1] <= 15) return work;
  }
  throw problem("signupChallengeInvalid");
}
async function letters(box) {
  const now = await ready();
  if (now.image && !/^[a-z]{5}$/i.test(box.value.trim())) { box.input.focus(); throw problem("signupCaptchaPrompt"); }
  return now;
}
async function proof(box, hidden) {
  const now = await letters(box);
  now.work ??= await solve(now.token);
  await new Promise((done) => setTimeout(done, Math.max(0, now.ready - performance.now())));
  return { signupToken: now.token, signupWork: now.work, captchaAnswer: box.value.trim(), companyWebsite: hidden.input.value };
}
/** If the check was refused, there's a new one to answer. */
async function checked(act, box) {
  try { return await act(); } catch (error) {
    if (!["signupChallengeInvalid", "signupCaptchaRequired", "signupCaptchaInvalid"].includes(error?.code)) throw error;
    await newChallenge(Boolean(challenge?.image) || error.code === "signupCaptchaRequired");
    if (challenge.image) box.input.focus();
    throw error;
  }
}

/* ------------------------------------------------------------- steps */
const done = () => { location.assign(destination()); }; // everything loads again, as this account
function build() {
  const email = input(words("email"), { type: "email", autocomplete: "username", ltr: true });
  const password = input(words("password"), { type: "password", autocomplete: "current-password", max: 1024 });
  const factor = input(words("factorOrRecovery"), { autocomplete: "one-time-code", ltr: true });
  factor.node.hidden = true;
  const signIn = panel(["signin"], [email.node, password.node, factor.node, el("div", "svp-acc-more", [
    quiet("key-round", "forgotPassword", () => { resetEmail.value = email.value; to("reset"); }), quiet("at-sign", "forgotEmail", () => to("lookup")),
  ])], "log-in", t("signIn"), async () => {
    check([[email, wrongEmail(email)], [password, password.value ? "" : "passwordRequired"]]);
    try {
      const who = await Account.signIn({ email: email.value.trim(), password: password.value, code: factor.value.trim(), add: adding() });
      if (!who?.email) throw problem("unavailable");
      done();
    } catch (error) {
      if (error?.code === "twoFactorRequired") { factor.node.hidden = false; factor.input.focus(); }
      throw error;
    }
  });

  // Create account
  let ownEmail = false, birthday = "";
  const user = input(words("email"), { autocomplete: "username", max: 64, ltr: true });
  user.node.querySelector(".mx-field-box").append(el("span", "svp-acc-domain", "@munetios.com"));
  user.input.addEventListener("paste", (event) => {
    const full = /^([a-z0-9][a-z0-9._-]{0,63})@munetios\.com$/i.exec(event.clipboardData?.getData("text").trim() || "");
    if (full) { event.preventDefault(); user.value = full[1]; }
  });
  const other = input(words("email"), { type: "email", autocomplete: "email", ltr: true });
  const swap = quiet("mail", "useExistingEmail", () => { ownEmail = !ownEmail; paintEmail(); (ownEmail ? other : user).input.focus(); });
  const paintEmail = () => { user.node.hidden = ownEmail; other.node.hidden = !ownEmail; wordsOf(swap).textContent = words(ownEmail ? "useMunetiosEmail" : "useExistingEmail"); };
  paintEmail();
  const secret = input(words("password"), { type: "password", autocomplete: "new-password", max: 1024, help: words("passwordWeak") });
  const first = input(words("firstName"), { autocomplete: "given-name", max: 80 }), last = input(words("lastName"), { autocomplete: "family-name", max: 80 });
  const day = el("span", "", words("birthdayPlaceholder"));
  const birth = el("button", "mx-btn svp-acc-date", [ui.icon("cake"), day]);
  birth.type = "button";
  const clear = iconButton("", "x", words("birthdayClear"));
  const paintBirth = (value) => { birthday = value; day.textContent = birthdayText(value) || words("birthdayPlaceholder"); clear.hidden = !value; };
  birth.addEventListener("click", () => pickBirthday(birth, birthday, paintBirth));
  clear.addEventListener("click", () => { paintBirth(""); birth.focus(); });
  paintBirth("");
  const genders = [["", "genderUnspecified"], ["woman", "genderWoman"], ["man", "genderMan"], ["nonbinary", "genderNonbinary"]].map(([value, key]) => [value, words(key)]);
  const gender = choiceChips(words("gender"), genders, "");
  const terms = el("input");
  terms.type = "checkbox";
  const link = (key, at) => { const node = el("a", "", words(key)); Object.assign(node, { href: `https://munetios.com/policies/#${at}`, target: "_blank", rel: "noopener" }); return node; };
  const agree = el("label", "mx-check svp-acc-terms", [terms, el("span", "", words("termsAgreement").split(/(\{terms\}|\{privacyPolicy\})/).map((part) => (part === "{terms}" ? link("terms", "terms") : part === "{privacyPolicy}" ? link("privacyPolicy", "privacy") : part)))]);
  const agreeWrong = el("p", "svp-acc-error");
  agreeWrong.setAttribute("role", "alert");
  const agreed = { input: terms, wrong(key) { agreeWrong.textContent = key ? words(key) : ""; terms.setAttribute("aria-invalid", String(Boolean(key))); return Boolean(key); } };
  terms.addEventListener("change", () => agreed.wrong(""));
  const code = captcha(), hidden = trap();
  const address = () => (ownEmail ? other.value.trim().toLowerCase() : `${user.value.trim().toLowerCase()}@munetios.com`);
  const group = (key, node, help) => { const label = el("span", "svp-acc-label", words(key)); return el("div", "svp-acc-group", [label, node, help ? el("span", "svp-acc-help", words(help)) : null]); };
  async function make(emailCode) {
    const who = await checked(async () => Account.signUp({
      email: address(), password: secret.value, emailCode, add: adding(), birthday: birthday || null,
      signupProfile: { firstName: first.value, lastName: last.value, gender: gender.querySelector('[aria-pressed="true"]')?.value || "", termsAccepted: terms.checked },
      signupProof: await proof(code, hidden),
    }), code);
    if (!who?.email) throw problem("unavailable");
    done();
  }
  const signUp = panel(["signup"], [
    user.node, other.node, el("div", "svp-acc-more", swap), secret.node, el("div", "svp-acc-two", [first.node, last.node]),
    group("birthday", el("div", "svp-acc-birth", [birth, clear]), "birthdayHint"), group("gender", gender, "genderHint"), agree, agreeWrong, code.group, hidden,
  ], "user-round-plus", t("svpSignUp"), async () => {
    const box = ownEmail ? other : user;
    check([[box, ownEmail ? wrongEmail(other) : !user.value.trim() ? "emailRequired" : /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(user.value.trim()) ? "" : "emailInvalid"], [secret, !secret.value ? "passwordRequired" : [...secret.value].length < 12 ? "passwordWeak" : ""], [agreed, terms.checked ? "" : "termsRequired"]]);
    if (address().endsWith("@munetios.com")) return make();
    await letters(code);
    try { await Account.requestEmailCode(address()); } catch (error) { if (error.code !== "emailCodeCooldown") throw error; }
    sent.textContent = `${address()}: ${words("emailCodeSent")}`;
    to("verify");
  });
  const mailCode = input(words("emailCodeLabel"), { autocomplete: "one-time-code", mode: "numeric", max: 6, ltr: true });
  const sent = el("p", "svp-acc-text");
  sent.setAttribute("role", "status");
  const verify = panel(["verify"], [sent, mailCode.node, el("div", "svp-acc-more", [
    quiet("arrow-left", "back", () => to("")),
    quiet("send", "sendEmailCode", async (event) => { const node = event.currentTarget; node.disabled = true; try { await Account.requestEmailCode(address()); ui.toast(words("emailCodeSent"), { icon: "mail" }); } catch (error) { verify.error.textContent = say(error); } finally { node.disabled = false; } }),
  ])], "check", words("continue"), async () => {
    check([[mailCode, /^\d{6}$/.test(mailCode.value.trim()) ? "" : "emailCodeRequired"]]);
    try { await make(mailCode.value.trim()); } catch (error) {
      if (["signupCaptchaRequired", "signupCaptchaInvalid", "signupCaptchaPrompt"].includes(error?.code)) { to(""); signUp.error.textContent = say(error); throw problem("shown"); } // the letters are there
      throw error;
    }
  });

  // From Google, for Account settings: the two-factor code
  const googleCode = input(words("factorOrRecovery"), { autocomplete: "one-time-code", ltr: true });
  const factorStep = panel(["factor"], [googleCode.node], "check", words("continue"), async () => { location.assign((await Account.security.googleFactor(googleCode.value.trim())).continueTo || destination()); });
  // Forgotten password or address
  let proofCode = "";
  const back = () => el("div", "svp-acc-more", quiet("arrow-left", "back", () => to("")));
  const lookupEmail = input(words("recoveryEmail"), { type: "email", autocomplete: "email", ltr: true });
  const lookup = panel(["lookup"], [el("p", "svp-acc-text", words("forgotEmailPrompt")), lookupEmail.node, back()], "send", words("continue"), async () => {
    check([[lookupEmail, wrongEmail(lookupEmail)]]);
    await Account.requestForgotEmail(lookupEmail.value.trim());
    to("");
    ui.toast(words("forgotEmailSent"), { icon: "mail" });
  });
  const resetEmail = input(words("email"), { type: "email", autocomplete: "username", ltr: true });
  const reset = panel(["reset"], [el("p", "svp-acc-text", words("resetEmailPrompt")), resetEmail.node, back()], "send", words("sendEmailCode"), async () => {
    check([[resetEmail, wrongEmail(resetEmail)]]);
    await Account.requestPasswordReset(resetEmail.value.trim());
    to("code");
  });
  const resetCode = input(words("emailCodeLabel"), { autocomplete: "one-time-code", ltr: true });
  const codeStep = panel(["code"], [el("p", "svp-acc-text", words("emailCodeSent")), resetCode.node, back()], "check", words("continue"), () => {
    check([[resetCode, resetCode.value.trim() ? "" : "emailCodeRequired"]]);
    proofCode = resetCode.value.trim();
    to("password");
  });
  const fresh = input(words("newPassword"), { type: "password", autocomplete: "new-password", max: 1024, help: words("passwordWeak") }), again = input(words("confirmPassword"), { type: "password", autocomplete: "new-password", max: 1024 });
  const resetFactor = input(words("factorOrRecovery"), { autocomplete: "one-time-code", ltr: true });
  resetFactor.node.hidden = true;
  const passwordStep = panel(["password"], [fresh.node, again.node, resetFactor.node, back()], "key-round", words("resetPasswordTitle"), async () => {
    check([[fresh, [...fresh.value].length < 12 ? "passwordWeak" : ""], [again, fresh.value === again.value ? "" : "passwordMismatch"]]);
    try { await Account.resetPassword(resetEmail.value.trim(), proofCode, fresh.value, resetFactor.value.trim()); } catch (error) {
      if (error?.code === "twoFactorRequired") { resetFactor.node.hidden = false; resetFactor.input.focus(); }
      throw error;
    }
    email.value = resetEmail.value;
    password.value = "";
    to("");
    ui.toast(words("passwordResetDone"), { icon: "check" });
    password.input.focus();
  });

  const session = el("div", "svp-acc-session");
  parts.body.append(signIn, signUp, verify, factorStep, lookup, reset, codeStep, passwordStep, session);
  Object.assign(parts, { forms: [signIn, signUp, verify, factorStep, lookup, reset, codeStep, passwordStep], session, email, resetEmail, setProof(value) { proofCode = value; } });
}
/** Someone is signed in already. */
function drawSession() {
  const who = Account.state.account;
  if (!who) return;
  const go = el("a", "mx-btn mx-btn-filled", [ui.icon("arrow-right"), el("span", "", words("continue"))]);
  go.querySelector("icon").classList.add("mx-icon-flip");
  go.href = destination();
  const manage = el("a", "mx-btn", [ui.icon("settings"), el("span", "", t("svpAccountSettings"))]);
  manage.href = pages.account();
  const add = el("a", "mx-btn", [ui.icon("user-round-plus"), el("span", "", words("addAccount"))]);
  add.href = pages.signin({ add: "1", continue: destination() });
  const out = button("log-out", words("signOut"), () => signOut(out));
  const greeting = words({ woman: "signedInWoman", man: "signedInMan" }[who.gender] || "signedInNeutral");
  parts.session.replaceChildren(avatar(who.displayName || who.email, who.picture, "lg"), el("p", "svp-acc-name", own(who.displayName || who.email)), el("p", "svp-acc-text", who.displayName ? `${greeting} · ${who.email}` : greeting), el("div", "svp-acc-actions", [go, manage, add, out]));
  ui.enhance(parts.session);
}
/** Also for Account settings. */
export function signOut(returnTo) {
  if (/\bNotComeOne\b/i.test(navigator.userAgent)) return ui.toast(words("signOutUnavailable"), { type: "error" }); // the server refuses it too
  confirm({
    id: "svpSignOutModal", icon: "log-out", title: words("signOutConfirmTitle"), body: words("signOutConfirmBody"), action: words("signOut"), returnTo,
    fail: (error) => ui.toast(words(error?.code === "signOutUnavailable" ? "signOutUnavailable" : "signOutFailed"), { type: "error" }),
    async act() {
      try { await Account.signOut(); } catch (error) { if (error?.code !== "signOutPending") throw error; } // signed out here, the server hears it later
      location.assign(pages.base);
    },
  });
}

/* ------------------------------------------------------------- what shows */
const TITLES = { verify: "emailVerificationTitle", lookup: "forgotEmail", reset: "resetPasswordTitle", code: "resetPasswordTitle", password: "resetPasswordTitle" };
let drawn = "";
function paint() {
  const now = step || (creating() ? "signup" : "signin");
  for (const form of parts.forms) form.hidden = !form.names.includes(now);
  parts.session.hidden = now !== "session";
  parts.modes.hidden = Boolean(step);
  parts.lead.hidden = Boolean(step);
  if (drawn !== now) { // only when it changes, so text someone changed in the browser's tools stays
    drawn = now;
    // The keys go along, so a change of language writes the right ones again
    const own1 = TITLES[now] || (now === "session" ? "account" : ""), key = creating() ? "svpSignUp" : "signIn", lead = creating() ? "svpSignUpLead" : "svpSignInLead";
    if (own1) delete parts.title.dataset.mxI18n; else parts.title.dataset.mxI18n = key;
    parts.title.textContent = own1 ? words(own1) : t(key);
    parts.lead.dataset.mxI18n = lead;
    parts.lead.textContent = t(lead);
  }
  const keep = Object.fromEntries(["continue", "add"].map((name) => [name, params().get(name) || ""]).filter(([, value]) => value));
  for (const link of parts.modes.children) {
    const on = link.dataset.mode === (creating() ? "signup" : "signin");
    link.href = pages[link.dataset.mode](keep);
    if (on) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  if (isOpen()) document.title = `${parts.title.textContent} - SuperVidPlayer`;
}
function to(next) {
  step = next;
  for (const form of parts.forms) form.error.textContent = "";
  paint();
  [...parts.forms, parts.session].find((node) => !node.hidden)?.querySelector("input:not([type=checkbox]), a")?.focus({ preventScroll: true });
}
let last = "";
function show() {
  if (!isOpen() || location.pathname + location.search + location.hash === last) return;
  last = location.pathname + location.search + location.hash;
  const query = params(), link = new URLSearchParams(location.hash.slice(1)), google = query.get("google");
  step = "";
  if (/^[a-f0-9]{64}$/.test(link.get("reset") || "") && link.get("email")) {
    parts.setProof(link.get("reset"));
    parts.resetEmail.value = link.get("email");
    history.replaceState(history.state, "", location.pathname + location.search); // it works once, and isn't left in the address
    step = "password";
  } else if (query.get("forgot") === "1") step = "reset";
  else if (google === "factor") step = "factor";
  paint();
  if (google === "failed") parts.forms[creating() ? 1 : 0].error.textContent = words("googleSignInFailed");
  if (creating()) void ready().catch((error) => { parts.forms[1].error.textContent = say(error); });
  Account.refresh().then(({ account, revocation }) => {
    if (!account || !isOpen()) return;
    if (step === "reset" && !parts.resetEmail.value) parts.resetEmail.value = account.email;
    if (revocation) { if (!parts.email.value) parts.email.value = account.email || ""; return; }
    if (step || adding() || creating() || busy || parts.email.value) return;
    drawSession();
    step = "session";
    paint();
  }).catch(() => {});
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.modes.setAttribute("aria-label", words("modeLabel"));
  parts.private.textContent = words("privacyDetail");
  build();
  if (window.SVPStorage.blocked || navigator.cookieEnabled === false) { // signing in works, but the browser forgets it at once
    const why = el("p", "", t("svpNoSaveSignIn"));
    why.dataset.mxI18n = "svpNoSaveSignIn";
    parts.body.before(el("div", "svp-acc-note svp-acc-blocked liquid-glass", [ui.icon("info"), why]));
  }
  ui.enhance(host);
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  addEventListener("hashchange", show);
  show();
}
