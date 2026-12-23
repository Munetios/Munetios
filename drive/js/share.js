// Sharing: people with Munetios Accounts (viewer, commenter, editor), access inherited from folders,
// ownership transfer, and optional public links (password, expiry, download restriction, revocation).
// The server enforces every permission; this dialog only asks for changes.
import { state, emit } from "./state.js";
import { get, post, patch, del, query } from "./api.js";
import { t, formatDate } from "./i18n.js";
import { el, icon, iconButton, button, dialog, select, switchControl, field, toast, errorToast, confirmDialog, avatar, menu, dateField, alertBox } from "./ui.js";
import { scopeGrants } from "./encryption.js";

const ROLES = ["viewer", "commenter", "editor"];
export async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
        const area = el("textarea", { style: "position:fixed;left:-9999px" });
        area.value = text;
        document.body.append(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
    }
}
export const appLink = item => `${location.origin}/drive/#/${item.kind === "folder" ? "folder" : "file"}/${item.id}`;

export async function openShare(item) {
    if (state.guest || item.local) return;
    if (item.kind === "shortcut" && item.targetId) item = { ...item.target, id: item.targetId };
    const d = dialog({ title: t("shareNamed", { name: item.name }), iconName: "person_add", size: "mu-dialog-lg", className: "drive-share-dialog", content: [el("span", { class: "mu-skeleton drive-skeleton-block" })] });
    const refresh = async () => {
        let data;
        try { data = await get(`/items/${item.id}/sharing`); }
        catch (error) { d.close(); errorToast("errShare", error); return; }
        d.body.replaceChildren(...render(item, data, refresh, d));
    };
    await refresh();
}

function render(item, data, refresh, d) {
    const canManage = data.role === "owner" || data.role === "editor";
    if (data.locked) return [alertBox("info", "lock", t("lockedNotShareableTitle"), t("errLockedNotShareable"))];
    const out = [];
    if (canManage) {
        const email = el("input", { class: "mu-input", type: "email", autocomplete: "email", placeholder: t("addPeoplePlaceholder"), "aria-label": t("addPeople") });
        let role = "viewer", notify = state.prefs?.sharing.notifyPeople !== false;
        const message = el("textarea", { class: "mu-textarea", rows: 2, placeholder: t("messageOptional"), "aria-label": t("message") });
        const add = async () => {
            const value = email.value.trim();
            if (!value) { email.focus(); return; }
            try {
                const encrypted = item.encryption || (["file", "folder"].includes(item.kind) && (await get(`/items/${item.id}/encryption-scope` + query({ history: true }))).items.length);
                const grants = encrypted ? await scopeGrants([item.id], [await get("/encryption/recipient" + query({ email: value }))]) : undefined;
                await post(`/items/${item.id}/permissions`, { email: value, role, notify, message: message.value.trim() || undefined, grants });
                toast(t("sharedWith", { email: value }), "success");
                emit("itemChanged", { id: item.id, shared: true });
                await refresh();
            } catch (error) { errorToast("errShare", error, add); }
        };
        email.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); void add(); } });
        out.push(el("section", { class: "drive-share-add" },
            el("div", { class: "drive-share-add-row" }, email, select(t("role"), ROLES.map(value => ({ value, label: t("role_" + value) })), role, value => { role = value; }), button(t("share"), add, { primary: true, iconName: "send" })),
            el("label", { class: "drive-inline-switch" }, switchControl(t("notifyPeople"), notify, value => { notify = value; }), el("span", { text: t("notifyPeople") })),
            message));
    }
    // Only editors and owners can inspect collaborator identities. The API also enforces this.
    if (!canManage) {
        out.push(el("div", { class: "drive-share-footer" }, button(t("done"), () => d.close(), { primary: true })));
        return out;
    }
    // People with access
    const people = el("ul", { class: "drive-people" });
    people.append(personRow(data.owner, t("role_owner"), null));
    for (const person of data.people) {
        const isMe = person.id === state.account.id;
        const control = canManage || isMe ? button(t("role_" + person.role), event => menu(event.currentTarget, [
            ...(canManage ? ROLES.map(value => ({ label: t("role_" + value), checked: person.role === value, action: () => changeRole(person, value) })) : []),
            canManage && data.role === "owner" && person.role === "editor" && item.kind !== "folder" ? "sep" : null,
            canManage && data.role === "owner" && person.role === "editor" ? { org: "drive.ownershipTransfer", icon: "manage_accounts", label: t("makeOwner"), action: () => transfer(person) } : null,
            "sep",
            { icon: "person_remove", label: isMe ? t("removeMyAccess") : t("removeAccess"), danger: true, action: () => remove(person) },
        ].filter(Boolean), { label: t("role") }), { class: "mu-btn drive-role-btn", iconName: "arrow_drop_down" }) : el("span", { class: "mu-muted", text: t("role_" + person.role) });
        people.append(personRow(person, null, control));
    }
    out.push(el("section", {}, el("h3", { class: "mu-section-label", text: t("peopleWithAccess") }), people));
    if (data.inherited.length) {
        out.push(el("section", {}, el("h3", { class: "mu-section-label", text: t("inheritedAccess") }),
            el("ul", { class: "drive-people" }, data.inherited.map(person => personRow(person, null, el("span", { class: "mu-muted", text: t("inheritedFrom", { role: t("role_" + person.role), folder: person.fromName }) }))))));
    }
    // Public links
    if (canManage) {
        const links = el("div", { class: "drive-links" });
        for (const link of data.links) links.append(linkCard(item, link, refresh));
        out.push(el("section", {}, el("h3", { class: "mu-section-label", text: t("publicLinks") }),
            el("p", { class: "mu-muted drive-dialog-text", text: data.links.length ? t("publicLinksOn") : t("restrictedOnly") }),
            links, button(t("createLink"), () => editLink(item, null, refresh), { iconName: "add_link", class: "mu-btn", "data-org-policy": "drive.publicLinks" })));
    }
    out.push(el("div", { class: "drive-share-footer" }, button(t("copyLink"), async () => { if (await copyText(appLink(item))) toast(t("linkCopied"), "success"); }, { iconName: "link" }), button(t("done"), () => d.close(), { primary: true })));
    return out;

    async function changeRole(person, value) {
        try { await patch(`/items/${item.id}/permissions/${person.id}`, { role: value }); await refresh(); }
        catch (error) { errorToast("errShare", error, () => changeRole(person, value)); }
    }
    async function remove(person) {
        const isMe = person.id === state.account.id;
        if (isMe && !(await confirmDialog({ title: t("removeMyAccess"), message: t("removeMyAccessBody"), confirm: t("remove"), danger: true }))) return;
        try {
            await del(`/items/${item.id}/permissions/${person.id}`);
            if (isMe) { d.close(); emit("refresh"); return; }
            await refresh();
        } catch (error) { errorToast("errShare", error); }
    }
    async function transfer(person) {
        if (!(await confirmDialog({ title: t("makeOwner"), message: t("makeOwnerBody", { name: person.name || person.email }), confirm: t("transfer"), danger: true }))) return;
        try { await post(`/items/${item.id}/owner`, { accountId: person.id }); toast(t("ownershipTransferred"), "success"); emit("refresh"); await refresh(); }
        catch (error) { errorToast("errShare", error); }
    }
}
function personRow(person, label, control) {
    return el("li", { class: "drive-person" }, avatar(person, 40),
        el("div", { class: "drive-person-info" }, el("span", { text: person?.name || person?.email || "" }), el("span", { class: "mu-muted", text: person?.email || "" })),
        control || el("span", { class: "mu-muted", text: label || "" }));
}
function linkCard(item, link, refresh) {
    const facts = [t("role_" + link.role), link.hasPassword ? t("passwordProtected") : null, link.expiresAt ? (link.expired ? t("expired") : t("expiresOn", { date: formatDate(link.expiresAt) })) : t("neverExpires"), link.allowDownload ? null : t("downloadsOff")].filter(Boolean);
    return el("div", { class: "drive-link mu-card" + (link.expired ? " is-expired" : "") },
        el("span", { class: "mu-icon-circle" }, icon(link.hasPassword ? "lock" : "public")),
        el("div", { class: "drive-link-info" }, el("span", { text: t("anyoneWithLink") }), el("span", { class: "mu-muted", text: facts.join(" · ") })),
        iconButton("content_copy", t("copyLink"), async () => { if (link.url && await copyText(link.url)) toast(t("linkCopied"), "success"); }),
        iconButton("edit", t("editLink"), () => editLink(item, link, refresh)),
        iconButton("link_off", t("revokeLink"), async () => {
            if (!(await confirmDialog({ title: t("revokeLink"), message: t("revokeLinkBody"), confirm: t("revoke"), danger: true }))) return;
            try { await del(`/links/${link.id}`); toast(t("linkRevoked"), "success"); emit("itemChanged", { id: item.id }); await refresh(); }
            catch (error) { errorToast("errShare", error); }
        }));
}
function editLink(item, link, refresh) {
    const days = state.prefs?.sharing.defaultLinkDays || 0;
    let role = link?.role || state.prefs?.sharing.defaultLinkRole || "viewer";
    let allowDownload = link ? link.allowDownload : state.prefs?.sharing.defaultLinkDownload !== false;
    let expires = link ? link.expiresAt : days ? Date.now() + days * 86_400_000 : null;
    let usePassword = link?.hasPassword || false;
    const password = el("input", { class: "mu-input", type: "password", autocomplete: "new-password", minlength: "4", placeholder: link?.hasPassword ? t("passwordUnchanged") : "", "aria-label": t("password") });
    const passwordField = field(t("password"), password, t("passwordHelp"));
    passwordField.hidden = !usePassword;
    const toIso = ms => { if (!ms) return ""; const date = new Date(ms); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
    const expiry = dateField(t("expiresOnLabel"), toIso(expires), value => { expires = value ? new Date(value + "T23:59:59").getTime() : null; });
    const d = dialog({
        title: link ? t("editLink") : t("createLink"), iconName: "link", size: "mu-dialog-md",
        content: [
            !link && (item.encryption || item.kind === "folder") ? el("p", { class: "mu-muted drive-dialog-text", text: t("publicLinkEncryption") }) : null,
            field(t("linkRole"), select(t("linkRole"), ["viewer", "commenter"].map(value => ({ value, label: t("role_" + value) })), role, value => { role = value; })),
            el("label", { class: "drive-inline-switch" }, switchControl(t("allowDownloads"), allowDownload, value => { allowDownload = value; }), el("span", { text: t("allowDownloads") })),
            el("p", { class: "mu-muted drive-dialog-text", text: t("downloadLimitNote") }),
            field(t("expiresOnLabel"), expiry, t("expiryHelp")),
            el("label", { class: "drive-inline-switch" }, switchControl(t("requirePassword"), usePassword, value => { usePassword = value; passwordField.hidden = !value; if (value) password.focus(); }), el("span", { text: t("requirePassword") })),
            passwordField,
        ],
        actions: [button(t("cancel"), () => d.close()), button(link ? t("save") : t("createLink"), save, { primary: true })],
    });
    async function save() {
        if (expires && expires <= Date.now()) { toast(t("errExpiryPast"), "error"); return; }
        const body = { role, allowDownload, expiresAt: expires || null };
        if (usePassword && password.value) { if (password.value.length < 4) { toast(t("errPasswordShort"), "error"); return; } body.password = password.value; }
        else if (!usePassword && link?.hasPassword) body.password = null;
        else if (usePassword && !link?.hasPassword && !password.value) { toast(t("errPasswordShort"), "error"); return; }
        try {
            if (!link && (item.encryption || item.kind === "folder")) body.grants = await scopeGrants([item.id], [], true);
            const result = link ? await patch(`/links/${link.id}`, body) : await post(`/items/${item.id}/links`, body);
            d.close();
            if (!link && result.link.url && await copyText(result.link.url)) toast(t("linkCreatedCopied"), "success");
            else toast(t("saved"), "success");
            emit("itemChanged", { id: item.id, shared: true });
            await refresh();
        } catch (error) { errorToast("errShare", error, save); }
    }
}
