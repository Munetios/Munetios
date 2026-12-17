// Managed account setup and administrator-started password reset. The password never leaves this device: the browser
// derives the sign-in secret and wraps a new encryption key, the same way Munetios sign-up does.
import { t, formatDateTime } from "./i18n.js";
import { api } from "./api.js";
import { h, icon, button, field, input, notice, errorText, definitionList } from "./ui.js";
import { boot, show, tokenFromHash } from "./onboard.js";

function waitForAccount() {
  return new Promise(resolve => {
    if (window.MunetiosAccount?.prepareCredentials) return resolve(window.MunetiosAccount);
    let tries = 0;
    const timer = setInterval(() => {
      if (window.MunetiosAccount?.prepareCredentials || ++tries > 100) { clearInterval(timer); resolve(window.MunetiosAccount || null); }
    }, 50);
  });
}

async function start() {
  const root = await boot("setUpAccount");
  const token = tokenFromHash();
  const title = h("h1.mu-h-display.ad-title", t("setUpAccount"));
  if (!token) { show(root, title, notice(t("err_invitationInvalid"), { tone: "warning" })); return; }
  let invitation;
  try { invitation = (await api(`/invitations/${token}`)).invitation; }
  catch (error) { show(root, title, notice(errorText(error, "err_invitationInvalid"), { tone: "warning" })); return; }
  if (invitation.kind === "join") { location.replace("/admin/join" + location.hash); return; }
  const reset = invitation.kind === "reset";
  title.textContent = t(reset ? "chooseNewPassword" : "setUpAccount");
  const min = invitation.passwordMinLength || 12;
  const displayName = reset ? null : input({ maxlength: 80, autocomplete: "name" });
  const password = input({ type: "password", minlength: min, maxlength: 256, autocomplete: "new-password", required: true });
  const confirm = input({ type: "password", minlength: min, maxlength: 256, autocomplete: "new-password", required: true });
  const show1 = h("label.mu-check", h("input", { type: "checkbox", onchange: event => { password.type = confirm.type = event.target.checked ? "text" : "password"; } }), t("showPassword"));
  const error = h("p.mu-inline-error", { role: "alert", hidden: true });
  const submit = button(t(reset ? "savePassword" : "finishSetup"), { kind: "primary", icon: "check", type: "submit" });
  const form = h("form.ad-dialog-form", { novalidate: true },
    displayName ? field(t("yourName"), displayName) : null,
    field(t("newPassword"), password, { help: t("passwordRule", { count: min }) }),
    field(t("confirmPassword"), confirm),
    show1,
    reset ? notice(t("resetKeysWarning"), { tone: "warning" }) : notice(t("setupKeysNote"), { tone: "lock" }),
    error,
    h("div.ad-inline-actions", submit));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    error.hidden = true;
    const fail = message => { error.textContent = message; error.hidden = false; };
    if ([...password.value].length < min) return fail(t("passwordRule", { count: min }));
    if (password.value !== confirm.value) return fail(t("passwordsDontMatch"));
    submit.disabled = true;
    try {
      const account = await waitForAccount();
      if (!account?.prepareCredentials) throw { code: "unavailable" };
      const credentials = await account.prepareCredentials(invitation.email, password.value);
      await api("/setup/complete", { method: "POST", body: { token, password: credentials.password, keys: credentials.keys, ...(displayName ? { displayName: displayName.value.trim() } : {}) } });
      history.replaceState(null, "", "/admin/setup");
      show(root, h("h1.mu-h-display.ad-title", t(reset ? "passwordSaved" : "accountReady")), h("p", t("signInWith", { email: invitation.email })),
        h("a.mu-btn.mu-btn-primary", { href: "/signin?continue=%2F" }, icon("login"), h("span", t("signIn"))));
    } catch (err) {
      fail(errorText(err, reset ? "err_savePassword" : "err_setup"));
      submit.disabled = false;
    }
  });
  show(root,
    invitation.logo ? h("img.ad-onboard-logo", { src: invitation.logo, alt: "" }) : null,
    title,
    h("p.mu-muted", t(reset ? "resetIntro" : "setupIntro", { name: invitation.organization })),
    definitionList([[t("emailAddress"), invitation.email], [t("col_expires"), formatDateTime(invitation.expiresAt)]]),
    form);
}
start();
