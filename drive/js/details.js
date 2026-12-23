// Details panel: file information, tags and description, activity, version history, and comments.
import { state, emit, on } from "./state.js";
import { get, post, patch, put, del, contentUrl } from "./api.js";
import { t, formatBytes, formatDate } from "./i18n.js";
import { el, icon, iconButton, button, emptyState, errorToast, toast, promptDialog, confirmDialog, avatar, downloadUrl, pickFiles } from "./ui.js";
import { itemIcon } from "./views.js";
import { restoralGrants } from "./encryption.js";

const Types = window.MunetiosDriveTypes;
const pane = () => document.getElementById("detailsPane");
let currentId = null, tab = "details", handlers = {};
let showGeneration = 0;
export function setHandlers(next) { handlers = { ...handlers, ...next }; }

export function toggle(force) {
    state.detailsOpen = force ?? !state.detailsOpen;
    if (!state.detailsOpen) showGeneration++;
    pane().hidden = !state.detailsOpen;
    document.body.classList.toggle("details-open", state.detailsOpen);
    document.querySelectorAll(".drive-info-toggle").forEach(b => b.setAttribute("aria-pressed", String(state.detailsOpen)));
    if (state.detailsOpen) void show(currentId || [...state.selection][0] || state.folder?.id || null);
}
export async function openFor(item, which = "details") {
    tab = which;
    currentId = item?.id || null;
    if (!state.detailsOpen) toggle(true); else await show(currentId);
}
on("selectionChanged", items => { if (state.detailsOpen) { currentId = items.length === 1 ? items[0].id : state.folder?.id || null; void show(currentId); } });
on("toggleDetails", () => toggle());
// A new version (or a thumbnail) for the open item refreshes the panel.
on("uploaded", item => { if (state.detailsOpen && item?.id === currentId) void show(item.id); });

async function show(id) {
    const generation = ++showGeneration;
    const isCurrent = () => generation === showGeneration && state.detailsOpen;
    currentId = id || null;
    const node = pane();
    if (!id) { node.replaceChildren(header(null), emptyState("info", t("selectForDetails"), null)); return; }
    node.replaceChildren(header(null), el("div", { class: "drive-details-body" }, el("span", { class: "mu-skeleton drive-skeleton-block" })));
    let data;
    try { data = await get(`/items/${id}`); }
    catch { if (isCurrent()) node.replaceChildren(header(null), emptyState("error", t("errLoad"), null)); return; }
    if (!isCurrent()) return;
    const item = data.item;
    const tabs = [["details", t("details")]];
    if (!item.local) {
        tabs.push(["activity", t("activity")]);
        if (item.kind === "file" && !window.MunetiosOrgPolicies?.off("drive.versionHistory")) tabs.push(["versions", t("versions")]);
        tabs.push(["comments", t("comments")]);
    }
    let panel = null;
    const renderTab = (index, focus = false) => {
        const [key] = tabs[index];
        if (!isCurrent()) return;
        const active = buttons[index];
        if (focus) active.focus({ preventScroll: true });
        active.scrollIntoView({ block: "nearest", inline: "nearest" });
        if (panel && tab === key) return;
        tab = key;
        buttons.forEach((button, i) => {
            button.tabIndex = i === index ? 0 : -1;
            button.setAttribute("aria-selected", String(i === index));
        });
        const body = el("div", { id: "driveDetailsContent", class: "drive-details-body mu-scroll", role: "tabpanel", "aria-labelledby": active.id });
        if (panel) panel.replaceWith(body); else node.append(body);
        panel = body;
        if (key === "details") detailsTab(body, item, data.breadcrumbs);
        else if (key === "activity") void activityTab(body, item);
        else if (key === "versions") void versionsTab(body, item);
        else if (key === "comments") void commentsTab(body, item);
    };
    const buttons = tabs.map(([key, label], index) => el("button", {
        type: "button", role: "tab", id: "dtab-" + key, "aria-controls": "driveDetailsContent", onclick: () => renderTab(index),
    }, label));
    const tabBar = el("div", { class: "mu-tabs drive-details-tabs", role: "tablist", "aria-label": t("details") }, buttons);
    tabBar.addEventListener("keydown", event => {
        const index = buttons.indexOf(document.activeElement);
        const direction = document.documentElement.dir === "rtl" ? -1 : 1;
        const target = {
            Home: 0, End: buttons.length - 1,
            ArrowLeft: (index - direction + buttons.length) % buttons.length,
            ArrowRight: (index + direction + buttons.length) % buttons.length,
        }[event.key];
        if (!Number.isInteger(target)) return;
        event.preventDefault();
        renderTab(target, true);
    });
    node.replaceChildren(header(item), tabBar);
    renderTab(Math.max(0, tabs.findIndex(([key]) => key === tab)));
}
function header(item) {
    return el("div", { class: "drive-details-head" },
        item ? el("span", { class: "mu-icon-circle", style: item.color ? `color:${item.color}` : undefined }, icon(itemIcon(item), item.kind === "folder")) : el("span", { class: "mu-icon-circle" }, icon("info")),
        el("h2", { id: "detailsHeading", class: "drive-details-title", text: item ? item.name : t("details") }),
        iconButton("close", t("closeDetails"), () => toggle(false)));
}
const row = (label, value) => value === null || value === undefined || value === "" ? null : el("div", { class: "drive-detail-row" }, el("dt", { text: label }), el("dd", {}, value));

function detailsTab(body, item, crumbs) {
    const canEdit = item.role === "owner" || item.role === "editor";
    body.append(item.thumbnail ? el("img", { class: "drive-details-thumb", src: item.thumbnail, alt: "" }) : null);
    if (item.locked) body.append(el("div", { class: "mu-alert is-info drive-details-alert" }, icon("lock"), el("div", { class: "mu-alert-body" }, el("span", { class: "mu-alert-title", text: t("lockedE2ee") }), el("span", { class: "mu-muted", text: t("lockedExplain") }))));
    else if (item.kind === "file") {
        const protection = item.local ? "onThisDevice" : item.encryption ? "legacyEncryption" : "encryptedAtRest";
        body.append(el("p", { class: "drive-encryption-note mu-muted" }, icon(item.local ? "devices" : "shield"), t(protection)));
    }
    body.append(el("dl", { class: "drive-detail-list" },
        row(t("type"), item.kind === "folder" ? t("folder") : item.kind === "shortcut" ? t("shortcut") : `${t("category_" + item.category)}${item.ext ? " (." + item.ext + ")" : ""}`),
        item.kind !== "folder" ? row(t("size"), formatBytes(item.size)) : null,
        row(t("location"), crumbs?.length ? el("a", { href: `#/folder/${crumbs[crumbs.length - 1].id}`, text: crumbs.map(crumb => crumb.space === "root" ? t("myDrive") : crumb.name).join(" › ") }) : t("sharedWithMe")),
        row(t("owner"), item.ownedByMe ? t("me") : `${item.owner?.name || ""} ${item.owner?.email ? "(" + item.owner.email + ")" : ""}`.trim()),
        row(t("modified"), `${formatDate(item.modifiedAt, { withTime: true })}${item.modifiedBy?.name ? " · " + item.modifiedBy.name : ""}`),
        row(t("created"), formatDate(item.createdAt, { withTime: true })),
        item.sourceModified ? row(t("originalModified"), formatDate(item.sourceModified, { withTime: true })) : null,
        row(t("access"), item.shared ? t("sharedStatus") : t("privateStatus")),
        row(t("yourAccess"), t("role_" + item.role)),
        item.contentHash && !item.locked ? row(t("checksum"), el("code", { class: "drive-hash", text: item.contentHash.slice(0, 16) + "…", "data-tooltip": item.contentHash })) : null));
    // Description and tags
    const description = el("textarea", { class: "mu-textarea", rows: 3, placeholder: t("addDescription"), "aria-label": t("description"), disabled: !canEdit || undefined });
    description.value = item.description || "";
    description.addEventListener("change", async () => {
        try { await patch(`/items/${item.id}`, { description: description.value }); toast(t("saved"), "success"); emit("itemChanged", { id: item.id, description: description.value }); }
        catch (error) { errorToast("errSave", error); }
    });
    const tags = el("div", { class: "mu-tags drive-tags" });
    const renderTags = list => {
        tags.replaceChildren(...list.map(tag => el("span", { class: "mu-tag" }, tag, canEdit ? iconButton("close", t("removeTag", { tag }), () => saveTags(list.filter(entry => entry !== tag)), { class: "mu-icon-btn mu-icon-btn-sm" }) : null)),
            canEdit ? button(t("addTag"), async () => { const value = await promptDialog({ title: t("addTag"), label: t("tag"), iconName: "sell" }); if (value) saveTags([...list, value]); }, { iconName: "add", class: "mu-btn drive-add-tag" }) : null);
    };
    const saveTags = async list => {
        try { const result = await put(`/items/${item.id}/tags`, { tags: list }); renderTags(result.tags); }
        catch (error) { errorToast("errSave", error); }
    };
    renderTags(item.tags || []);
    body.append(el("section", { class: "drive-detail-section" }, el("h3", { class: "mu-section-label", text: t("description") }), description),
        el("section", { class: "drive-detail-section" }, el("h3", { class: "mu-section-label", text: t("tags") }), tags));
    if (!item.local && item.kind !== "shortcut" && !item.locked) body.append(button(t("manageAccess"), () => handlers.share?.(item), { iconName: "group", class: "mu-btn drive-detail-share" }));
}

const ACTIONS = { create: "act_create", upload: "act_upload", version: "act_version", rename: "act_rename", move: "act_move", copy: "act_copy", trash: "act_trash", restore: "act_restore", share: "act_share", unshare: "act_unshare", linkCreated: "act_linkCreated", linkRevoked: "act_linkRevoked", comment: "act_comment", reply: "act_reply", restoreVersion: "act_restoreVersion", deleteVersion: "act_deleteVersion", transfer: "act_transfer", edit: "act_edit", tags: "act_tags", shortcut: "act_shortcut" };
async function activityTab(body, item) {
    const list = el("ol", { class: "mu-timeline drive-activity" });
    body.append(list);
    let before = null;
    const more = button(t("showMore"), () => load(), { class: "mu-btn drive-more-button" });
    const load = async () => {
        try {
            const { activity } = await get(`/items/${item.id}/activity${before ? "?before=" + before : ""}`);
            for (const entry of activity) {
                const who = entry.actor?.id === state.account.id ? t("you") : entry.actor?.name || entry.actor?.email || t("someone");
                const detail = entry.action === "rename" ? `${entry.detail?.from} → ${entry.detail?.to}` : entry.action === "share" ? `${entry.person?.name || entry.person?.email || ""} · ${t("role_" + entry.detail?.role)}` : entry.detail?.name && entry.detail.name !== item.name ? entry.detail.name : "";
                list.append(el("li", {}, avatar(entry.actor, 36), el("div", {}, el("span", { text: t(ACTIONS[entry.action] || "act_edit", { person: who }) }), detail ? el("span", { class: "mu-muted drive-activity-detail", text: detail }) : null, el("time", { class: "mu-timeline-time mu-muted", text: formatDate(entry.createdAt, { withTime: true }) }))));
            }
            before = activity.length === 50 ? activity[activity.length - 1].createdAt : null;
            more.hidden = !before;
            if (!list.children.length) list.replaceWith(emptyState("history", t("noActivity"), null));
        } catch (error) { errorToast("errLoad", error, load); }
    };
    body.append(more);
    await load();
}

async function versionsTab(body, item) {
    let data;
    try { data = await get(`/items/${item.id}/versions`); } catch (error) { body.append(emptyState("error", t("errLoad"), null)); return; }
    const canEdit = data.role === "owner" || data.role === "editor";
    if (canEdit) body.append(button(t("uploadNewVersion"), async () => {
        const [file] = await pickFiles({ multiple: false });
        if (file) handlers.uploadVersion?.(item, file);
    }, { iconName: "upload", class: "mu-btn mu-btn-primary drive-version-upload", "data-org-policy": "drive.uploads" }));
    body.append(el("p", { class: "mu-muted drive-versions-note", text: t("versionsNote") }));
    const list = el("ul", { class: "drive-versions" });
    for (const version of data.versions) {
        const label = version.label || formatDate(version.createdAt, { withTime: true });
        list.append(el("li", { class: "drive-version" + (version.current ? " is-current" : "") },
            avatar(version.author, 36),
            el("div", { class: "drive-version-info" },
                el("span", { class: "drive-version-name" }, label, version.current ? el("span", { class: "mu-badge", text: t("current") }) : null, version.keepForever ? el("span", { class: "mu-badge", text: t("keepForever") }) : null),
                el("span", { class: "mu-muted", text: `${version.label ? formatDate(version.createdAt, { withTime: true }) + " · " : ""}${version.author?.name || version.author?.email || ""} · ${formatBytes(version.size)}` })),
            iconButton("more_vert", t("versionActions"), event => handlers.menu?.(event.currentTarget, [
                { org: "drive.downloads", icon: "download", label: t("download"), action: () => item.locked || version.encryption ? handlers.downloadVersion?.(item, version) : downloadUrl(contentUrl(item.id, { version: version.id, download: true })) },
                canEdit && !version.current ? { icon: "restore", label: t("restoreVersion"), action: () => run(async () => {
                    const grants = version.encryption ? await restoralGrants(item.id, version.id) : undefined;
                    return post(`/items/${item.id}/versions/${version.id}/restore`, { grants });
                }, "versionRestored") } : null,
                canEdit ? { icon: "label", label: t("nameVersion"), action: async () => { const value = await promptDialog({ title: t("nameVersion"), label: t("versionName"), value: version.label, iconName: "label" }); if (value !== null) run(() => patch(`/items/${item.id}/versions/${version.id}`, { label: value }), "saved"); } } : null,
                canEdit ? { icon: version.keepForever ? "check_box" : "check_box_outline_blank", label: t("keepForever"), action: () => run(() => patch(`/items/${item.id}/versions/${version.id}`, { keepForever: !version.keepForever }), "saved") } : null,
                canEdit && !version.current ? "sep" : null,
                canEdit && !version.current ? { icon: "delete", label: t("deleteVersion"), danger: true, action: async () => {
                    if (await confirmDialog({ title: t("deleteVersion"), message: t("deleteVersionBody"), confirm: t("delete"), danger: true })) run(() => del(`/items/${item.id}/versions/${version.id}`), "versionDeleted");
                } } : null,
            ].filter(Boolean)), { class: "mu-icon-btn mu-icon-btn-sm" })));
    }
    body.append(list);
    async function run(action, message) {
        try {
            const result = await action();
            if (result?.usage) emit("usageChanged", result.usage);
            toast(t(message), "success");
            emit("refresh");
            void show(item.id);
        } catch (error) { errorToast("errVersion", error, () => run(action, message)); }
    }
}

async function commentsTab(body, item) {
    let data;
    try { data = await get(`/items/${item.id}/comments`); } catch (error) { body.append(emptyState("error", t("errLoad"), null)); return; }
    const canComment = ["owner", "editor", "commenter"].includes(data.role);
    const canModerate = ["owner", "editor"].includes(data.role);
    const threads = data.comments.filter(comment => !comment.parentId);
    const list = el("div", { class: "mu-comments drive-comments" });
    const composer = (parentId = null) => {
        const input = el("textarea", { class: "mu-textarea", rows: 2, placeholder: parentId ? t("replyPlaceholder") : t("commentPlaceholder"), "aria-label": parentId ? t("reply") : t("addComment") });
        const send = async () => {
            const text = input.value.trim();
            if (!text) return;
            try { await post(`/items/${item.id}/comments`, { body: text, parentId }); input.value = ""; void show(item.id); }
            catch (error) { errorToast("errComment", error, send); }
        };
        input.addEventListener("keydown", event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send(); } });
        return el("div", { class: "drive-comment-composer", "data-org-policy": "drive.comments" }, input, button(parentId ? t("reply") : t("comment"), send, { primary: true }));
    };
    const commentNode = comment => el("article", { class: "mu-comment" + (comment.resolved ? " is-resolved" : "") },
        avatar(comment.author, 36),
        el("div", { class: "mu-comment-bubble" },
            el("div", { class: "mu-comment-meta" }, el("span", { text: comment.author?.name || comment.author?.email || "" }), el("time", { class: "mu-muted", text: formatDate(comment.createdAt, { withTime: true }) }), comment.editedAt ? el("span", { class: "mu-muted", text: t("edited") }) : null),
            el("p", { class: "drive-comment-text", text: comment.deleted ? t("commentDeleted") : comment.body }),
            !comment.deleted && (comment.mine || canModerate) ? el("div", { class: "drive-comment-actions" },
                !comment.parentId && (comment.mine || canModerate) ? button(comment.resolved ? t("reopen") : t("resolve"), () => change(comment, { resolved: !comment.resolved }), { class: "mu-btn drive-text-btn" }) : null,
                comment.mine ? button(t("edit"), async () => { const value = await promptDialog({ title: t("editComment"), label: t("comment"), value: comment.body, multiline: true, iconName: "edit" }); if (value) change(comment, { body: value }); }, { class: "mu-btn drive-text-btn" }) : null,
                button(t("delete"), async () => { if (await confirmDialog({ title: t("deleteComment"), message: t("deleteCommentBody"), confirm: t("delete"), danger: true })) { try { await del(`/comments/${comment.id}`); void show(item.id); } catch (error) { errorToast("errComment", error); } } }, { class: "mu-btn drive-text-btn" })) : null));
    const change = async (comment, changes) => { try { await patch(`/comments/${comment.id}`, changes); void show(item.id); } catch (error) { errorToast("errComment", error); } };
    for (const thread of threads) {
        const replies = data.comments.filter(comment => comment.parentId === thread.id);
        list.append(el("div", { class: "drive-thread" }, commentNode(thread), el("div", { class: "drive-replies" }, replies.map(commentNode)), canComment && !thread.resolved ? el("details", { class: "drive-reply" }, el("summary", { text: t("reply") }), composer(thread.id)) : null));
    }
    if (!threads.length) list.append(emptyState("forum", t("noComments"), canComment ? null : t("viewersCantComment")));
    body.append(list, canComment ? composer() : null);
}
