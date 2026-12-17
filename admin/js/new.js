// Set up your organization: Munetios for Business or Munetios for Education, on the signed-in Munetios account.
// Creating it is idempotent: a retried submission returns the same organization.
import { t, languages, languageName, timeZones, currentLocale } from "./i18n.js";
import { api } from "./api.js";
import { h, icon, button, field, input, select, notice, errorText, errorState } from "./ui.js";
import { boot, show, signInLinks } from "./onboard.js";

const KEY = "munetios-admin-new-request";
function requestKey() {
  try {
    let key = sessionStorage.getItem(KEY);
    if (!key) { key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); sessionStorage.setItem(KEY, key); }
    return key;
  } catch {
    return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
}

async function start() {
  const root = await boot("setUpOrganization");
  let me;
  try { me = await api("/me"); }
  catch (error) {
    if (error.status === 401) {
      show(root, h("h1.mu-h-display.ad-title", t("setUpOrganization")), h("p.ad-subtitle", t("newSignedOut")), signInLinks("/admin/new" + location.search));
      return;
    }
    show(root, errorState(errorText(error), () => location.reload()));
    return;
  }
  if (me.managed) {
    show(root, h("h1.mu-h-display.ad-title", t("setUpOrganization")), notice(t("err_managedAccount"), { tone: "warning" }), h("a.mu-btn", { href: "/admin/" }, h("span", t("openAdminConsole"))));
    return;
  }
  const params = new URLSearchParams(location.search);
  let type = params.get("type") === "education" ? "education" : "business";
  const typeButtons = ["business", "education"].map(value => h("button.ad-type", { type: "button", "aria-pressed": String(type === value), dataset: { type: value }, onclick: () => {
    type = value;
    for (const b of typeButtons) b.setAttribute("aria-pressed", String(b.dataset.type === type));
  } }, icon(value === "education" ? "school" : "business_center"), h("span.ad-type-title", t(value === "education" ? "munetiosForEducation" : "munetiosForBusiness")), h("span.ad-type-text", t("typeDesc_" + value))));
  const name = input({ maxlength: 120, required: true, autocomplete: "organization" });
  const contact = input({ type: "email", value: me.account.email, maxlength: 254, dir: "ltr", autocomplete: "email" });
  const phone = input({ type: "tel", maxlength: 40, autocomplete: "tel" });
  const domain = input({ maxlength: 253, dir: "ltr", spellcheck: "false", placeholder: "example.com" });
  const language = select(languages().map(item => [item.code, languageName(item.code)]), currentLocale());
  const zoneNow = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const zone = select(timeZones().map(z => [z, z.replace(/_/g, " ")]), zoneNow);
  const error = h("p.mu-inline-error", { role: "alert", hidden: true });
  const submit = button(t("createOrganization"), { kind: "primary", icon: "add_business", type: "submit" });
  const form = h("form.ad-dialog-form", { novalidate: true },
    h("fieldset.ad-type-grid", { "aria-label": t("organizationType") }, typeButtons),
    h("div.ad-form-grid",
      h("div.ad-span", field(t("organizationName"), name)),
      field(t("contactEmail"), contact), field(t("contactPhoneOptional"), phone),
      h("div.ad-span", field(t("domainOptional"), domain, { help: t("domainOptionalHelp") })),
      field(t("defaultLanguage"), language), field(t("timeZone"), zone)),
    notice(t("newPrivacy"), { tone: "lock" }),
    error,
    h("div.ad-inline-actions", submit));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    error.hidden = true;
    if ([...name.value.trim()].length < 2) { error.textContent = t("err_orgName"); error.hidden = false; name.focus(); return; }
    submit.disabled = true;
    try {
      const { organization } = await api("/organizations", { method: "POST", body: {
        type, name: name.value.trim(), contactEmail: contact.value.trim(), contactPhone: phone.value.trim(), language: language.value, timeZone: zone.value,
        ...(domain.value.trim() ? { domain: domain.value.trim() } : {}), requestKey: requestKey(),
      } });
      try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ }
      location.assign(`/admin/?org=${encodeURIComponent(organization.id)}#/home?welcome=1`);
    } catch (err) {
      error.textContent = errorText(err, "err_createOrganization");
      error.hidden = false;
      submit.disabled = false;
    }
  });
  show(root,
    h("h1.mu-h-display.ad-title", t("setUpOrganization")),
    h("p.ad-subtitle.mu-muted", t("newIntro", { email: me.account.email })),
    form,
    me.organizations.length ? h("p.mu-muted", t("alreadyInOrgs", { count: me.organizations.length }), " ", h("a", { href: "/admin/" }, t("openAdminConsole"))) : null);
}
start();
