// Searchable settings. Interface preferences use the schema-driven controls from the studio; mailbox settings,
// addresses, signatures, templates, contacts, folders, labels, filters, sender lists, import/export, and deletion
// talk to the Mail API.
import { state, emit, on, mailboxes, mailboxById, primaryMailbox, folders, labels } from "./state.js";
import { get, post, put, del, upload, fetchBlob, ApiError } from "./api.js";
import { t, currentLocale, formatBytes, formatDate, formatNumber } from "./i18n.js";
import { el, icon, iconButton, button, dialog, field, select, switchControl, settingRow, toast, confirmDialog, promptDialog, download, pickFiles, alertBox, emptyState, dateTimeField, toLocalDateTime, fromLocalDateTime } from "./ui.js";
import { control, renderSection, themesSection, SECTIONS as STUDIO_SECTIONS } from "./studio.js";
import { savePreference } from "./customize.js";
import { errorText, failText } from "./actions.js";
import { RichEditor } from "./editor.js";
import { moveAllDeviceMail } from "./reader.js";
import { editFolder, editLabel, deleteFolder, deleteLabel } from "./sidebar.js";

const GROUPS = [
    ["general", "tune", ["general", "language"]],
    ["organization", "inbox", ["inbox", "folders", "filters", "contacts"]],
    ["compose", "edit_square", ["compose", "htmlEditor", "signatures", "templates"]],
    ["display", "palette", ["themes", "appearance", "customization", "typography", "layout", "accessibility", "shortcuts"]],
    ["alerts", "notifications", ["notifications", "sounds"]],
    ["identity", "manage_accounts", ["accounts", "addresses", "aliases", "vacation"]],
    ["protection", "shield", ["privacy", "remoteContent", "spam", "blocked"]],
    ["data", "storage", ["storage", "offline", "transfer"]],
    ["about", "info", ["about"]],
    ["advanced", "settings_suggest", ["advanced"]],
];

const LAYOUT_EXCLUDED = ["layout.navOrder", "layout.navHidden", "layout.categoryTabs", "layout.composeWidth", "layout.composeHeight", "layout.conversationView"];
const PREFS = {
    general: ["behavior.afterAction", "behavior.markReadDelay", "behavior.confirmDelete", "layout.conversationView", "behavior.searchHistory"],
    language: ["behavior.language", "behavior.timeFormat", "behavior.weekStart"],
    inbox: ["layout.categoryTabs"],
    folders: ["layout.navOrder"],
    compose: ["behavior.replyAll", "behavior.quoteOriginal", "behavior.attachmentReminder", "behavior.spellcheck", "layout.composeWidth", "layout.composeHeight"],
    htmlEditor: ["behavior.defaultMode"],
    appearance: STUDIO_SECTIONS.appearance,
    customization: STUDIO_SECTIONS.glass,
    typography: STUDIO_SECTIONS.typography,
    layout: STUDIO_SECTIONS.layout.filter(path => !LAYOUT_EXCLUDED.includes(path)),
    accessibility: ["behavior.reduceMotion"],
    shortcuts: STUDIO_SECTIONS.shortcuts,
    notifications: STUDIO_SECTIONS.sounds.slice(0, 2),
    sounds: STUDIO_SECTIONS.sounds.slice(2),
    privacy: ["behavior.linkWarnings"],
    offline: ["behavior.offline", "behavior.offlineDays"],
};
const SEARCH_LABELS = {
    inbox: ["inboxCategories", "autoArchive", "autoArchiveAfter", "autoArchiveReadOnly"],
    folders: ["folders", "labels", "newFolder", "newLabel", "navigation"],
    filters: ["newFilter"],
    contacts: ["newContact", "newGroup", "showAutoContacts", "importContacts"],
    compose: ["undoSend", "defaultPriority"],
    themes: ["saveCurrentTheme", "importTheme", "resetInterface"],
    notifications: ["allowNotifications"],
    sounds: ["previewSound"],
    accounts: ["addAccount", "accountSecurity"],
    addresses: ["senderName", "profilePicture", "linkedTitle", "autoForwarding", "forwardTo", "keepCopy"],
    aliases: ["newAlias", "createAlias"],
    vacation: ["vacationEnabled", "saveVacation"],
    privacy: ["twoFactor", "encryptionExplainer"],
    remoteContent: ["remoteContentMode", "trustedSenders"],
    spam: ["spamSensitivity", "allowedSenders"],
    blocked: ["blockedSenders", "subscriptions"],
    storage: ["manageStorage"],
    offline: ["clearOfflineData", "moveAllToMailbox"],
    transfer: ["exportMailbox", "importMail", "settingsBackup", "downloadSettings", "restoreSettings"],
    advanced: ["deleteMailbox"],
};
const MAILBOX_BLOCKS = new Set(["inbox", "folders", "filters", "contacts", "compose", "signatures", "templates", "addresses", "aliases", "vacation", "remoteContent", "spam", "blocked", "transfer", "advanced"]);

const sectionLabel = key => t(key === "vacation" ? "vacationResponder" : "settings_" + key);
const normalizeSearch = text => text.toLocaleLowerCase(currentLocale()).normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC").replace(/\p{Pd}/gu, " ");

let mailboxId = null;
let settingsDialogCount = 0;
const box = () => mailboxById(mailboxId) || primaryMailbox();
const pendingSaves = new Map();

async function saveSettings(patch, failKey = "errSaveSetting", mailbox = box()) {
    const pending = (pendingSaves.get(mailbox.id) || Promise.resolve()).then(async () => {
        try {
            const current = mailboxById(mailbox.id) || mailbox;
            const changes = typeof patch === "function" ? patch(current.settings) : patch;
            const result = await put(`/mailboxes/${mailbox.id}/settings`, changes);
            const updated = mailboxById(mailbox.id) || current;
            updated.settings = result.settings;
            if ("displayName" in changes) { updated.displayName = changes.displayName; emit("refreshBoot"); }
            toast(t("saved"), "success");
        } catch (error) { toast(failText(error, failKey), "error"); }
    });
    pendingSaves.set(mailbox.id, pending);
    await pending;
    if (pendingSaves.get(mailbox.id) === pending) pendingSaves.delete(mailbox.id);
}

const pref = path => control(path);

const RENDER = {
    general: () => PREFS.general.map(pref),
    appearance: () => renderSection("appearance"),
    customization: () => renderSection("glass"),
    themes: rerender => [themesSection(rerender)],
    typography: () => renderSection("typography"),
    layout: () => renderSection("layout", LAYOUT_EXCLUDED),
    inbox: () => {
        const settings = box().settings;
        const autoArchive = settings.autoArchive;
        const saveAutoArchive = (key, value) => saveSettings(latest => ({ autoArchive: { ...latest.autoArchive, [key]: value } }));
        return [pref("layout.categoryTabs"),
            settingRow(t("inboxCategories"), t("inboxCategoriesHelp"), switchControl(t("inboxCategories"), settings.categories, value => saveSettings({ categories: value }))),
            settingRow(t("autoArchive"), t("autoArchiveHelp"), switchControl(t("autoArchive"), autoArchive.enabled, value => saveAutoArchive("enabled", value))),
            settingRow(t("autoArchiveAfter"), "", select(t("autoArchiveAfter"), [7, 14, 30, 60, 90, 180, 365].map(value => ({ value, label: t("daysCount", { count: value }) })), autoArchive.days, value => saveAutoArchive("days", Number(value)))),
            settingRow(t("autoArchiveReadOnly"), "", switchControl(t("autoArchiveReadOnly"), autoArchive.readOnly, value => saveAutoArchive("readOnly", value)))];
    },
    compose: () => {
        const settings = box().settings;
        return [pref("behavior.replyAll"), pref("behavior.quoteOriginal"), pref("behavior.attachmentReminder"), pref("behavior.spellcheck"),
            settingRow(t("undoSend"), t("undoSendHelp"), select(t("undoSend"), [0, 5, 10, 20, 30, 60, 120].map(value => ({ value, label: value ? t("secondsCount", { count: value }) : t("off") })), settings.undoSendSeconds, value => saveSettings({ undoSendSeconds: Number(value) }))),
            settingRow(t("defaultPriority"), "", select(t("defaultPriority"), ["low", "normal", "high"].map(value => ({ value, label: t("priority_" + value) })), settings.defaultPriority, value => saveSettings({ defaultPriority: value }))),
            pref("layout.composeWidth"), pref("layout.composeHeight")];
    },
    htmlEditor: () => [pref("behavior.defaultMode"), el("p", { class: "mu-muted", text: t("htmlEditorHelp") })],
    accounts: () => {
        const rows = mailboxes().map(item => el("div", { class: "mail-list-item" }, icon(item.kind === "forwarding" ? "forward_to_inbox" : "mail"),
            el("span", { text: `${item.displayName || ""} <${item.address}>` }), el("span", { class: "mu-muted", text: formatBytes(item.storage.usedBytes) })));
        return [el("div", { class: "mail-list-editor" }, rows),
            el("div", { class: "mail-inline-form" },
                el("a", { class: "mu-btn", href: "/signin?add=1&continue=" + encodeURIComponent("/mail/") }, icon("person_add"), t("addAccount")),
                el("a", { class: "mu-btn", href: "/account/" }, icon("manage_accounts"), t("accountSecurity"))),
            el("p", { class: "mu-muted", text: t("accountsHelp") })];
    },
    addresses: rerender => {
        const current = box();
        const name = el("input", { class: "mu-input", value: current.displayName || "", maxlength: 200 });
        const pictureRow = el("div", { class: "mail-picture-row" },
            current.hasPicture ? el("img", { src: `/api/mail/v1/mailboxes/${current.id}/picture?${Date.now()}`, alt: t("profilePicture"), style: "width:64px;height:64px;border-radius:50%;object-fit:cover;flex:none" }) : icon("account_circle"),
            button(t("uploadPicture"), async () => {
                const [file] = await pickFiles({ accept: "image/png,image/jpeg,image/webp", multiple: false });
                if (!file) return;
                try { await upload(`/mailboxes/${current.id}/picture`, file, { headers: { "X-File-Type": file.type, "X-File-Name": encodeURIComponent(file.name) } }); current.hasPicture = true; emit("refreshBoot"); rerender(); }
                catch (error) { toast(error.code === "tooLarge" ? t("pictureTooLarge") : failText(error, "errProfilePicture"), "error"); }
            }),
            current.hasPicture ? button(t("removePicture"), async () => { await del(`/mailboxes/${current.id}/picture`); current.hasPicture = false; emit("refreshBoot"); rerender(); }) : null);
        return [settingRow(t("address"), current.kind === "forwarding" ? t("forwardingAddressHelp") : "", el("div", { class: "mail-inline-form" }, el("strong", { dir: "ltr", text: current.address }), current.kind === "forwarding" ? iconButton("content_copy", t("copy"), async () => { try { await navigator.clipboard.writeText(current.address); toast(t("copied"), "success"); } catch { toast(t("errSaveSetting"), "error"); } }) : null)),
            field(t("senderName"), name, t("senderNameHelp")), button(t("save"), () => saveSettings({ displayName: name.value.trim() }, "errSenderName"), { primary: true }),
            settingRow(t("profilePicture"), t("profilePictureHelp"), pictureRow), ...linkedRows(current, rerender), ...forwardingRows(current, rerender)];
    },
    aliases: rerender => {
        const current = box();
        const input = el("input", { class: "mu-input", placeholder: "name@munetios.com", dir: "ltr", spellcheck: "false" });
        const displayName = el("input", { class: "mu-input", placeholder: t("senderName") });
        return [el("p", { class: "mu-muted", text: t("aliasesHelp") }),
            el("div", { class: "mail-list-editor" }, current.aliases?.length ? current.aliases.map(alias => el("div", { class: "mail-list-item" }, icon("alternate_email"), el("span", { dir: "ltr", text: alias.address }), el("span", { class: "mu-muted", text: alias.displayName }),
                iconButton("delete", t("delete"), async () => {
                    if (!await confirmDialog({ title: t("deleteAlias"), message: t("deleteAliasMessage", { address: alias.address }), confirm: t("delete"), danger: true })) return;
                    await del(`/mailboxes/${current.id}/aliases/${alias.id}`); current.aliases = current.aliases.filter(item => item.id !== alias.id); emit("refreshBoot"); rerender();
                }, { class: "mu-icon-btn mu-icon-btn-sm" }))) : [el("p", { class: "mu-muted", text: t("noAliases") })]),
            el("div", { class: "mail-inline-form" }, field(t("newAlias"), input), field(t("senderName"), displayName),
                button(t("createAlias"), async () => {
                    let address = input.value.trim().toLowerCase();
                    if (address && !address.includes("@")) address += "@munetios.com";
                    try { const alias = await post(`/mailboxes/${current.id}/aliases`, { address, displayName: displayName.value.trim() }); current.aliases = [...(current.aliases || []), alias]; current.senders.push({ address, displayName: displayName.value.trim() }); emit("refreshBoot"); rerender(); toast(t("aliasCreated"), "success"); }
                    catch (error) { toast(error.code === "addressUnavailable" ? t("addressUnavailable") : failText(error, "errCreateAlias"), "error"); }
                }, { primary: true }))];
    },
    vacation: () => vacationRows(box().settings),
    signatures: rerender => [collection({ kind: "signatures", rerender })],
    templates: rerender => [collection({ kind: "templates", rerender })],
    contacts: () => [contactsView()],
    folders: rerender => foldersView(rerender),
    filters: () => [filtersView()],
    notifications: rerender => [notificationPermission(rerender), ...renderSection("sounds").slice(0, 2)],
    sounds: () => renderSection("sounds").slice(2),
    privacy: () => [alertBox("", "shield", t("privacySummaryTitle"), t("privacySummary")), el("p", { class: "mu-muted", text: t("encryptionExplainer") }), pref("behavior.linkWarnings"),
        el("a", { class: "mu-btn", href: "/account/" }, icon("security"), t("twoFactor"))],
    remoteContent: () => {
        const settings = box().settings;
        return [settingRow(t("remoteContentMode"), t("remoteContentHelp"), select(t("remoteContentMode"), ["block", "ask", "proxy"].map(value => ({ value, label: t("remote_" + value) })), settings.remoteContent === "allow" ? "proxy" : settings.remoteContent, value => saveSettings({ remoteContent: value }))),
            sendersList("trusted", t("trustedSenders"), t("trustedSendersHelp"))];
    },
    spam: () => {
        const settings = box().settings;
        return [el("p", { class: "mu-muted", text: t("spamHelp") }), settingRow(t("spamSensitivity"), t("spamSensitivityHelp"), select(t("spamSensitivity"), ["relaxed", "standard", "strict"].map(value => ({ value, label: t("sensitivity_" + value) })), settings.spamSensitivity, value => saveSettings({ spamSensitivity: value }, "errSpamProtection"))),
            sendersList("allow", t("allowedSenders"), t("allowedSendersHelp"))];
    },
    blocked: () => [sendersList("block", t("blockedSenders"), t("blockedSendersHelp")), subscriptionsView()],
    shortcuts: () => renderSection("shortcuts"),
    language: () => [...PREFS.language.map(pref), el("p", { class: "mu-muted", text: t("languageHelp") })],
    accessibility: () => [pref("behavior.reduceMotion"),
        el("p", { class: "mu-muted", text: t("accessibilityHelp") })],
    offline: () => [pref("behavior.offline"), pref("behavior.offlineDays"), el("p", { class: "mu-muted", text: t("offlineHelp") }),
        button(t("clearOfflineData"), async () => { const { clearPrivateData } = await import("./offline.js"); await clearPrivateData(); toast(t("offlineCleared"), "success"); }),
        state.deviceMessages.length ? alertBox("warning", "smartphone", t("deviceMailBanner", { count: formatNumber(state.deviceMessages.length) }), t("deviceMailBannerDetail"), [button(t("moveAllToMailbox"), () => moveAllDeviceMail())]) : null],
    storage: () => [button(t("manageStorage"), () => emit("openStorage"), { primary: true, iconName: "storage" }), el("p", { class: "mu-muted", text: t("storageExplainer") })],
    transfer: () => [transferView()],
    advanced: () => [dangerZone()],
    about: () => [el("h3", { text: t("appName") }), el("p", { text: t("aboutText") }), el("p", { class: "mu-muted", text: t("encryptionExplainer") }),
        el("p", { class: "mu-muted", text: t("aboutInfrastructure") })],
};

function vacationRows(settings) {
    const v = settings.vacation;
    const subject = el("input", { class: "mu-input", value: v.subject, maxlength: 300 });
    const message = el("textarea", { class: "mu-textarea", rows: 5 });
    message.value = v.message;
    let start = toLocalDateTime(v.start), end = toLocalDateTime(v.end);
    let enabled = v.enabled, contactsOnly = v.contactsOnly;
    return [
        settingRow(t("vacationEnabled"), t("vacationHelp"), switchControl(t("vacationEnabled"), enabled, value => { enabled = value; })),
        el("div", { class: "mail-inline-form" }, field(t("firstDay"), dateTimeField(t("firstDay"), start, value => { start = value; })), field(t("lastDay"), dateTimeField(t("lastDay"), end, value => { end = value; }))),
        field(t("subject"), subject), field(t("message"), message),
        el("label", { class: "mu-check" }, (() => { const box2 = el("input", { type: "checkbox" }); box2.checked = contactsOnly; box2.addEventListener("change", () => { contactsOnly = box2.checked; }); return box2; })(), t("contactsOnly")),
        button(t("saveVacation"), () => saveSettings({ vacation: { enabled, subject: subject.value, message: message.value, contactsOnly, start: fromLocalDateTime(start), end: fromLocalDateTime(end) } }), { primary: true })];
}

// Addresses at other providers (Gmail, Outlook, …) that forward their mail to this mailbox. Adding one sends a code
// to that address; after it's confirmed it is listed here, and the owner turns on forwarding in that provider.
function linkedRows(current, rerender) {
    const settings = current.settings;
    const linked = settings.linked || [];
    const pending = settings.linkPending && Number(settings.linkPending.expires ?? settings.linkPending.codeExpires) > Date.now() ? settings.linkPending.address : "";
    // Updates this page and the sidebar, which lists each address under its mailbox.
    const refresh = async () => { const fresh = await get(`/mailboxes/${current.id}/settings`).catch(() => null); if (fresh) current.settings = fresh.settings; emit("refreshBoot"); rerender(); };
    const address = el("input", { class: "mu-input", type: "email", dir: "ltr", autocomplete: "email", spellcheck: "false", placeholder: "name@example.com", value: pending });
    const code = el("input", { class: "mu-input", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "000000" });
    const list = el("div", { class: "mail-list-editor" }, linked.length
        ? linked.map(item => el("div", { class: "mail-list-item" }, icon("forward_to_inbox"),
            el("span", { class: "mail-list-name", dir: "ltr", text: item.address }),
            el("span", { class: "mu-muted", text: t("linkedForwardsTo", { address: current.address }) }),
            iconButton("delete", t("remove"), async () => {
                if (!await confirmDialog({ title: t("removeLinkedTitle", { address: item.address }), message: t("removeLinkedMessage", { address: item.address }), confirm: t("remove"), danger: true })) return;
                try { await del(`/mailboxes/${current.id}/linked?address=${encodeURIComponent(item.address)}`); await refresh(); }
                catch (error) { toast(failText(error, "errRemoveLinked"), "error"); }
            }, { class: "mu-icon-btn mu-icon-btn-sm" })))
        : [el("p", { class: "mu-muted", text: t("linkedNone") })]);
    const codeForm = el("div", { class: "mail-inline-form", hidden: !pending },
        field(t("linkedCodeLabel", { address: pending || address.value }), code),
        button(t("linkedVerify"), async () => {
            try {
                await post(`/mailboxes/${current.id}/linked/confirm`, { code: code.value.trim() });
                toast(t("linkedAdded", { address: address.value.trim() || pending, mailbox: current.address }), "success", 9000);
                await refresh();
            } catch (error) { toast(error.code === "invalidCode" ? t("invalidCode") : error.code === "codeExpired" ? t("codeExpired") : failText(error, "errVerifyLinked"), "error"); }
        }, { primary: true, iconName: "verified" }));
    return [el("h3", { text: t("linkedTitle") }), el("p", { class: "mu-muted", text: t("linkedHelp", { address: current.address }) }), list,
        el("div", { class: "mail-inline-form" },
            field(t("linkedAddressLabel"), address),
            button(t("linkedSendCode"), async () => {
                try {
                    const result = await post(`/mailboxes/${current.id}/linked/verify`, { address: address.value.trim() });
                    toast(t("linkedCodeSent", { address: result.address }), "success");
                    codeForm.querySelector(".mu-field-label").textContent = t("linkedCodeLabel", { address: result.address });
                    codeForm.hidden = false;
                    code.focus();
                } catch (error) { toast(error.code === "invalidAddress" ? t("invalidAddress") : failText(error, "errSendLinkCode"), "error"); }
            }, { iconName: "send" })),
        codeForm];
}

function forwardingRows(current, rerender) {
    const f = current.settings.forwarding;
    const address = el("input", { class: "mu-input", type: "email", value: f.address, dir: "ltr" });
    let keepCopy = f.keepCopy;
    const code = el("input", { class: "mu-input", inputmode: "numeric", maxlength: 6, placeholder: "000000" });
    return [el("h3", { text: t("autoForwarding") }), el("p", { class: "mu-muted", text: t("autoForwardingHelp") }),
        field(t("forwardTo"), address),
        el("label", { class: "mu-check" }, (() => { const box2 = el("input", { type: "checkbox" }); box2.checked = keepCopy; box2.addEventListener("change", () => { keepCopy = box2.checked; }); return box2; })(), t("keepCopy")),
        f.verified ? alertBox("success", "verified", t("forwardingVerified"), f.enabled ? t("forwardingOn") : t("forwardingOff")) : null,
        el("div", { class: "mail-inline-form" },
            button(t("saveAndVerify"), async () => {
                await saveSettings({ forwarding: { enabled: false, address: address.value.trim(), keepCopy } }, "errForwarding", current);
                if (!address.value.trim()) return;
                try { await post(`/mailboxes/${current.id}/forwarding/verify`); toast(t("verificationSent"), "success"); }
                catch (error) { toast(failText(error, "errForwarding"), "error"); }
            }, { iconName: "send" }),
            f.verified ? button(f.enabled ? t("turnOff") : t("turnOn"), async () => { await saveSettings({ forwarding: { ...f, enabled: !f.enabled, address: f.address } }, "errForwarding", current); const fresh = await get(`/mailboxes/${current.id}/settings`); current.settings = fresh.settings; rerender(); }) : null),
        el("div", { class: "mail-inline-form" },
            field(t("verificationCode"), code),
            button(t("confirm"), async () => {
                try { await post(`/mailboxes/${current.id}/forwarding/confirm`, { code: code.value.trim() }); toast(t("forwardingVerified"), "success"); const fresh = await get(`/mailboxes/${current.id}/settings`); current.settings = fresh.settings; rerender(); }
                catch (error) { toast(error.code === "invalidCode" ? t("invalidCode") : error.code === "codeExpired" ? t("codeExpired") : failText(error, "errForwarding"), "error"); }
            }, { primary: true }))];
}

function notificationPermission(rerender) {
    const supported = "Notification" in window;
    const status = !supported ? t("notificationsUnsupported") : Notification.permission === "granted" ? t("notificationsAllowed") : Notification.permission === "denied" ? t("notificationsBlocked") : t("notificationsNotAsked");
    return settingRow(t("desktopNotifications"), status, supported && Notification.permission === "default" ? button(t("allowNotifications"), async () => {
        const result = await Notification.requestPermission();
        if (result === "granted") savePreference("behavior.notifications", true);
        toast(result === "granted" ? t("notificationsAllowed") : t("notificationsBlocked"));
        rerender();
    }) : el("span"));
}

function sendersList(list, title, help) {
    const mailbox = box();
    const node = el("div", { class: "mail-list-editor" });
    const input = el("input", { class: "mu-input", placeholder: t("senderPatternPlaceholder"), dir: "ltr", spellcheck: "false" });
    const draw = async () => {
        let senders;
        try { ({ senders } = await get(`/mailboxes/${mailbox.id}/senders`)); }
        catch { node.replaceChildren(alertBox("danger", "error", t(list === "block" ? "errLoadBlocked" : list === "allow" ? "errLoadAllowed" : "errLoadTrusted"), "")); return; }
        const items = senders.filter(item => item.list === list);
        node.replaceChildren(...(items.length ? items.map(item => el("div", { class: "mail-list-item" }, icon(list === "block" ? "block" : list === "allow" ? "check_circle" : "verified_user"), el("span", { dir: "ltr", text: item.pattern }),
            iconButton("delete", t("remove"), async () => { await del(`/mailboxes/${mailbox.id}/senders?list=${list}&pattern=${encodeURIComponent(item.pattern)}`); draw(); }, { class: "mu-icon-btn mu-icon-btn-sm" }))) : [el("p", { class: "mu-muted", text: t("listEmpty") })]));
    };
    draw();
    return el("div", { style: "display:grid;gap:8px" }, el("h3", { text: title }), el("p", { class: "mu-muted", style: "margin:0", text: help }), node,
        el("div", { class: "mail-inline-form" }, input, button(t("add"), async () => {
            try { await post(`/mailboxes/${mailbox.id}/senders`, { list, pattern: input.value.trim() }); input.value = ""; draw(); }
            catch (error) { toast(error.code === "invalidAddress" ? t("invalidSenderPattern") : failText(error, list === "block" ? "errBlockSender" : list === "trusted" ? "errTrustedSender" : "errAddAllowed"), "error"); }
        }, { primary: true })));
}

function subscriptionsView() {
    const node = el("div", { class: "mail-table-wrap" }, el("span", { class: "mu-skeleton is-block" }));
    get(`/mailboxes/${box().id}/subscriptions`).then(({ subscriptions }) => {
        if (!subscriptions.length) { node.replaceChildren(el("p", { class: "mu-muted", text: t("noSubscriptions") })); return; }
        node.replaceChildren(el("table", { class: "mail-table" }, el("thead", {}, el("tr", {}, el("th", { text: t("sender") }), el("th", { class: "is-num", text: t("messages") }), el("th", { class: "is-num", text: t("size") }), el("th", { text: t("actions") }))),
            el("tbody", {}, subscriptions.map(item => el("tr", {}, el("td", { text: item.name ? `${item.name} <${item.sender}>` : item.sender }), el("td", { class: "is-num", text: formatNumber(item.count) }), el("td", { class: "is-num", text: formatBytes(item.bytes) }),
                el("td", {}, el("div", { style: "display:flex;gap:6px;flex-wrap:wrap" },
                    item.methods.oneClick || item.methods.mailto ? button(t("unsubscribe"), async event => {
                        if (!await confirmDialog({ title: t("unsubscribe"), message: t("unsubscribeConfirm", { sender: item.sender }), confirm: t("unsubscribe") })) return;
                        try { await post(`/mailboxes/${box().id}/subscriptions/unsubscribe`, { sender: item.sender }); toast(t("unsubscribed"), "success"); event.target.disabled = true; }
                        catch (error) { toast(failText(error, "errUnsubscribe"), "error"); }
                    }) : item.methods.web ? el("span", { class: "mu-muted", text: t("unsubscribeWebOnly") }) : null,
                    button(item.blocked ? t("blocked") : t("block"), async event => {
                        const target = event.currentTarget;
                        try { await post(`/mailboxes/${box().id}/senders`, { list: "block", pattern: item.sender }); target.disabled = true; target.textContent = t("blocked"); }
                        catch (error) { toast(failText(error, "errBlockSender"), "error"); }
                    }, { disabled: item.blocked }),
                    button(t("viewMail"), () => { emit("runSearch", `from:${item.sender}`); document.querySelector("#modalRoot .mu-modal:last-child [data-mu-close], #modalRoot .mu-modal:last-child .mu-dialog-header .mu-icon-btn")?.click(); }))))))));
    }).catch(() => node.replaceChildren(el("p", { class: "mu-muted", text: t("errLoadBlocked") })));
    return el("div", { style: "display:grid;gap:8px" }, el("h3", { text: t("subscriptions") }), el("p", { class: "mu-muted", style: "margin:0", text: t("subscriptionsHelp") }), node);
}

function collection({ kind, rerender }) {
    const node = el("div", { class: "mail-list-editor" }, el("span", { class: "mu-skeleton is-block" }));
    const current = box();
    const edit = async item => {
        if (kind === "templates") {
            const full = item ? (await get(`/mailboxes/${current.id}/templates/${item.id}`)).template : null;
            const name = el("input", { class: "mu-input", value: full?.name || "" });
            const subject = el("input", { class: "mu-input", value: full?.data?.subject || "" });
            const editor = new RichEditor({ html: full?.data?.html || "", onChange() {} });
            editor.node.style.minHeight = "260px";
            const d = dialog({ title: item ? t("editTemplate") : t("newTemplate"), iconName: "article", size: "mu-dialog-lg", content: [field(t("name"), name), field(t("subject"), subject), editor.node], actions: [
                button(t("cancel"), () => d.close()),
                button(t("save"), async () => {
                    try { await (item ? put : post)(`/mailboxes/${current.id}/templates${item ? "/" + item.id : ""}`, { name: name.value, kind: full?.kind || "message", data: { ...(full?.data || {}), subject: subject.value, html: editor.html, mode: full?.data?.mode || "rich" } }); d.close(); draw(); }
                    catch (error) { toast(failText(error, "errCreateTemplate"), "error"); }
                }, { primary: true })] });
            return;
        }
        const name = el("input", { class: "mu-input", value: item?.name || "" });
        const editor = new RichEditor({ html: item?.html || "", onChange() {} });
        editor.node.style.minHeight = "220px";
        let defaultNew = item?.defaultNew || false, defaultReply = item?.defaultReply || false;
        const checks = el("div", { class: "mail-inline-form" },
            el("label", { class: "mu-check" }, (() => { const b = el("input", { type: "checkbox" }); b.checked = defaultNew; b.addEventListener("change", () => { defaultNew = b.checked; }); return b; })(), t("defaultForNew")),
            el("label", { class: "mu-check" }, (() => { const b = el("input", { type: "checkbox" }); b.checked = defaultReply; b.addEventListener("change", () => { defaultReply = b.checked; }); return b; })(), t("defaultForReplies")));
        const d = dialog({ title: item ? t("editSignature") : t("newSignature"), iconName: "signature", size: "mu-dialog-lg", content: [field(t("name"), name), editor.node, checks], actions: [
            button(t("cancel"), () => d.close()),
            button(t("save"), async () => {
                try { await (item ? put : post)(`/mailboxes/${current.id}/signatures${item ? "/" + item.id : ""}`, { name: name.value, html: editor.html, defaultNew, defaultReply }); d.close(); draw(); }
                catch (error) { toast(failText(error, "errCreateSignature"), "error"); }
            }, { primary: true })] });
    };
    const draw = async () => {
        const data = await get(`/mailboxes/${current.id}/${kind}`).catch(() => ({}));
        const items = (data[kind] || []).filter(item => item.kind !== "component");
        node.replaceChildren(button(kind === "templates" ? t("newTemplate") : t("newSignature"), () => edit(null), { primary: true, iconName: "add" }),
            ...(items.length ? items.map(item => el("div", { class: "mail-list-item" }, icon(kind === "templates" ? (item.kind === "design" ? "dashboard_customize" : "article") : "signature"), el("span", { text: item.name }),
                item.defaultNew ? el("span", { class: "mail-chip", text: t("defaultForNew") }) : null, item.defaultReply ? el("span", { class: "mail-chip", text: t("defaultForReplies") }) : null,
                item.kind === "design" ? null : iconButton("edit", t("edit"), () => edit(item), { class: "mu-icon-btn mu-icon-btn-sm" }),
                iconButton("delete", t("delete"), async () => { if (await confirmDialog({ title: t("delete"), message: t("deleteItemMessage", { name: item.name }), confirm: t("delete"), danger: true })) { await del(`/mailboxes/${current.id}/${kind}/${item.id}`); draw(); } }, { class: "mu-icon-btn mu-icon-btn-sm" })))
                : [el("p", { class: "mu-muted", text: kind === "templates" ? t("noTemplates") : t("noSignatures") })]));
    };
    draw();
    return node;
}

function contactsView() {
    const current = box();
    const node = el("div", { style: "display:grid;gap:10px" });
    const search = el("input", { class: "mu-input", type: "search", placeholder: t("searchContacts"), "aria-label": t("searchContacts") });
    const list = el("div", { class: "mail-table-wrap" });
    const editContact = (item = null) => {
        const inputs = Object.fromEntries(["name", "email", "phone", "company"].map(key => [key, el("input", { class: "mu-input", value: item?.[key] || "", type: key === "email" ? "email" : "text" })]));
        const notes = el("textarea", { class: "mu-textarea", rows: 3 });
        notes.value = item?.notes || "";
        const d = dialog({ title: item ? t("editContact") : t("newContact"), iconName: "person", content: [field(t("name"), inputs.name), field(t("email"), inputs.email), el("div", { class: "mail-inline-form" }, field(t("phone"), inputs.phone), field(t("company"), inputs.company)), field(t("notes"), notes)], actions: [
            button(t("cancel"), () => d.close()),
            button(t("save"), async () => {
                try { await (item ? put : post)(`/mailboxes/${current.id}/contacts${item ? "/" + item.id : ""}`, { name: inputs.name.value, email: inputs.email.value, phone: inputs.phone.value, company: inputs.company.value, notes: notes.value }); d.close(); draw(); }
                catch (error) { toast(error.code === "invalidAddress" ? t("invalidAddress") : failText(error, "errSaveContact"), "error"); }
            }, { primary: true })] });
    };
    const editGroup = async (group = null, contacts = []) => {
        const name = el("input", { class: "mu-input", value: group?.name || "" });
        const members = new Set(group ? (await get(`/mailboxes/${current.id}/groups/${group.id}/members`)).members : []);
        const boxes = el("div", { class: "mail-list-editor", style: "max-height:320px;overflow-y:auto" }, contacts.map(contact => {
            const check = el("input", { type: "checkbox" });
            check.checked = members.has(contact.id);
            check.addEventListener("change", () => { if (check.checked) members.add(contact.id); else members.delete(contact.id); });
            return el("label", { class: "mu-check" }, check, `${contact.name || contact.email} <${contact.email}>`);
        }));
        const d = dialog({ title: group ? t("editGroup") : t("newGroup"), iconName: "group", content: [field(t("name"), name), boxes], actions: [
            group ? button(t("delete"), async () => { await del(`/mailboxes/${current.id}/groups/${group.id}`); d.close(); draw(); }, { danger: true }) : null,
            button(t("cancel"), () => d.close()),
            button(t("save"), async () => {
                try { await (group ? put : post)(`/mailboxes/${current.id}/groups${group ? "/" + group.id : ""}`, { name: name.value, members: [...members] }); d.close(); draw(); }
                catch (error) { toast(failText(error, "errSaveGroup"), "error"); }
            }, { primary: true })].filter(Boolean) });
    };
    let showAuto = true;
    const draw = async () => {
        const data = await get(`/mailboxes/${current.id}/contacts?q=${encodeURIComponent(search.value)}&limit=500&auto=${showAuto ? "1" : ""}`).catch(() => ({ contacts: [], groups: [] }));
        list.replaceChildren(data.contacts.length ? el("table", { class: "mail-table" }, el("thead", {}, el("tr", {}, el("th", { text: t("name") }), el("th", { text: t("email") }), el("th", { text: t("company") }), el("th", { text: t("actions") }))),
            el("tbody", {}, data.contacts.map(contact => el("tr", {}, el("td", { text: contact.name || "" }), el("td", { dir: "ltr", text: contact.email }), el("td", { text: contact.company }),
                el("td", {}, el("div", { style: "display:flex;gap:4px" }, iconButton("edit", t("edit"), () => editContact(contact), { class: "mu-icon-btn mu-icon-btn-sm" }),
                    iconButton("edit_square", t("write"), () => { emit("composeTo", { to: contact.name ? `${contact.name} <${contact.email}>` : contact.email }); }, { class: "mu-icon-btn mu-icon-btn-sm" }),
                    iconButton("delete", t("delete"), async () => { await post(`/mailboxes/${current.id}/contacts/delete`, { ids: [contact.id] }); draw(); }, { class: "mu-icon-btn mu-icon-btn-sm" }))))))) : emptyState("contacts", t("noContacts"), ""));
        groups.replaceChildren(...data.groups.map(group => button(`${group.name} (${group.size})`, () => editGroup(group, data.contacts), { iconName: "group" })),
            button(t("newGroup"), () => editGroup(null, data.contacts), { iconName: "group_add" }));
    };
    const groups = el("div", { class: "mail-inline-form", style: "align-items:center" });
    search.addEventListener("input", () => { clearTimeout(search.timer); search.timer = setTimeout(draw, 250); });
    node.append(el("div", { class: "mail-inline-form", style: "align-items:center" }, search, button(t("newContact"), () => editContact(), { primary: true, iconName: "person_add" }),
        el("label", { class: "mu-check" }, (() => { const b = el("input", { type: "checkbox" }); b.checked = showAuto; b.addEventListener("change", () => { showAuto = b.checked; draw(); }); return b; })(), t("showAutoContacts")),
        button(t("importContacts"), async () => {
            const [file] = await pickFiles({ accept: ".vcf,.csv,text/vcard,text/csv", multiple: false });
            if (!file) return;
            try { const result = await post(`/mailboxes/${current.id}/contacts-transfer`, { text: await file.text() }); toast(t("contactsImported", { count: result.imported }), "success"); draw(); }
            catch (error) { toast(failText(error, "errImportContacts"), "error"); }
        }, { iconName: "upload" }),
        button(t("exportVcard"), async () => download(await fetchBlob(`/mailboxes/${current.id}/contacts-transfer?format=vcf`), "contacts.vcf"), { iconName: "download" }),
        button(t("exportCsv"), async () => download(await fetchBlob(`/mailboxes/${current.id}/contacts-transfer?format=csv`), "contacts.csv"), { iconName: "download" })),
        el("h3", { text: t("contactGroups") }), groups, list);
    draw();
    return node;
}

const FIELDS = ["from", "to", "cc", "subject", "body", "any", "hasAttachment", "size", "listId", "filename"];
const OPS = ["contains", "notContains", "equals", "startsWith", "endsWith", "matches", "greater", "less"];
const ACTIONS = ["move", "label", "star", "read", "important", "pin", "archive", "trash", "spam", "notSpam", "category", "forward"];

function filtersView() {
    const current = box();
    const node = el("div", { class: "mail-list-editor" });
    const edit = (filter = null) => {
        const name = el("input", { class: "mu-input", value: filter?.name || "" });
        const conditions = filter ? structuredClone(filter.conditions) : [{ field: "from", op: "contains", value: "" }];
        const actionList = filter ? structuredClone(filter.actions) : [{ type: "move", value: "archive" }];
        let matchAll = filter?.matchAll ?? true, stop = filter?.stop ?? false;
        const condBox = el("div", { style: "display:grid;gap:8px" });
        const actBox = el("div", { style: "display:grid;gap:8px" });
        const folderOptions = [...["inbox", "archive", "spam", "trash"].map(value => ({ value, label: t(value) })), ...folders().filter(item => item.mailboxId === current.id).map(item => ({ value: item.id, label: item.name }))];
        const labelOptions = labels().filter(item => item.mailboxId === current.id).map(item => ({ value: item.id, label: item.name }));
        const drawConditions = () => condBox.replaceChildren(...conditions.map((condition, index) => {
            const value = el("input", { class: "mu-input", value: condition.value, "aria-label": t("value") });
            value.addEventListener("input", () => { condition.value = value.value; });
            return el("div", { class: "mail-condition" },
                select(t("field"), FIELDS.map(item => ({ value: item, label: t("field_" + item) })), condition.field, next => { condition.field = next; }),
                select(t("operator"), OPS.map(item => ({ value: item, label: t("op_" + item) })), condition.op, next => { condition.op = next; }),
                value, iconButton("delete", t("remove"), () => { conditions.splice(index, 1); drawConditions(); }, { class: "mu-icon-btn mu-icon-btn-sm" }));
        }));
        const drawActions = () => actBox.replaceChildren(...actionList.map((action, index) => {
            let valueControl = el("span");
            if (action.type === "move") valueControl = select(t("folder"), folderOptions, action.value || "archive", next => { action.value = next; });
            else if (action.type === "label") valueControl = labelOptions.length ? select(t("label"), labelOptions, action.value || labelOptions[0].value, next => { action.value = next; }) : el("span", { class: "mu-muted", text: t("noLabelsYet") });
            else if (action.type === "category") valueControl = select(t("category"), ["primary", "social", "promotions", "updates", "forums"].map(value => ({ value, label: t("category_" + value) })), action.value || "primary", next => { action.value = next; });
            else if (action.type === "forward") valueControl = el("span", { class: "mu-muted", text: current.settings.forwarding.verified ? current.settings.forwarding.address : t("forwardNeedsVerification") });
            if (action.type === "forward") action.value = current.settings.forwarding.address;
            if (action.type === "move" && !action.value) action.value = "archive";
            if (action.type === "label" && !action.value && labelOptions[0]) action.value = labelOptions[0].value;
            return el("div", { class: "mail-condition" }, select(t("action"), ACTIONS.map(item => ({ value: item, label: t("filterAction_" + item) })), action.type, next => { action.type = next; action.value = ""; drawActions(); }),
                valueControl, el("span"), iconButton("delete", t("remove"), () => { actionList.splice(index, 1); drawActions(); }, { class: "mu-icon-btn mu-icon-btn-sm" }));
        }));
        drawConditions(); drawActions();
        const d = dialog({ title: filter ? t("editFilter") : t("newFilter"), iconName: "filter_alt", size: "mu-dialog-lg", content: [
            field(t("name"), name),
            settingRow(t("matchAll"), t("matchAllHelp"), switchControl(t("matchAll"), matchAll, value => { matchAll = value; })),
            el("h3", { text: t("conditions") }), condBox, button(t("addCondition"), () => { conditions.push({ field: "subject", op: "contains", value: "" }); drawConditions(); }, { iconName: "add" }),
            el("h3", { text: t("actions") }), actBox, button(t("addAction"), () => { actionList.push({ type: "label", value: "" }); drawActions(); }, { iconName: "add" }),
            settingRow(t("stopProcessing"), t("stopProcessingHelp"), switchControl(t("stopProcessing"), stop, value => { stop = value; }))], actions: [
            button(t("cancel"), () => d.close()),
            button(t("save"), async () => {
                try { await (filter ? put : post)(`/mailboxes/${current.id}/filters${filter ? "/" + filter.id : ""}`, { name: name.value || t("filter"), matchAll, stop, conditions: conditions.filter(item => item.value !== "" || item.field === "hasAttachment"), actions: actionList, enabled: filter?.enabled ?? true }); d.close(); draw(); }
                catch (error) { toast(failText(error, "errSaveFilter"), "error"); }
            }, { primary: true })] });
    };
    const draw = async () => {
        const { filters } = await get(`/mailboxes/${current.id}/filters`).catch(() => ({ filters: [] }));
        node.replaceChildren(el("p", { class: "mu-muted", text: t("filtersHelp") }), button(t("newFilter"), () => edit(), { primary: true, iconName: "add" }),
            ...filters.map((filter, index) => el("div", { class: "mail-list-item" }, switchControl(t("enabled"), filter.enabled, async value => { await put(`/mailboxes/${current.id}/filters/${filter.id}`, { ...filter, enabled: value }); }),
                el("span", { text: filter.name }),
                iconButton("arrow_upward", t("moveUp"), async () => { if (!index) return; const order = filters.map(item => item.id); [order[index - 1], order[index]] = [order[index], order[index - 1]]; await post(`/mailboxes/${current.id}/filters/order`, { order }); draw(); }, { class: "mu-icon-btn mu-icon-btn-sm" }),
                iconButton("play_arrow", t("runNow"), async () => { try { const result = await post(`/mailboxes/${current.id}/filters/${filter.id}/run`); toast(t("filterMatched", { count: result.matched }), "success"); emit("reload"); } catch (error) { toast(failText(error, "errRunFilter"), "error"); } }, { class: "mu-icon-btn mu-icon-btn-sm" }),
                iconButton("edit", t("edit"), () => edit(filter), { class: "mu-icon-btn mu-icon-btn-sm" }),
                iconButton("delete", t("delete"), async () => { if (await confirmDialog({ title: t("deleteFilter"), message: t("deleteItemMessage", { name: filter.name }), confirm: t("delete"), danger: true })) { await del(`/mailboxes/${current.id}/filters/${filter.id}`); draw(); } }, { class: "mu-icon-btn mu-icon-btn-sm" }))));
    };
    draw();
    return node;
}

function transferView() {
    const current = box();
    const node = el("div", { style: "display:grid;gap:12px" });
    const exportsList = el("div", { class: "mail-list-editor" });
    const drawExports = async () => {
        const { exports } = await get(`/mailboxes/${current.id}/exports`).catch(() => ({ exports: [] }));
        exportsList.replaceChildren(...exports.map(item => el("div", { class: "mail-list-item" }, icon(item.state === "ready" ? "download_done" : "hourglass_top"),
            el("span", { text: `${formatDate(item.createdAt)} · ${t("export_" + item.state)}${item.state === "ready" ? ` · ${t("messagesTotal", { count: formatNumber(item.messageCount) })} · ${formatBytes(item.size)}` : ""}` }),
            item.state === "ready" ? button(t("download"), async () => download(await fetchBlob(`/mailboxes/${current.id}/exports/${item.id}?download=1`), `munetios-mail-${new Date(item.createdAt).toISOString().slice(0, 10)}.mbox`)) : null)));
        if (exports.some(item => item.state === "queued" || item.state === "running")) setTimeout(() => { if (exportsList.isConnected) drawExports(); }, 5000);
    };
    drawExports();
    const progress = el("div", { class: "mu-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": t("importProgress"), hidden: true }, el("span", { style: "width:0%" }));
    const status = el("p", { class: "mu-muted", role: "status", "aria-live": "polite" });
    let folder = "inbox";
    const importFiles = async files => {
        const messages = [];
        for (const file of files) {
            if (/\.mbox$/i.test(file.name) || file.type === "application/mbox") {
                const text = await file.text();
                for (const part of text.split(/\r?\n(?=From [^\r\n]* \w{3} \w{3}\s+\d+ [\d:]+ \d{4}\r?$)/m)) {
                    const body = part.replace(/^From [^\r\n]*\r?\n/, "").replace(/^>(>*From )/gm, "$1");
                    if (body.trim()) messages.push(new Blob([body.replace(/\r?\n/g, "\r\n")], { type: "message/rfc822" }));
                }
            } else messages.push(file);
        }
        progress.hidden = false;
        let done = 0, failed = 0;
        for (const message of messages) {
            try { await upload(`/mailboxes/${current.id}/import?folder=${encodeURIComponent(folder)}&read=1`, message); }
            catch (error) { failed++; if (error instanceof ApiError && error.code === "quotaExceeded") { status.textContent = t("importStoppedFull"); break; } }
            done++;
            progress.firstChild.style.width = `${(done / messages.length) * 100}%`;
            status.textContent = t("importedOf", { done: formatNumber(done), total: formatNumber(messages.length) });
        }
        if (failed) toast(t("errImportMail"), "error");
        else toast(t("importFinished", { count: done }), "success");
        emit("reload"); emit("storageStale");
    };
    node.append(
        el("h3", { text: t("exportMailbox") }), el("p", { class: "mu-muted", text: t("exportMailboxHelp") }),
        button(t("startExport"), async () => { try { await post(`/mailboxes/${current.id}/exports`); drawExports(); toast(t("exportStarted"), "success"); } catch (error) { toast(failText(error, "errExport"), "error"); } }, { primary: true, iconName: "archive" }),
        exportsList,
        el("h3", { text: t("importMail") }), el("p", { class: "mu-muted", text: t("importMailHelp") }),
        el("div", { class: "mail-inline-form", style: "align-items:end" },
            field(t("importInto"), select(t("importInto"), [...["inbox", "archive", "sent"].map(value => ({ value, label: t(value) })), ...folders().filter(item => item.mailboxId === current.id).map(item => ({ value: item.id, label: item.name }))], folder, value => { folder = value; })),
            button(t("chooseFiles"), async () => { const files = await pickFiles({ accept: ".eml,.mbox,message/rfc822,application/mbox" }); if (files.length) importFiles(files); }, { iconName: "upload_file" })),
        progress, status,
        el("h3", { text: t("settingsBackup") }), el("p", { class: "mu-muted", text: t("settingsBackupHelp") }),
        el("div", { class: "mail-inline-form" },
            button(t("downloadSettings"), async () => { const data = await get(`/mailboxes/${current.id}/backup`); download(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `munetios-mail-settings-${new Date().toISOString().slice(0, 10)}.json`); }, { iconName: "download" }),
            button(t("restoreSettings"), async () => {
                const [file] = await pickFiles({ accept: ".json,application/json", multiple: false });
                if (!file) return;
                try { await post(`/mailboxes/${current.id}/backup`, JSON.parse(await file.text())); toast(t("settingsRestored"), "success"); emit("refreshBoot"); }
                catch (error) { toast(error.code === "invalidBackup" || error instanceof SyntaxError ? t("invalidBackup") : failText(error, "errRestoreSettings"), "error"); }
            }, { iconName: "restore" })));
    return node;
}

function dangerZone() {
    const current = box();
    return el("div", { class: "mu-danger-zone", style: "display:grid;gap:10px;padding:16px;border-radius:24px;border:1px solid var(--mu-danger)" },
        el("h3", { text: t("deleteMailbox") }), el("p", { class: "mu-muted", text: t("deleteMailboxHelp", { address: current.address }) }),
        button(t("deleteMailbox"), () => deleteMailboxDialog(current), { danger: true, "data-mu-danger": "", iconName: "delete_forever" }));
}

// One danger dialog: what is lost, what happens to the address, and both confirmations (address and DELETE).
// The delete button stays disabled until both match exactly.
function deleteMailboxDialog(current) {
    const address = el("input", { class: "mu-input", type: "email", autocomplete: "off", spellcheck: "false", dir: "ltr", placeholder: current.address });
    const phrase = el("input", { class: "mu-input", autocomplete: "off", spellcheck: "false", dir: "ltr", placeholder: "DELETE", autocapitalize: "characters" });
    const confirm = button(t("deleteMailboxForever"), async () => {
        if (!matches()) return;
        confirm.disabled = true;
        try {
            await post(`/mailboxes/${current.id}/delete`, { confirm: current.address, phrase: "DELETE" });
            d.close();
            toast(t("mailboxDeleting"), "success");
            setTimeout(() => location.reload(), 1500);
        } catch (error) { confirm.disabled = false; toast(failText(error, "errDeleteMailbox"), "error"); }
    }, { danger: true, iconName: "delete_forever", disabled: true });
    const matches = () => address.value.trim().toLowerCase() === current.address.toLowerCase() && phrase.value.trim() === "DELETE";
    for (const input of [address, phrase]) input.addEventListener("input", () => { confirm.disabled = !matches(); });
    const d = dialog({
        title: t("deleteMailbox"), iconName: "warning", className: "mail-danger-dialog",
        content: [
            el("div", { class: "mail-danger-warning", role: "alert" },
                el("strong", { text: t("deleteMailboxWarningTitle", { address: current.address }) }),
                el("p", { text: t("deleteMailboxWarning") })),
            el("div", { class: "mail-danger-list" },
                el("span", { text: t("deleteMailboxLosesTitle") }),
                el("ul", {}, ["deleteMailboxLoseMessages", "deleteMailboxLoseFiles", "deleteMailboxLoseSettings", "deleteMailboxLoseAddresses"].map(key => el("li", { text: t(key) })))),
            el("p", { class: "mu-muted", text: t("deleteMailboxAfter", { address: current.address }) }),
            field(t("typeAddressToConfirm", { address: current.address }), address),
            field(t("typeDeleteToConfirm"), phrase),
        ],
        actions: [button(t("cancel"), () => d.close()), confirm],
    });
    setTimeout(() => address.focus(), 60);
}

export function open(section = "general") {
    if (document.querySelector(".mu-modal:not([hidden]) .mail-settings-dialog")) return;
    mailboxId = primaryMailbox()?.id;
    const initial = GROUPS.find(([key, , blocks]) => key === section || blocks.includes(section)) || GROUPS[0];
    const heading = el("h2", { id: "mailSettingsTitle" + ++settingsDialogCount, class: "mu-h-title", text: t("settings") });
    const search = el("input", { type: "search", placeholder: t("searchSettings"), "aria-label": t("searchSettings") });
    const searchField = el("label", { class: "mu-search" }, icon("search"), search);
    const mailbox = el("div", { class: "mail-settings-mailbox" });
    const close = iconButton("close", t("close"), () => d.close());
    const toolbar = el("div", { class: "mail-settings-toolbar" }, searchField, mailbox);
    const accordion = el("div", { class: "mu-accordion" });
    const empty = el("p", { class: "mu-muted", role: "status", hidden: true });
    const content = el("div", { class: "mail-settings-content mu-scroll" }, accordion, empty);
    const groups = GROUPS.map(([key, iconName, parts]) => {
        const title = el("span");
        const details = el("details", { open: key === initial[0] },
            el("summary", {}, el("span", { class: "mail-settings-summary" }, icon(iconName), title)));
        const blocks = parts.map(part => {
            const label = el("h3", { class: "mail-settings-subtitle", tabindex: "-1" });
            const controls = el("div", { class: "mail-settings-controls" });
            const node = el("section", { class: "mail-settings-block" }, part === key ? null : label, controls);
            return { key: part, node, label, controls, mounted: false };
        });
        details.append(el("div", { class: "mu-accordion-body" }, blocks.map(block => block.node)));
        accordion.append(details);
        return { key, title, details, blocks };
    });
    const blocks = groups.flatMap(group => group.blocks);

    function renderBlock(block) {
        const activeMailbox = box()?.id;
        const rerender = () => {
            if (!d.modal.hidden && (!MAILBOX_BLOCKS.has(block.key) || box()?.id === activeMailbox)) renderBlock(block);
        };
        block.mounted = true;
        try {
            block.controls.replaceChildren(...RENDER[block.key](rerender).filter(Boolean));
        } catch {
            block.controls.replaceChildren(alertBox("danger", "error", t("errLoadSettings"), ""));
        }
    }

    function mountVisible(group) {
        if (group.details.hidden || !group.details.open) return;
        for (const block of group.blocks) {
            if (!block.node.hidden && !block.mounted) renderBlock(block);
        }
    }

    function drawMailbox() {
        const options = mailboxes().map(item => ({ value: item.id, label: item.address }));
        mailbox.hidden = options.length < 2;
        mailbox.replaceChildren(mailbox.hidden ? null : field(t("mailbox"), select(t("mailbox"), options, box()?.id, value => {
            mailboxId = value;
            for (const block of blocks) {
                if (!MAILBOX_BLOCKS.has(block.key) || !block.mounted) continue;
                block.mounted = false;
                block.controls.replaceChildren();
            }
            groups.forEach(mountVisible);
        })));
    }

    function translate() {
        heading.textContent = t("settings");
        search.placeholder = t("searchSettings");
        search.setAttribute("aria-label", t("searchSettings"));
        close.setAttribute("aria-label", t("close"));
        close.dataset.tooltip = t("close");
        empty.textContent = t("settingsNoResults");
        drawMailbox();
        for (const group of groups) {
            group.title.textContent = sectionLabel(group.key);
            for (const block of group.blocks) {
                block.label.textContent = sectionLabel(block.key);
                const paths = PREFS[block.key] || [];
                const labels = SEARCH_LABELS[block.key] || [];
                block.searchText = normalizeSearch([block.label.textContent, ...labels.map(key => t(key)),
                    ...paths.flatMap(path => {
                        const key = path.replaceAll(".", "_");
                        return [t("pref_" + key), t("prefHelp_" + key)];
                    })].join(" "));
            }
        }
    }

    let expandedBeforeSearch = null;
    function filter() {
        const query = normalizeSearch(search.value).trim();
        const words = query ? query.split(/\s+/) : [];
        if (query && !expandedBeforeSearch) expandedBeforeSearch = groups.map(group => group.details.open);
        for (const [index, group] of groups.entries()) {
            const title = normalizeSearch(group.title.textContent);
            for (const block of group.blocks) {
                block.node.hidden = !words.every(word => title.includes(word) || block.searchText.includes(word));
            }
            group.details.hidden = group.blocks.every(block => block.node.hidden);
            if (query) group.details.open = !group.details.hidden;
            else if (expandedBeforeSearch) group.details.open = expandedBeforeSearch[index];
            mountVisible(group);
        }
        if (!query) expandedBeforeSearch = null;
        accordion.hidden = groups.every(group => group.details.hidden);
        empty.hidden = !accordion.hidden;
    }

    let locale = currentLocale();
    const off = [];
    const cleanup = () => {
        closeObserver.disconnect();
        off.splice(0).forEach(unsubscribe => unsubscribe());
    };
    const d = dialog({
        title: "", labelledBy: heading.id, size: "mu-dialog-lg", className: "mail-settings-dialog",
        content: [el("div", { class: "mail-settings" },
            el("header", { class: "mail-settings-head" }, el("div", { class: "mail-settings-title" }, heading, close), toolbar), content)],
        onClose: cleanup,
    });
    const closeObserver = new MutationObserver(() => {
        if (!d.modal.hidden) return;
        cleanup();
        d.modal.remove();
    });
    closeObserver.observe(d.modal, { attributes: true, attributeFilter: ["hidden"] });
    translate();
    for (const group of groups) group.details.addEventListener("toggle", () => mountVisible(group));
    search.addEventListener("input", filter);
    filter();

    off.push(on("prefsChanged", path => {
        if (locale !== currentLocale()) {
            locale = currentLocale();
            translate();
            blocks.filter(block => block.mounted).forEach(renderBlock);
            filter();
        } else if (path === "*") {
            blocks.filter(block => block.mounted && PREFS[block.key]).forEach(renderBlock);
        } else if (/accentGradient|customPalette|background\.type|readingPane/.test(path)) {
            const key = path.startsWith("layout.") ? "layout" : "appearance";
            blocks.filter(block => block.mounted && block.key === key).forEach(renderBlock);
        }
    }), on("studioRefresh", path => {
        blocks.filter(block => block.mounted && PREFS[block.key]?.includes(path)).forEach(renderBlock);
    }));

    if (section !== "general") {
        const group = groups.find(item => item.key === initial[0]);
        const block = group.blocks.find(item => item.key === section && item.key !== group.key);
        const target = block?.label || group.details.querySelector("summary");
        requestAnimationFrame(() => {
            if (d.modal.hidden) return;
            target.scrollIntoView({ block: "nearest" });
            target.focus({ preventScroll: true });
        });
    }
}

// Folders and labels: each item listed once with edit and delete actions; subfolders indented under their parent.
function foldersView(rerender) {
    const id = box().id;
    const refreshAfter = () => { const stop = on("bootChanged", () => { stop(); rerender(); }); };
    const actionsFor = (item, kind) => el("div", { class: "mail-section-actions" },
        iconButton("edit", t("edit"), () => { refreshAfter(); kind === "folder" ? editFolder(item) : editLabel(item); }, { class: "mu-icon-btn mu-icon-btn-sm" }),
        iconButton("delete", t("delete"), async () => { refreshAfter(); await (kind === "folder" ? deleteFolder(item) : deleteLabel(item)); }, { class: "mu-icon-btn mu-icon-btn-sm" }));
    const byPosition = (a, b) => (a.position || 0) - (b.position || 0) || a.name.localeCompare(b.name);
    const own = folders().filter(item => item.mailboxId === id);
    const known = new Set(own.map(item => item.id));
    const rows = [];
    const walk = (folder, depth) => {
        rows.push(el("div", { class: "mail-list-item", style: depth ? `margin-inline-start:${Math.min(depth, 6) * 28}px` : "" },
            el("span", { class: "mu-icon", "aria-hidden": "true", style: folder.color ? `color:${folder.color}` : "", text: folder.icon || "folder" }),
            el("span", { class: "mail-list-name", text: folder.name }),
            folder.favorite ? el("span", { class: "mu-icon", "aria-label": t("favorite"), text: "star" }) : null,
            actionsFor(folder, "folder")));
        for (const kid of own.filter(item => item.parentId === folder.id).sort(byPosition)) walk(kid, depth + 1);
    };
    for (const folder of own.filter(item => !item.parentId || !known.has(item.parentId)).sort(byPosition)) walk(folder, 0);
    const labelRows = labels().filter(item => item.mailboxId === id).sort(byPosition).map(item => el("div", { class: "mail-list-item" },
        el("span", { class: "mail-swatch-dot", style: `background:${item.color}` }),
        el("span", { class: "mail-list-name", text: item.name }),
        item.favorite ? el("span", { class: "mu-icon", "aria-label": t("favorite"), text: "star" }) : null,
        actionsFor(item, "label")));
    const head = (title, onAdd, addLabel) => el("div", { class: "mail-block-head" }, el("h3", { text: title }), button(addLabel, () => { refreshAfter(); onAdd(); }, { iconName: "add" }));
    return [el("p", { class: "mu-muted", text: t("foldersHelp") }),
        head(t("folders"), () => editFolder(null, null, id), t("newFolder")),
        rows.length ? el("div", { class: "mail-list-editor" }, rows) : el("p", { class: "mu-muted", text: t("listEmpty") }),
        head(t("labels"), () => editLabel(null, id), t("newLabel")),
        labelRows.length ? el("div", { class: "mail-list-editor" }, labelRows) : el("p", { class: "mu-muted", text: t("listEmpty") }),
        el("h3", { text: t("navigation") }), pref("layout.navOrder")];
}
