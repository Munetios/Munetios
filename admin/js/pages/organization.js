// Organization: profile, domains (DNS verification), branding, administrator roles, and settings.
import { t, formatDateTime, formatDate, languages, languageName, timeZones } from "../i18n.js";
import { orgApi } from "../api.js";
import {
  h, icon, button, iconButton, badge, pageHeader, section, loadInto, empty, notice, field, input, textarea, select, checkbox, table, dialog, confirmAction,
  copyField, toastSuccess, toastError, errorText, definitionList, fileInput, readDataUrl, hashParams, setHashParams,
} from "../ui.js";
import { roleName, statusBadge, appName } from "../labels.js";

export async function render(page, ctx, [view]) {
  const views = { profile, domains, branding, roles, settings };
  return views[view]?.(page, ctx);
}

async function patchOrg(ctx, body, fallbackKey) {
  try {
    await orgApi(ctx.org.id, "", { method: "PATCH", body });
    await ctx.reloadOrg();
    toastSuccess(t("settingsSaved"));
    return true;
  } catch (error) {
    toastError(error, fallbackKey);
    return false;
  }
}

async function profile(page, ctx) {
  ctx.title(t("nav_profile"));
  const org = ctx.org;
  const canEdit = ctx.can("org.settings.manage");
  page.append(pageHeader(t("nav_profile"), { subtitle: t("profileSubtitle") }));
  const name = input({ value: org.name, maxlength: 120, disabled: !canEdit });
  const email = input({ value: org.contactEmail, type: "email", maxlength: 254, dir: "ltr", disabled: !canEdit });
  const phone = input({ value: org.contactPhone, type: "tel", maxlength: 40, disabled: !canEdit });
  const save = button(t("save"), { kind: "primary", icon: "save", onclick: async () => {
    save.disabled = true;
    await patchOrg(ctx, { name: name.value.trim(), contactEmail: email.value.trim(), contactPhone: phone.value.trim() }, "err_saveOrganization");
    save.disabled = false;
  } });
  page.append(section(t("organizationDetails"),
    h("div.ad-form-grid", field(t("organizationName"), name), field(t("contactEmail"), email, { help: t("contactEmailHelp") }), field(t("contactPhone"), phone)),
    canEdit ? h("div.ad-inline-actions", save) : null,
    definitionList([[t("organizationType"), t("type_" + org.type + "Org")], [t("primaryDomain"), org.primaryDomain || t("noneYet")], [t("created"), formatDate(org.createdAt, { year: true })], [t("organizationId"), h("span.ad-mono", org.id)]])));
  if (ctx.access.isSuper) {
    const other = org.type === "business" ? "education" : "business";
    page.append(section(t("organizationType"),
      h("p.ad-dialog-text", t("typeChangeIntro", { type: t("type_" + org.type + "Org") })),
      h("div.mu-danger-zone", button(t("switchTypeTo", { type: t("type_" + other + "Org") }), { icon: "swap_horiz", kind: "warning-outline", onclick: () => confirmAction({
        title: t("switchTypeTo", { type: t("type_" + other + "Org") }), message: t(other === "education" ? "toEducationBody" : "toBusinessBody"), confirmLabel: t("switchType"), typed: org.name, danger: true, iconName: "swap_horiz",
        run: async () => {
          await orgApi(ctx.org.id, "", { method: "PATCH", body: { type: other, confirm: org.name } });
          await ctx.reloadOrg();
          toastSuccess(t("settingsSaved"));
          ctx.navigate("home");
        },
      }).catch(error => toastError(error, "err_saveOrganization")) }))));
  }
}

async function domains(page, ctx) {
  ctx.title(t("nav_domains"));
  const manage = ctx.can("domains.manage");
  const body = h("div.ad-page");
  const add = () => {
    const domain = input({ placeholder: "example.com", maxlength: 253, dir: "ltr", spellcheck: "false", autocomplete: "off" });
    const kind = select([["secondary", t("domain_secondary")], ["alias", t("domain_alias")]], "secondary");
    dialog({
      title: t("addDomain"), iconName: "language", submitLabel: t("add"),
      body: [h("p.ad-dialog-text.mu-muted", t("addDomainIntro")), field(t("domain"), domain), field(t("domainKind"), kind, { help: t("domainKindHelp") })],
      async submit() {
        try { await orgApi(ctx.org.id, "/domains", { method: "POST", body: { domain: domain.value.trim(), kind: kind.value } }); }
        catch (error) { throw errorText(error, "err_addDomain"); }
        toastSuccess(t("domainAdded"));
        load();
        return true;
      },
    });
  };
  page.append(pageHeader(t("nav_domains"), { subtitle: t("domainsSubtitle"), actions: manage ? [button(t("addDomain"), { icon: "add", kind: "primary", onclick: add })] : [] }), body);
  const load = () => loadInto(body, () => orgApi(ctx.org.id, "/domains"), data => [
    data.domains.length ? h("div.ad-page", data.domains.map(d => h("section.mu-card.ad-section",
      h("div.ad-section-head", h("h2.mu-h-title.ad-section-title.ad-mono", d.domain), h("div.ad-tags", statusBadge(d.status), badge(t("domain_" + d.kind)))),
      d.status === "verified"
        ? h("p.mu-muted.ad-dialog-text", t("verifiedOn", { date: formatDateTime(d.verifiedAt) }))
        : h("div.ad-page",
          h("p.ad-dialog-text", t("verifyInstructions")),
          definitionList([[t("recordType"), "TXT"], [t("recordHost"), h("span.ad-mono", t("recordHostValue", { domain: d.domain }))]]),
          copyField(d.record.value, t("recordValue")),
          d.checkedAt ? h("p.mu-muted.ad-dialog-text", t("lastChecked", { time: formatDateTime(d.checkedAt) })) : null),
      manage ? h("div.ad-inline-actions",
        d.status !== "verified" ? button(t("verify"), { icon: "verified", kind: "primary", onclick: async event => {
          event.currentTarget.disabled = true;
          try { await orgApi(ctx.org.id, `/domains/${d.id}/verify`, { method: "POST", body: {} }); toastSuccess(t("domainVerified")); }
          catch (error) { toastError(error, "err_verifyDomain"); }
          load();
        } }) : null,
        d.kind !== "primary" && d.status === "verified" ? button(t("makePrimary"), { icon: "star", onclick: () => orgApi(ctx.org.id, `/domains/${d.id}`, { method: "PATCH", body: { kind: "primary" } }).then(() => { toastSuccess(t("settingsSaved")); ctx.reloadOrg(); load(); }).catch(error => toastError(error, "err_saveDomain")) }) : null,
        d.kind === "secondary" ? button(t("makeAlias"), { icon: "alternate_email", onclick: () => orgApi(ctx.org.id, `/domains/${d.id}`, { method: "PATCH", body: { kind: "alias" } }).then(load).catch(error => toastError(error, "err_saveDomain")) }) : null,
        d.kind === "alias" ? button(t("makeSecondary"), { icon: "language", onclick: () => orgApi(ctx.org.id, `/domains/${d.id}`, { method: "PATCH", body: { kind: "secondary" } }).then(load).catch(error => toastError(error, "err_saveDomain")) }) : null,
        button(t("remove"), { icon: "delete", kind: "danger-outline", onclick: () => confirmAction({
          title: t("removeDomainTitle", { domain: d.domain }), message: t("removeDomainBody"), confirmLabel: t("remove"), typed: d.status === "verified" ? d.domain : "",
          run: async () => { await orgApi(ctx.org.id, `/domains/${d.id}`, { method: "DELETE" }); toastSuccess(t("domainRemoved")); ctx.reloadOrg(); load(); },
        }).catch(error => toastError(error, "err_removeDomain")) })) : null)))
      : h("section.mu-card.ad-section", empty("language", t("noDomainsYet"), manage ? button(t("addDomain"), { icon: "add", kind: "primary", onclick: add }) : null)),
    notice(t("domainOwnership")),
    data.mailCustomDomains ? null : notice(t("mailDomainsUnavailable"), { title: t("emailRecords") }),
  ], "err_loadDomains");
  await load();
  if (page.isConnected && hashParams().get("add") && manage) { setHashParams({ add: "" }); add(); }
}

async function branding(page, ctx) {
  ctx.title(t("nav_branding"));
  const canEdit = ctx.can("org.branding.manage");
  const org = ctx.org;
  page.append(pageHeader(t("nav_branding"), { subtitle: t("brandingSubtitle") }));
  let logo = org.logo;
  let brandColor = org.brandColor || "";
  let busy = false;
  let readingLogo = false;
  const preview = h("img.ad-logo-preview", { alt: t("logoPreview"), src: logo || "/munetios-logo-icon.png" });
  const upload = canEdit ? fileInput(t("chooseLogo"), "image/png,image/webp", { help: t("logoHelp") }) : null;
  const swatch = h("span.mu-picker-swatch", { "aria-hidden": "true" });
  const hex = h("span.mu-picker-value", { dir: "ltr" });
  const color = h("button.mu-picker-field", { type: "button", "aria-label": t("brandColor"), "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => {
    window.MunetiosUI.pickColor({
      anchor: color, value: hex.textContent, allowReset: false,
      labels: { color: t("brandColor"), done: t("done"), hex: t("brandColorHex"), hue: t("brandColorHue"),
        area: t("brandColorArea"), eyedropper: t("brandColorEyedropper") },
      swatchNames: t("brandColorSwatches").split("|"),
      onPick(value) { brandColor = value.toLowerCase(); paint(); },
    });
  } }, swatch, hex);
  const remove = button(t("removeLogo"), { icon: "hide_image", onclick: () => save({ logo: null }) });
  const reset = button(t("useDefaultColor"), { icon: "format_color_reset", onclick: () => save({ brandColor: "" }) });
  const submit = button(t("saveBranding"), { kind: "primary", icon: "save", onclick: () => save({
    ...(brandColor !== (ctx.org.brandColor || "") ? { brandColor } : {}),
    ...(logo !== ctx.org.logo ? { logo } : {}),
  }) });
  function paint() {
    const displayColor = brandColor || "#8f5cff";
    swatch.style.backgroundColor = displayColor;
    hex.textContent = displayColor.toUpperCase();
    color.setAttribute("aria-label", `${t("brandColor")}, ${hex.textContent}`);
    color.disabled = !canEdit || busy;
    preview.src = logo || "/munetios-logo-icon.png";
    remove.hidden = !ctx.org.logo;
    reset.hidden = !ctx.org.brandColor && !brandColor;
    remove.disabled = reset.disabled = busy || readingLogo;
    submit.disabled = busy || readingLogo || (logo === ctx.org.logo && brandColor === (ctx.org.brandColor || ""));
    if (upload) upload.choose.disabled = busy || readingLogo;
  }
  async function save(changes) {
    if (busy || readingLogo) return;
    busy = true;
    window.MunetiosUI.closePicker();
    paint();
    try {
      if (!await patchOrg(ctx, changes, "err_saveBranding")) return;
      if ("brandColor" in changes) brandColor = ctx.org.brandColor || "";
      if ("logo" in changes) {
        logo = ctx.org.logo;
        upload.reset();
      }
    } finally {
      busy = false;
      paint();
    }
  }
  upload?.input.addEventListener("change", async () => {
    const chosen = upload.input.files[0];
    if (!chosen) return;
    if (!["image/png", "image/webp"].includes(chosen.type) || !chosen.size || chosen.size > 290_000) {
      toastError({ code: "logoInvalid" });
      upload.reset();
      return;
    }
    readingLogo = true;
    paint();
    try {
      const url = await readDataUrl(chosen);
      const image = new Image();
      image.src = url;
      await image.decode();
      logo = url;
    }
    catch { toastError({ code: "logoInvalid" }); upload.reset(); }
    finally { readingLogo = false; paint(); }
  });
  page.append(section(t("logo"), h("div.ad-branding-logo", preview, upload?.element),
    canEdit ? h("div.ad-inline-actions", remove) : null));
  page.append(section(t("brandColor"), h("p.mu-muted.ad-dialog-text", t("brandColorHelp")),
    h("div.ad-inline-actions", color, canEdit ? reset : null)));
  if (canEdit) page.append(h("div.ad-inline-actions", submit));
  page.append(notice(t("brandingWhere")));
  paint();
}

async function roles(page, ctx) {
  ctx.title(t("nav_roles"));
  const isSuper = ctx.access.isSuper;
  const body = h("div.ad-page");
  page.append(pageHeader(t("nav_roles"), { subtitle: t("rolesSubtitle"), actions: isSuper ? [button(t("createRole"), { icon: "add", kind: "primary", onclick: () => roleDialog(null) }) ] : [] }), body);
  let permissions = [];
  function roleDialog(role, readOnly = false) {
    const name = input({ value: role ? roleName(role) : "", maxlength: 80, disabled: readOnly });
    const description = textarea({ rows: 2, maxlength: 300, disabled: readOnly });
    description.value = role?.description || (role?.key ? t("roleDesc_" + role.key) : "");
    const all = role?.permissions.includes("*");
    const boxes = permissions.map(permission => checkbox(t("perm_" + permission.replace(/\./g, "_")), all || role?.permissions.includes(permission), { value: permission, disabled: readOnly }));
    dialog({
      title: readOnly ? roleName(role) : t(role ? "editRole" : "createRole"), iconName: "admin_panel_settings", size: "lg",
      submitLabel: readOnly ? "" : t(role ? "save" : "create"),
      body: [
        readOnly ? notice(t(all ? "superAdminRole" : "systemRoleNote")) : null,
        field(t("roleName"), name), field(t("description"), description),
        h("fieldset.ad-permissions", { "aria-label": t("permissions") }, boxes),
        readOnly ? null : notice(t("customRoleNote")),
      ],
      submit: readOnly ? null : async () => {
        const chosen = boxes.map(b => b.querySelector("input")).filter(box => box.checked).map(box => box.value);
        if (!name.value.trim() || !chosen.length) throw t("roleNeedsPermission");
        const payload = { name: name.value.trim(), description: description.value.trim(), permissions: chosen };
        try {
          if (role) await orgApi(ctx.org.id, `/roles/${role.id}`, { method: "PATCH", body: payload });
          else await orgApi(ctx.org.id, "/roles", { method: "POST", body: payload });
        } catch (error) { throw errorText(error, "err_saveRole"); }
        toastSuccess(t("roleSaved"));
        load();
        return true;
      },
    });
  }
  const load = () => loadInto(body, () => orgApi(ctx.org.id, "/roles"), data => {
    permissions = data.permissions;
    const wanted = hashParams().get("role");
    if (wanted) { setHashParams({ role: "" }); const role = data.roles.find(r => r.id === wanted); if (role) queueMicrotask(() => roleDialog(role, role.system || !isSuper)); }
    return [
      section(t("adminRoles"), table([
        { label: t("roleName"), render: r => h("span.ad-row-main", h("span", roleName(r)), h("span", r.description || (r.key ? t("roleDesc_" + r.key) : ""))) },
        { label: t("col_kind"), render: r => badge(t(r.system ? "systemRole" : "customRole")) },
        { label: t("col_members"), render: r => h("a.ad-link", { href: "#/directory/users" }, String(r.members)) },
        { label: "", render: r => h("div.ad-inline-actions",
          button(t(r.system || !isSuper ? "view" : "edit"), { icon: r.system || !isSuper ? "visibility" : "edit", onclick: () => roleDialog(r, r.system || !isSuper) }),
          !r.system && isSuper ? iconButton("delete", t("delete"), () => confirmAction({
            title: t("deleteRoleTitle", { name: r.name }), message: t("deleteRoleBody", { count: r.members }), confirmLabel: t("delete"),
            run: async () => { await orgApi(ctx.org.id, `/roles/${r.id}`, { method: "DELETE" }); toastSuccess(t("roleDeleted")); load(); },
          }).catch(error => toastError(error, "err_saveRole"))) : null) },
      ], data.roles, { caption: t("adminRoles") })),
      section(t("memberRoles"), h("p.mu-muted.ad-dialog-text", t("memberRolesHow")), h("ul.ad-plain-list", data.memberRoles.map(item => h("li.ad-row",
        icon({ student: "backpack", teacher: "co_present", staff: "badge", employee: "work" }[item.key] || "person"),
        h("span.ad-row-main", h("span", t("type_" + item.key)), h("span", t("membersCount", { count: item.members }))),
        h("a.mu-btn", { href: `#/directory/users?type=${item.key}` }, h("span", t("view"))))))),
      notice(t(isSuper ? "rolesEscalation" : "rolesSuperOnly")),
    ];
  }, "err_loadRoles");
  await load();
}

async function settings(page, ctx) {
  ctx.title(t("nav_settings"));
  const org = ctx.org;
  const canEdit = ctx.can("org.settings.manage");
  page.append(pageHeader(t("nav_settings"), { subtitle: t("orgSettingsSubtitle") }));
  const language = select(languages().map(item => [item.code, languageName(item.code)]), org.language, { disabled: !canEdit });
  const zone = select(timeZones().map(z => [z, z.replace(/_/g, " ")]), org.timeZone, { disabled: !canEdit });
  page.append(section(t("regional"),
    h("div.ad-form-grid", field(t("defaultLanguage"), language, { help: t("defaultLanguageHelp") }), field(t("timeZone"), zone, { help: t("timeZoneHelp") })),
    canEdit ? h("div.ad-inline-actions", button(t("save"), { kind: "primary", icon: "save", onclick: () => patchOrg(ctx, { language: language.value, timeZone: zone.value }, "err_saveOrganization") })) : null));
  const links = [
    ["apps", "nav_appAccess", "#/apps/access", "settingsLink_apps"],
    ["share", "nav_sharing", "#/data/sharing", "settingsLink_sharing"],
    ["shield", "nav_authentication", "#/security/authentication", "settingsLink_security"],
    ["password", "nav_passwordPolicies", "#/security/passwords", "settingsLink_passwords"],
    ["palette", "nav_branding", "#/organization/branding", "settingsLink_branding"],
  ];
  page.append(section(t("moreSettings"), h("ul.ad-plain-list", links.map(([iconName, label, href, desc]) => h("li",
    h("a.ad-check-item", { href }, icon(iconName), h("span.ad-row-main", h("span", t(label)), h("span", t(desc))), icon("chevron_right")))))));
  const integrations = org.settings.integrations || {};
  if (ctx.isEducation || integrations.webfilterOrgId) {
    page.append(section(t("integrations"), definitionList([
      ctx.isEducation ? [appName("classroom"), integrations.classroomSchoolId ? badge(t("linked"), "success") : t("notLinked")] : null,
      [appName("webfilter"), integrations.webfilterOrgId ? badge(t("linked"), "success") : t("notLinked")],
    ]), h("div.ad-inline-actions",
      ctx.isEducation ? h("a.mu-btn", { href: "#/education/classrooms" }, h("span", appName("classroom"))) : null,
      h("a.mu-btn", { href: ctx.isEducation ? "#/webfilter/policies" : "#/devices/browsers" }, h("span", appName("webfilter"))))));
  }
}

