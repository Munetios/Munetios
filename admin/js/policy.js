// Policy editor shared by Apps, Security, Data and privacy, Devices, and Education pages.
// Shows each setting's effective value for the chosen scope (organization, unit, group, or managed user), where the
// value comes from (default, organization, unit, group, or this scope), and how Munetios applies it.
import { t, has } from "./i18n.js";
import { orgApi, query } from "./api.js";
import { h, icon, clear, loading, errorState, errorText, button, iconButton, select, toggle, input, textarea, badge, notice, toastSuccess, toastError, confirmAction } from "./ui.js";

const ENFORCED = { server: "enforced_server", launcher: "enforced_launcher", setup: "enforced_setup", record: "enforced_record", app: "enforced_app" };

export const fieldLabel = (key, field) => t(`pf_${key}_${field}`);
const fieldHelp = (key, field) => (has(`pfh_${key}_${field}`) ? t(`pfh_${key}_${field}`) : "");

// SuperVidPlayer videos and channels an administrator can list. Each turns a link, username, or ID into what's stored,
// or "" when it isn't one. The server checks again with the same rules (admin-server/catalog.js).
const VIDEO_HOSTS = ["video.munetios.com", "supervidplayer.net", "www.supervidplayer.net", "studio.supervidplayer.net"];
function videoLink(raw) {
  try {
    const url = new URL(/^https?:/i.test(raw) ? raw : "https://" + raw);
    return VIDEO_HOSTS.includes(url.hostname) ? url : null;
  } catch { return null; }
}
const LIST_ITEMS = {
  video(raw) {
    if (/^[a-z0-9_-]+$/i.test(raw)) return raw;
    const url = videoLink(raw);
    const id = url && /^\/(?:supervidplayer\/)?(?:watch|shorts)\/?$/.test(url.pathname) ? url.searchParams.get("v") || url.searchParams.get("video") || "" : "";
    return /^[a-z0-9_-]+$/i.test(id) ? id : "";
  },
  channel(raw) {
    const url = raw.includes("/") ? videoLink(raw) : null;
    if (url) {
      const path = /^\/(?:supervidplayer\/)?(?:(@[^/]+)|channel(?:\/([^/]+))?)\/?$/i.exec(url.pathname);
      try { raw = path ? decodeURIComponent(path[1] || path[2] || url.searchParams.get("id") || url.searchParams.get("key") || "") : ""; } catch { raw = ""; }
    }
    return /^@?[a-z0-9._-]+$/i.test(raw) ? raw.toLowerCase() : "";
  },
};

// A list setting: a box that takes any number of links or IDs, and the entries with a button to remove each one.
function listEditor(label, spec, current, onChange, disabled) {
  let items = [...current];
  const message = h("p.ad-list-message", { role: "alert", hidden: true });
  const entries = h("ul.ad-plain-list.ad-list-entries", { "aria-label": label });
  const box = textarea({ rows: 2, "aria-label": label, placeholder: t("listHint_" + spec.items), spellcheck: "false", autocapitalize: "off", dir: "auto" });
  const draw = () => clear(entries, items.length ? items.map(item => h("li.ad-row", icon(spec.items === "video" ? "smart_display" : "account_circle"),
    h("span.ad-row-main", h("span", { translate: "no", dir: "ltr" }, item)),
    disabled ? null : iconButton("close", t("listRemove", { item }), () => { items = items.filter(other => other !== item); changed(); box.focus(); }))) : h("li.mu-muted", t("listEmpty")));
  const changed = () => { draw(); onChange(items.length === current.length && items.every(item => current.includes(item)) ? current : items); };
  // Adds what's in the box; whatever isn't a link or ID stays there with an explanation. True when nothing was refused.
  const add = () => {
    const refused = [];
    const before = items.length;
    for (const raw of box.value.split(/[\s,]+/).filter(Boolean)) {
      const item = LIST_ITEMS[spec.items](raw);
      if (!item) refused.push(raw); else if (!items.includes(item)) items.push(item);
    }
    box.value = refused.join("\n");
    box.classList.toggle("is-invalid", refused.length > 0);
    message.hidden = !refused.length;
    message.textContent = refused.length ? t("listInvalid_" + spec.items, { items: refused.join(", ") }) : "";
    if (items.length !== before) changed();
    return !refused.length;
  };
  draw();
  const node = h("div.ad-list-editor", disabled ? null : [box, message, h("div.ad-inline-actions", button(t("listAdd"), { icon: "add", onclick: () => { add(); box.focus(); } }))], entries);
  return { node, add, box };
}

function sourceText(source) {
  if (!source || source.scopeType === "default") return t("source_default");
  if (source.scopeType === "org") return t("source_org");
  if (source.scopeType === "ou") return t("source_ou", { name: source.name || "" });
  if (source.scopeType === "group") return t("source_group", { name: source.name || "" });
  return t("source_user");
}

/**
 * renderPolicy(container, ctx, key, { fields, title, description, scopes, scope })
 *  fields: subset of the policy's fields to show (default all). scopes: scope types offered (default the policy's own).
 *  scope: { scopeType, scopeId } to open first. onScopeChange(scope): called whenever a scope is chosen and loaded.
 */
export async function renderPolicy(container, ctx, key, options = {}) {
  const definition = ctx.catalog.policies.find(item => item.key === key);
  if (!definition) return;
  const canManage = ctx.can(definition.permission + ".manage");
  const scopes = (options.scopes || definition.scopes).filter(scope => definition.scopes.includes(scope));
  const state = { scopeType: options.scope?.scopeType || "org", scopeId: options.scope?.scopeId || "", label: options.scope?.label || "" };
  const fields = (options.fields || Object.keys(definition.fields)).filter(field => definition.fields[field]);
  const scopeBar = h("div.ad-scope");
  const body = h("div");
  const card = h("section.mu-card.ad-section",
    h("div.ad-section-head", h("h2.mu-h-title.ad-section-title", options.title || t("policy_" + key)), canManage ? null : badge(t("viewOnly"))),
    options.description ? h("p.mu-muted.ad-dialog-text", options.description) : null,
    scopes.length > 1 ? scopeBar : null,
    body);
  container.appendChild(card);

  // Targets for unit, group, and user scopes are loaded when first needed.
  const targets = {};
  async function targetList(scopeType) {
    if (targets[scopeType]) return targets[scopeType];
    if (scopeType === "ou") {
      const { units } = await orgApi(ctx.org.id, "/ous");
      const byId = new Map(units.map(unit => [unit.id, unit]));
      const path = unit => { const names = []; let at = unit; while (at) { names.unshift(at.name); at = at.parentId ? byId.get(at.parentId) : null; } return names.join(" / "); };
      targets.ou = units.filter(unit => unit.parentId).map(unit => [unit.id, path(unit)]).sort((a, b) => a[1].localeCompare(b[1]));
    } else if (scopeType === "group") {
      const { groups } = await orgApi(ctx.org.id, "/groups");
      targets.group = groups.map(group => [group.id, group.name]);
    }
    return targets[scopeType] || [];
  }

  async function drawScopeBar() {
    if (scopes.length < 2) return;
    const segmented = h("div.mu-segmented", { role: "group", "aria-label": t("applyTo") }, scopes.map(scope =>
      h("button", { type: "button", "aria-pressed": String(state.scopeType === scope), onclick: async () => {
        if (state.scopeType === scope) return;
        state.scopeType = scope; state.scopeId = ""; state.label = "";
        await drawScopeBar();
        if (scope === "org") load();
        else clear(body, h("p.mu-muted", t(scope === "user" ? "pickUserFirst" : "pickScopeFirst")));
      } }, t("scope_" + scope))));
    const parts = [segmented];
    if (state.scopeType === "ou" || state.scopeType === "group") {
      let list = [];
      try { list = await targetList(state.scopeType); } catch (error) { toastError(error, "err_loadPolicy"); }
      if (!list.length) parts.push(h("span.mu-muted", t(state.scopeType === "ou" ? "noUnitsYet" : "noGroupsYet")));
      else {
        const picker = select([["", t(state.scopeType === "ou" ? "chooseUnit" : "chooseGroup")], ...list], state.scopeId, { "aria-label": t(state.scopeType === "ou" ? "chooseUnit" : "chooseGroup"), class: "ad-filter" });
        picker.addEventListener("change", () => { state.scopeId = picker.value; if (state.scopeId) load(); else clear(body); });
        parts.push(picker);
      }
    } else if (state.scopeType === "user") {
      const results = h("div.ad-inline-actions");
      const search = input({ type: "search", placeholder: t("findManagedUser"), "aria-label": t("findManagedUser"), maxlength: 40 });
      let timer = 0;
      const find = async () => {
        const q = search.value.trim();
        if (!q) { clear(results); return; }
        try {
          const { users } = await orgApi(ctx.org.id, "/users" + query({ q, kind: "managed", pageSize: 10 }));
          clear(results, users.length ? users.map(user => button(user.email, { kind: state.scopeId === user.id ? "primary" : "", onclick: () => {
            state.scopeId = user.id; state.label = user.email; clear(results, badge(user.email)); load();
          } })) : h("span.mu-muted", t("noManagedMatch")));
        } catch (error) { toastError(error, "err_loadUsers"); }
      };
      search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(find, 300); });
      if (state.label) results.appendChild(badge(state.label));
      parts.push(h("label.mu-search.ad-search", icon("person_search"), search), results);
    }
    clear(scopeBar, parts);
  }

  async function load() {
    options.onScopeChange?.({ ...state });
    clear(body, loading());
    let data;
    try {
      data = await orgApi(ctx.org.id, `/policies/${key}` + query({ scopeType: state.scopeType, scopeId: state.scopeId }));
    } catch (error) {
      clear(body, errorState(errorText(error, "err_loadPolicy"), load));
      return;
    }
    draw(data);
  }

  function draw(data) {
    const local = data.local || {};
    const changes = {};
    const isOrg = state.scopeType === "org";
    const save = button(t("save"), { kind: "primary", icon: "save", disabled: true });
    const lists = [];
    const rows = fields.map(field => {
      const spec = definition.fields[field];
      const current = data.effective[field];
      const onChange = value => {
        if (value === current) delete changes[field]; else changes[field] = value;
        save.disabled = !Object.keys(changes).length;
      };
      let control;
      const label = fieldLabel(key, field);
      if (spec.type === "bool") control = toggle(label, current, event => onChange(event.target.checked), { disabled: !canManage });
      else if (spec.type === "int") {
        control = input({ type: "number", min: spec.min, max: spec.max, step: 1, value: current, "aria-label": label, disabled: !canManage, inputmode: "numeric" });
        control.addEventListener("input", () => {
          const value = Number(control.value);
          const valid = Number.isInteger(value) && value >= spec.min && value <= spec.max;
          control.classList.toggle("is-invalid", !valid);
          if (valid) onChange(value); else { delete changes[field]; save.disabled = !Object.keys(changes).length; }
        });
      } else if (spec.type === "list") {
        const editor = listEditor(label, spec, current, onChange, !canManage);
        // Text still in the box counts as a change, so Save adds it instead of losing it.
        editor.box.addEventListener("input", () => { save.disabled = !Object.keys(changes).length && !lists.some(list => list.box.value.trim()); });
        lists.push(editor);
        control = editor.node;
      } else {
        control = select(spec.values.map(value => [value, t(`pv_${key}_${field}_${value}`)]), current, { "aria-label": label, disabled: !canManage });
        control.addEventListener("change", () => onChange(control.value));
      }
      const source = data.sources[field];
      const setHere = field in local && source?.scopeType === state.scopeType;
      return h("div.ad-policy-row" + (spec.type === "list" ? ".ad-policy-row-list" : ""),
        h("div.ad-policy-text",
          h("span", label),
          fieldHelp(key, field) ? h("span", fieldHelp(key, field)) : null,
          h("div.ad-policy-meta",
            h("span" + (setHere ? ".ad-source-local" : ".ad-source"), setHere ? t("source_here") : sourceText(source)),
            spec.type === "int" ? h("span.ad-source", t("rangeHint", { min: spec.min, max: spec.max })) : null,
            badge(t(ENFORCED[spec.enforced] || "enforced_server"), spec.enforced === "server" ? "success" : ""))),
        h("div.ad-policy-control", control));
    });
    save.addEventListener("click", async () => {
      const refused = lists.filter(list => !list.add());
      if (refused.length) { refused[0].box.focus(); return; }
      save.disabled = true;
      if (!Object.keys(changes).length) return;
      // The organization level stores a full policy; other scopes store only the fields they override.
      const value = isOrg ? changes : { ...local, ...changes };
      try {
        await orgApi(ctx.org.id, `/policies/${key}`, { method: "PUT", body: { scopeType: state.scopeType, scopeId: state.scopeId, value } });
        toastSuccess(t("policySaved"));
        options.onSaved?.();
        load();
      } catch (error) {
        save.disabled = false;
        toastError(error, key === "apps" ? "err_updateAppAccess" : "err_savePolicy");
      }
    });
    const reset = !isOrg && Object.keys(local).length && canManage ? button(t("useInherited"), { icon: "undo", onclick: () => confirmAction({
      title: t("useInheritedTitle"), message: t("useInheritedBody"), confirmLabel: t("useInherited"), danger: false, iconName: "undo",
      async run() {
        await orgApi(ctx.org.id, `/policies/${key}` + query({ scopeType: state.scopeType, scopeId: state.scopeId }), { method: "DELETE" });
        toastSuccess(t("policySaved"));
        load();
      },
    }).catch(error => toastError(error, "err_savePolicy")) }) : null;
    const overrides = isOrg && data.overrides.length ? h("div",
      h("p.mu-muted.ad-dialog-text", t("overridesHere", { count: data.overrides.length })),
      h("ul.ad-plain-list", data.overrides.map(item => h("li.ad-row", icon(item.scopeType === "ou" ? "account_tree" : item.scopeType === "group" ? "group" : "person"),
        h("span.ad-row-main", h("span", item.name || t("scope_" + item.scopeType)), h("span", item.fields.map(field => fieldLabel(key, field)).join(", "))))))) : null;
    clear(body,
      state.scopeType === "user" ? notice(t("userScopeNote")) : null,
      h("div.ad-policy-list", rows),
      canManage ? h("div.ad-inline-actions", save, reset) : null,
      overrides);
  }

  await drawScopeBar();
  if (state.scopeType === "org" || state.scopeId) await load();
  else clear(body, h("p.mu-muted", t("pickScopeFirst")));
}
