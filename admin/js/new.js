// Set up your organization: Munetios for Business or Munetios for Education.
// Signed in, the organization is created on that account. Signed out, the page includes the sign-up form, so the
// administrator account and the organization are created here in one flow (no separate personal sign-up first).
// The password never leaves this device: the Munetios account client derives the sign-in secret and creates the
// encryption keys in the browser, exactly like Munetios sign-up. Creating the organization is idempotent: a retried
// submission returns the same organization.
import { t, languages, languageName, timeZones, currentLocale } from "./i18n.js";
import { api } from "./api.js";
import { h, icon, button, field, input, select, notice, errorText, errorState } from "./ui.js";
import { boot, show, waitForAccount } from "./onboard.js";

const KEY = "munetios-admin-new-request";
const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function requestKey() {
  try {
    let key = sessionStorage.getItem(KEY);
    if (!key) { key = newKey(); sessionStorage.setItem(KEY, key); }
    return key;
  } catch {
    return newKey();
  }
}

// Sign-up wording comes from the Munetios sign-in catalog (/signin/translations.js), so both sign-up forms say the same thing.
function signupStrings() {
  const catalogs = window.MunetiosSigninTranslations || {};
  const locale = currentLocale();
  const base = locale.split("-")[0];
  const match = catalogs[locale] || catalogs[Object.keys(catalogs).find(code => code.split("-")[0] === base)] || catalogs["en-US"] || {};
  const english = catalogs["en-US"] || {};
  return key => match[key] ?? english[key] ?? key;
}

const isInternal = email => /@munetios\.com$/i.test(email);
const validEmail = email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
const SIGNUP_ERRORS = new Set(["emailCodeRequired", "emailCodeInvalid", "emailCodeCooldown", "emailDeliveryUnavailable", "passwordWeak", "createFailed",
  "termsRequired", "signupRateLimited", "signupChallengeInvalid", "signupCaptchaRequired", "signupCaptchaInvalid", "signupCaptchaPrompt"]);
const CHALLENGE_ERRORS = new Set(["signupChallengeInvalid", "signupCaptchaRequired", "signupCaptchaInvalid"]);

async function start() {
  const root = await boot("setUpOrganization");
  let me = null;
  try { me = await api("/me"); }
  catch (error) {
    if (error.status !== 401) { show(root, errorState(errorText(error), () => location.reload())); return; }
  }
  if (me?.managed) {
    show(root, h("h1.mu-h-display.ad-title", t("setUpOrganization")), notice(t("err_managedAccount"), { tone: "warning" }), h("a.mu-btn", { href: "/admin/" }, h("span", t("openAdminConsole"))));
    return;
  }

  /* ------------------------------------------------------------ organization */
  const params = new URLSearchParams(location.search);
  let type = params.get("type") === "education" ? "education" : "business";
  const typeButtons = ["business", "education"].map(value => h("button.ad-type", { type: "button", "aria-pressed": String(type === value), dataset: { type: value }, onclick: () => {
    type = value;
    for (const b of typeButtons) b.setAttribute("aria-pressed", String(b.dataset.type === type));
  } }, icon(value === "education" ? "school" : "business_center"), h("span.ad-type-title", t(value === "education" ? "munetiosForEducation" : "munetiosForBusiness")), h("span.ad-type-text", t("typeDesc_" + value))));
  const name = input({ maxlength: 120, required: true, autocomplete: "organization" });
  const contact = me ? input({ type: "email", value: me.account.email, maxlength: 254, dir: "ltr", autocomplete: "email" }) : null;
  const phone = input({ type: "tel", maxlength: 40, autocomplete: "tel" });
  const domain = input({ maxlength: 253, dir: "ltr", spellcheck: "false", placeholder: "example.com" });
  const language = select(languages().map(item => [item.code, languageName(item.code)]), currentLocale());
  const zoneNow = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const zone = select(timeZones().map(z => [z, z.replace(/_/g, " ")]), zoneNow);
  const organizationFields = h("div.ad-form-grid",
    h("div.ad-span", field(t("organizationName"), name)),
    contact ? field(t("contactEmail"), contact) : null, field(t("contactPhoneOptional"), phone),
    h("div.ad-span", field(t("domainOptional"), domain, { help: t("domainOptionalHelp") })),
    field(t("defaultLanguage"), language), field(t("timeZone"), zone));

  /* ------------------------------------------------------- administrator sign-up */
  const S = signupStrings();
  const signup = me ? null : adminSignup(S);

  const error = h("p.mu-inline-error", { role: "alert", hidden: true });
  const submitLabel = h("span", t(me ? "createOrganization" : "continueSetup"));
  const submit = h("button.mu-btn.mu-btn-primary", { type: "submit" }, icon(me ? "add_business" : "arrow_forward"), submitLabel);
  const form = h("form.ad-dialog-form", { novalidate: true },
    signup ? h("section.ad-new-section", { "aria-labelledby": "adNewAccount" },
      h("h2.mu-h-title.ad-new-heading", { id: "adNewAccount" }, t("adminAccount")),
      h("p.mu-muted", t("adminAccountIntro")),
      signup.fields) : null,
    h("section.ad-new-section", { "aria-labelledby": "adNewOrg" },
      signup ? h("h2.mu-h-title.ad-new-heading", { id: "adNewOrg" }, t("yourOrganization")) : null,
      h("fieldset.ad-type-grid", { "aria-label": t("organizationType") }, typeButtons),
      organizationFields),
    signup ? signup.codeStep : null,
    notice(t("newPrivacy"), { tone: "lock" }),
    signup ? notice(t("setupKeysNote"), { tone: "lock" }) : null,
    error,
    h("div.ad-inline-actions", submit));

  const fail = (message, focus) => { error.textContent = message; error.hidden = false; (focus || error).focus?.(); };
  let busy = false;
  let accountEmail = me?.account.email || "";
  function paintSubmit() {
    const finalStep = !signup || signup.ready();
    submitLabel.textContent = t(finalStep ? "createOrganization" : "continueSetup");
    submit.querySelector(".mu-icon").textContent = finalStep ? "add_business" : "arrow_forward";
  }
  signup?.onChange(paintSubmit);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    error.hidden = true;
    if ([...name.value.trim()].length < 2) return fail(t("err_orgName"), name);
    if (signup && !signup.created) {
      const invalid = signup.validate();
      if (invalid) return fail(invalid.message, invalid.focus);
    }
    busy = true;
    submit.disabled = true;
    form.setAttribute("aria-busy", "true");
    try {
      if (signup && !signup.created) {
        // First step: send the email code (Munetios addresses skip it). Second step: create the account.
        if (!signup.ready()) { await signup.sendCode(); paintSubmit(); return; }
        accountEmail = (await signup.create()).email;
        paintSubmit();
      }
      const { organization } = await api("/organizations", { method: "POST", body: {
        type, name: name.value.trim(), contactEmail: contact ? contact.value.trim() : accountEmail, contactPhone: phone.value.trim(), language: language.value, timeZone: zone.value,
        ...(domain.value.trim() ? { domain: domain.value.trim() } : {}), requestKey: requestKey(),
      } });
      try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ }
      location.assign(`/admin/?org=${encodeURIComponent(organization.id)}#/home?welcome=1`);
    } catch (err) {
      const code = err?.code;
      if (signup && !signup.created && CHALLENGE_ERRORS.has(code)) await signup.reloadChallenge(code === "signupCaptchaRequired").catch(() => {});
      if (signup && !signup.created && SIGNUP_ERRORS.has(code)) fail(S(code), signup.focusFor(code));
      else fail(errorText(err, signup?.created ? "err_createOrganization" : "err_createAccount"));
    } finally {
      busy = false;
      submit.disabled = false;
      form.removeAttribute("aria-busy");
    }
  });

  show(root,
    h("h1.mu-h-display.ad-title", t("setUpOrganization")),
    me ? h("p.ad-subtitle.mu-muted", t("newIntro", { email: me.account.email }))
      : h("p.ad-subtitle.mu-muted", t("newSignedOutIntro"), " ", h("a", { href: `/signin?continue=${encodeURIComponent("/admin/new" + location.search)}` }, t("haveAccountSignIn"))),
    form,
    me?.organizations.length ? h("p.mu-muted", t("alreadyInOrgs", { count: me.organizations.length }), " ", h("a", { href: "/admin/" }, t("openAdminConsole"))) : null);
  signup?.preload();
}

// The administrator's Munetios account: the same fields, checks, and anti-abuse proof as Munetios sign-up.
function adminSignup(S) {
  const listeners = [];
  const changed = () => listeners.forEach(listener => listener());
  const firstName = input({ maxlength: 80, autocomplete: "given-name" });
  const lastName = input({ maxlength: 80, autocomplete: "family-name" });
  const email = input({ type: "email", maxlength: 254, dir: "ltr", autocomplete: "email", spellcheck: "false", required: true });
  const password = input({ type: "password", minlength: 12, maxlength: 256, autocomplete: "new-password", required: true });
  const reveal = h("input", { type: "checkbox", onchange: event => { password.type = event.target.checked ? "text" : "password"; } });
  const terms = h("input", { type: "checkbox", required: true });
  const termsLinks = {
    terms: h("a", { href: "https://munetios.com/policies/#terms", target: "_blank", rel: "noopener noreferrer" }, S("terms")),
    privacyPolicy: h("a", { href: "https://munetios.com/policies/#privacy", target: "_blank", rel: "noopener noreferrer" }, S("privacyPolicy")),
  };
  const termsText = h("span", ...S("termsAgreement").split(/\{(terms|privacyPolicy)\}/).map(part => termsLinks[part] || part));
  // A field people never see; automated sign-ups fill it in.
  const trap = h("input", { type: "text", name: "companyWebsite", tabindex: "-1", autocomplete: "off" });
  const captchaImage = h("img.ad-captcha-image", { alt: S("signupCaptchaImage"), width: 200, height: 64 });
  const captchaAnswer = input({ maxlength: 5, autocomplete: "off", spellcheck: "false", dir: "ltr", autocapitalize: "off" });
  const captchaRefresh = h("button.mu-icon-btn", { type: "button", "aria-label": S("signupCaptchaRefresh"), title: S("signupCaptchaRefresh") }, icon("refresh"));
  const captcha = h("div.mu-field.ad-captcha", { hidden: true },
    h("label.mu-field-label", { for: "adCaptcha" }, S("signupCaptchaPrompt")),
    h("div.ad-captcha-row", captchaImage, captchaRefresh), captchaAnswer);
  captchaAnswer.id = "adCaptcha";
  const accountInputs = [firstName, lastName, email, password, reveal, terms, captchaAnswer];

  const code = input({ inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, dir: "ltr", pattern: "[0-9]{6}" });
  const codeSent = h("p.mu-muted", { role: "status" });
  const resend = h("button.mu-btn.mu-btn-ghost", { type: "button" }, icon("send"), h("span", S("sendEmailCode")));
  const edit = h("button.mu-btn.mu-btn-ghost", { type: "button" }, icon("edit"), h("span", t("changeDetails")));
  const codeStep = h("section.ad-new-section.ad-code-step", { hidden: true, "aria-label": S("emailCodeLabel") },
    codeSent,
    field(S("emailCodeLabel"), code),
    h("div.ad-inline-actions", resend, edit));

  let verifying = false;
  let challenge = null;
  let challengeRequest = null;
  const state = { created: false };
  const address = () => email.value.trim().toLowerCase();

  function lock(locked) { for (const element of accountInputs) element.disabled = locked; }
  function setVerifying(next) {
    verifying = next;
    codeStep.hidden = !next;
    lock(next);
    if (!next) code.value = "";
    changed();
  }
  async function account() {
    const client = await waitForAccount();
    if (!client?.signUp) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
    return client;
  }
  async function loadChallenge(forceCaptcha = false) {
    const request = (async () => {
      const data = await (await account()).getSignupChallenge(forceCaptcha);
      if (challengeRequest !== request) return challenge;
      challenge = { ...data, ready: performance.now() + (data.wait || 0) };
      captchaAnswer.value = "";
      if (data.image) captchaImage.src = data.image; else captchaImage.removeAttribute("src");
      captcha.hidden = !data.image;
      return challenge;
    })().finally(() => { if (challengeRequest === request) challengeRequest = null; });
    challengeRequest = request;
    return request;
  }
  const activeChallenge = () => challengeRequest || (challenge?.expires > Date.now() ? challenge : loadChallenge());
  const validCaptcha = () => /^[a-z]{5}$/i.test(captchaAnswer.value.trim());
  async function solve(token) {
    const encoder = new TextEncoder();
    for (let work = 0; work < 1000000; work++) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token + ":" + work)));
      if (hash[0] === 0 && hash[1] <= 15) return work;
    }
    throw Object.assign(new Error("signupChallengeInvalid"), { code: "signupChallengeInvalid" });
  }
  async function proof() {
    const current = await activeChallenge();
    if (current.image && !validCaptcha()) throw Object.assign(new Error("signupCaptchaPrompt"), { code: "signupCaptchaPrompt" });
    current.work ??= await solve(current.token);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, current.ready - performance.now())));
    return { signupToken: current.token, signupWork: current.work, captchaAnswer: captchaAnswer.value.trim(), companyWebsite: trap.value };
  }

  captchaRefresh.addEventListener("click", () => { loadChallenge(true).then(() => captchaAnswer.focus()).catch(() => {}); });
  edit.addEventListener("click", () => { setVerifying(false); email.focus(); });
  resend.addEventListener("click", async () => {
    resend.disabled = true;
    try { await (await account()).requestEmailCode(address()); codeSent.textContent = S("emailCodeSent"); code.focus(); }
    catch (err) { codeSent.textContent = S(err?.code && S(err.code) !== err.code ? err.code : "emailDeliveryUnavailable"); }
    finally { resend.disabled = false; }
  });

  return {
    fields: h("div.ad-form-grid",
      field(S("firstName"), firstName), field(S("lastName"), lastName),
      h("div.ad-span", field(t("emailAddress"), email, { help: t("adminEmailHelp") })),
      h("div.ad-span", field(S("password"), password, { help: t("passwordRule", { count: 12 }) })),
      h("label.mu-check.ad-span", reveal, t("showPassword")),
      h("label.mu-check.ad-span", terms, termsText),
      h("div.ad-span", captcha),
      h("div.ad-trap", { "aria-hidden": "true" }, trap)),
    codeStep,
    get created() { return state.created; },
    onChange: listener => listeners.push(listener),
    ready: () => verifying || isInternal(address()),
    preload: () => { loadChallenge().catch(() => {}); },
    reloadChallenge: force => loadChallenge(force || Boolean(challenge?.image)),
    validate() {
      if (!validEmail(address())) return { message: S("invalidEmail") !== "invalidEmail" ? S("invalidEmail") : t("err_invalidEmail"), focus: email };
      if ([...password.value].length < 12) return { message: S("passwordWeak"), focus: password };
      if (!terms.checked) return { message: S("termsRequired"), focus: terms };
      if (!captcha.hidden && !validCaptcha()) return { message: S("signupCaptchaPrompt"), focus: captchaAnswer };
      if (verifying && !/^\d{6}$/.test(code.value.trim())) return { message: S("emailCodeRequired"), focus: code };
      return null;
    },
    focusFor: code_ => ({ emailCodeRequired: code, emailCodeInvalid: code, passwordWeak: password, termsRequired: terms,
      signupCaptchaPrompt: captchaAnswer, signupCaptchaInvalid: captchaAnswer, signupCaptchaRequired: captchaAnswer })[code_] || null,
    async sendCode() {
      const current = await activeChallenge();
      if (current.image && !validCaptcha()) throw Object.assign(new Error("signupCaptchaPrompt"), { code: "signupCaptchaPrompt" });
      try { await (await account()).requestEmailCode(address()); }
      catch (err) { if (err?.code !== "emailCodeCooldown") throw err; }
      codeSent.textContent = S("emailCodeSent");
      setVerifying(true);
      code.focus();
    },
    async create() {
      const client = await account();
      const internal = isInternal(address());
      const created = await client.signUp({
        email: address(), password: password.value,
        emailCode: internal ? undefined : code.value.trim(),
        signupProfile: { firstName: firstName.value, lastName: lastName.value, gender: "", termsAccepted: terms.checked },
        signupProof: await proof(),
      });
      if (!created?.email) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
      state.created = true;
      // The account exists and is signed in; only the organization is left. Keep the form as it is, without the account step.
      codeStep.hidden = true;
      lock(true);
      changed();
      return created;
    },
  };
}
start();
