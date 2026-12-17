// Accept an invitation to join an organization with a personal Munetios account. Nothing the person owns moves.
import { t, formatDateTime } from "./i18n.js";
import { api } from "./api.js";
import { h, icon, button, notice, errorText, definitionList } from "./ui.js";
import { boot, show, signInLinks, tokenFromHash } from "./onboard.js";

async function start() {
  const root = await boot("joinOrganization");
  const token = tokenFromHash();
  if (!token) { show(root, h("h1.mu-h-display.ad-title", t("joinOrganization")), notice(t("err_invitationInvalid"), { tone: "warning" })); return; }
  let invitation;
  try { invitation = (await api(`/invitations/${token}`)).invitation; }
  catch (error) { show(root, h("h1.mu-h-display.ad-title", t("joinOrganization")), notice(errorText(error, "err_invitationInvalid"), { tone: "warning" })); return; }
  if (invitation.kind !== "join") { location.replace("/admin/setup" + location.hash); return; }
  const heading = h("h1.mu-h-display.ad-title", t("joinOrgTitle", { name: invitation.organization }));
  const logo = invitation.logo ? h("img.ad-onboard-logo", { src: invitation.logo, alt: "" }) : null;
  const details = definitionList([[t("invitedEmail"), invitation.email], [t("organizationType"), t("type_" + invitation.organizationType + "Org")], [t("col_expires"), formatDateTime(invitation.expiresAt)]]);
  const privacy = notice(t("joinPrivacy"), { tone: "lock" });
  let me = null;
  try { me = await api("/me"); } catch (error) { if (error.status !== 401) { show(root, heading, notice(errorText(error), { tone: "warning" })); return; } }
  if (!me) { show(root, logo, heading, details, privacy, h("p", t("joinSignIn", { email: invitation.email })), signInLinks("/admin/join")); return; }
  if (me.account.email.toLowerCase() !== invitation.email.toLowerCase()) {
    show(root, logo, heading, details, notice(t("joinWrongAccount", { signedIn: me.account.email, invited: invitation.email }), { tone: "warning" }),
      h("a.mu-btn.mu-btn-primary", { href: `/signin?add=1&continue=${encodeURIComponent("/admin/join")}${location.hash}` }, icon("switch_account"), h("span", t("useAnotherAccount"))));
    return;
  }
  const error = h("p.mu-inline-error", { role: "alert", hidden: true });
  const accept = button(t("acceptInvitation"), { kind: "primary", icon: "check", onclick: async () => {
    accept.disabled = true;
    error.hidden = true;
    try {
      const { organization } = await api("/invitations/accept", { method: "POST", body: { token } });
      history.replaceState(null, "", "/admin/join");
      show(root, h("h1.mu-h-display.ad-title", t("joinedTitle", { name: organization.name })), h("p", t("joinedBody")),
        h("div.ad-inline-actions", h("a.mu-btn.mu-btn-primary", { href: "/" }, h("span", t("openMunetios"))), h("a.mu-btn", { href: "/account/" }, h("span", t("yourAccount")))));
    } catch (err) {
      error.textContent = errorText(err, "err_acceptInvitation");
      error.hidden = false;
      accept.disabled = false;
    }
  } });
  show(root, logo, heading, h("p.mu-muted", t("joinAs", { email: me.account.email })), details, privacy, error, h("div.ad-inline-actions", accept, h("a.mu-btn", { href: "/" }, h("span", t("notNow")))));
}
start();
