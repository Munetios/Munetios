// Support: live service checks for this organization, help resources, and details to share with Munetios support.
import { t, formatNumber } from "../i18n.js";
import { orgApi } from "../api.js";
import { h, icon, pageHeader, section, loadInto, badge, definitionList, copyField, notice } from "../ui.js";

export async function render(page, ctx) {
  ctx.title(t("nav_support"));
  page.append(pageHeader(t("nav_support"), { subtitle: t("supportSubtitle") }));
  const status = h("div");
  page.append(section(t("serviceStatus"), status));
  await loadInto(status, () => orgApi(ctx.org.id, "/support"), data => [
    definitionList([
      [t("adminService"), h("div.ad-tags", badge(t("operational"), "success"), h("span.mu-muted", t("latency", { ms: formatNumber(data.database.latencyMs) })))],
      [t("driveService"), data.drive ? badge(t("connected"), "success") : badge(t("notConnected"), "warning")],
      [t("emailService"), data.mail ? badge(t("connected"), "success") : badge(t("notConnected"), "warning")],
    ]),
    data.mail ? null : notice(t("emailNotConnected"), { tone: "warning" }),
    h("p.mu-muted.ad-dialog-text", t("shareWithSupport")),
    copyField(data.organizationId, t("organizationId")),
  ], "err_loadSupport");
  page.append(section(t("helpResources"), h("ul.ad-plain-list",
    [["menu_book", "helpCenter", "/help/"], ["admin_panel_settings", "helpAdmin", "/help/#/search?q=admin"], ["school", "helpClassroom", "/help/#/c/classroom"], ["filter_alt", "helpWebFilter", "/help/#/c/webfilter"]]
      .filter(([, key]) => ctx.isEducation || !["helpClassroom", "helpWebFilter"].includes(key))
      .map(([iconName, key, href]) => h("li", h("a.ad-check-item", { href, target: "_blank", rel: "noopener" }, icon(iconName), h("span.ad-row-main", h("span", t(key)), h("span", t(key + "_desc"))), icon("open_in_new")))))));
  page.append(notice(t("supportPrivacy"), { tone: "lock" }));
}
