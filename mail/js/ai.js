// Munetios AI in Mail: Help me write in Write, on-demand AI overviews, and the AI settings page.
// Runs GPT-OSS on Cloudflare Workers AI (the munetios-ai Worker) through /api/ai/assist, with safety filters on every request and reply.
// On by default; Settings > Munetios AI turns it off (synced preference behavior.ai).
import { state, on } from "./state.js";
import { t, currentLocale } from "./i18n.js";
import { el, icon, button, dialog, toast, alertBox, settingRow } from "./ui.js";
import { htmlToText } from "./html-tools.js";
import { linkRisk } from "./render-email.js";

const assist = () => window.MunetiosAIAssist;
export const aiEnabled = () => Boolean(state.prefs?.behavior?.ai) && Boolean(assist());

export function aiError(error) {
    if (error?.code === "blocked") return t(error.stage === "request" ? "aiErrBlockedRequest" : "aiErrBlockedReply");
    if (error?.code === "safetyUnavailable") return t("aiErrSafetyUnavailable");
    if (error?.code === "offline") return t("aiErrOffline");
    if (error?.code === "aiBusy") return t("aiErrBusy");
    return t("aiErrUnavailable");
}

// Shows streamed text as a preview: html is built from escaped text only.
function renderText(node, text) { node.innerHTML = assist().toHtml(text); }

function skeleton() {
    return el("div", { class: "mail-ai-skeleton", "aria-hidden": "true" },
        el("span", { class: "mu-skeleton is-text" }), el("span", { class: "mu-skeleton is-text" }), el("span", { class: "mu-skeleton is-text", style: "width:60%" }));
}

/* ---------------------------------------------------------------- Settings > Munetios AI */
export function aiSettings(toggle) {
    const statusIcon = icon("hourglass_empty");
    const statusText = el("span", { text: t("aiStatusChecking") });
    assist()?.status().then(result => {
        statusIcon.textContent = result.available ? "check_circle" : "error";
        statusText.textContent = result.available ? t("aiStatusReady") : t("aiStatusUnavailable");
    });
    return [
        el("p", { class: "mu-muted", text: t("aiSettingsHelp") }),
        toggle,
        settingRow(t("aiStatusLabel"), t("aiModelDetail"), el("span", { class: "mail-ai-status", role: "status" }, statusIcon, statusText)),
        alertBox("", "verified_user", t("aiSafetyTitle"), t("aiSafetyDetail")),
        el("p", { class: "mu-muted", text: t("aiPrivacyNote") }),
    ];
}

/* ---------------------------------------------------------------- Help me write (Write window) */
function draftParts(composer) {
    if (composer.mode === "rich" && composer.editor) {
        const area = composer.editor.area;
        const copy = area.cloneNode(true);
        copy.querySelectorAll("[data-signature], .mail-quote").forEach(node => node.remove());
        const quote = area.querySelector(".mail-quote");
        return { draft: htmlToText(copy.innerHTML), original: quote ? htmlToText(quote.innerHTML) : "" };
    }
    if (composer.mode === "plain" && composer.plain) {
        const lines = composer.plain.value.split("\n");
        const firstQuote = lines.findIndex(line => line.startsWith(">"));
        return firstQuote === -1
            ? { draft: composer.plain.value.trim(), original: "" }
            : { draft: lines.slice(0, firstQuote).join("\n").trim(), original: lines.slice(firstQuote).map(line => line.replace(/^>\s?/, "")).join("\n").trim() };
    }
    return { draft: "", original: "" };
}

const canInsert = composer => (composer.mode === "rich" && composer.editor) || (composer.mode === "plain" && composer.plain);

function insertIntoComposer(composer, text, replace) {
    if (composer.mode === "rich" && composer.editor) {
        const area = composer.editor.area;
        const anchor = area.querySelector("[data-signature]") || area.querySelector(".mail-quote");
        const top = anchor ? [...area.childNodes].find(node => node === anchor || node.contains?.(anchor)) : null;
        const isEmpty = node => !node.textContent.trim() && !node.querySelector?.("img, table, hr");
        for (const node of [...area.childNodes]) {
            if (node === top) break;
            if (replace || isEmpty(node)) node.remove();
        }
        const template = document.createElement("template");
        template.innerHTML = assist().toHtml(text);
        if (top) area.insertBefore(template.content, top); else area.append(template.content);
        composer.editor.record();
        composer.changed();
        composer.editor.focus();
        return true;
    }
    if (composer.mode === "plain" && composer.plain) {
        const field = composer.plain;
        if (replace) {
            const { original } = draftParts(composer);
            const quoteStart = field.value.split("\n").findIndex(line => line.startsWith(">"));
            field.value = text + (original && quoteStart !== -1 ? "\n\n" + field.value.split("\n").slice(quoteStart).join("\n") : "");
        } else {
            field.setRangeText((field.selectionStart ? "\n\n" : "") + text, field.selectionStart, field.selectionEnd, "end");
        }
        field.dispatchEvent(new Event("input", { bubbles: true }));
        composer.changed();
        field.focus();
        return true;
    }
    return false;
}

export function helpMeWrite(composer) {
    if (!aiEnabled()) return;
    let controller = null;
    let result = "";
    let lastRequest = null;
    const { draft } = draftParts(composer);
    const prompt = el("textarea", { class: "mu-textarea mu-scroll", rows: "3", dir: "auto", placeholder: t("aiPromptPlaceholder"), "aria-label": t("aiPromptLabel") });
    const create = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-sm mu-icon-btn-primary", "aria-label": t("aiCreate"), "data-tooltip": t("aiCreate") }, icon("arrow_upward"));
    const composerBox = el("div", { class: "mu-prompt-field" }, el("div", { class: "mu-capsule mu-prompt-composer liquid-glass" }, el("span", { class: "mu-icon-btn mu-icon-btn-sm mu-icon-btn-soft", "aria-hidden": "true" }, icon("auto_awesome")), prompt, el("div", { class: "mu-prompt-end" }, create)));
    const refine = el("div", { class: "mail-ai-chips", role: "group", "aria-label": t("aiRefineDraft"), hidden: !draft },
        ...[["formal", "business_center", "aiToneFormal"], ["friendly", "sentiment_satisfied", "aiToneFriendly"], ["shorten", "short_text", "aiToneShorter"], ["expand", "notes", "aiToneLonger"], ["proofread", "spellcheck", "aiProofread"]]
            .map(([task, iconName, label]) => el("button", { type: "button", class: "mu-chip", onclick: () => run({ task, source: draftParts(composer).draft }) }, icon(iconName), t(label))));
    const status = el("p", { class: "mu-muted mail-ai-status-text", role: "status", "aria-live": "polite" });
    const output = el("div", { class: "mail-ai-result mu-scroll", "aria-live": "polite", hidden: true });
    const hint = el("p", { class: "mu-muted", text: t("aiInsertModeHint"), hidden: Boolean(canInsert(composer)) });
    const retry = button(t("retry"), () => lastRequest && run(lastRequest), { iconName: "refresh", hidden: true });
    const copy = button(t("aiCopy"), async () => { try { await navigator.clipboard.writeText(result); toast(t("copied"), "success"); } catch { toast(t("aiErrUnavailable"), "error"); } }, { iconName: "content_copy", hidden: true });
    const replace = button(t("aiReplaceDraft"), () => { if (insertIntoComposer(composer, result, true)) { toast(t("aiInserted"), "success"); d.close(); } }, { iconName: "swap_horiz", hidden: true });
    const insert = button(t("aiInsert"), () => { if (insertIntoComposer(composer, result, false)) { toast(t("aiInserted"), "success"); d.close(); } }, { primary: true, iconName: "add", hidden: true });

    const setBusy = busy => {
        create.disabled = busy;
        refine.querySelectorAll("button").forEach(node => { node.disabled = busy; });
        prompt.readOnly = busy;
    };
    const showActions = ready => {
        const insertable = ready && canInsert(composer);
        insert.hidden = !insertable;
        replace.hidden = !insertable || !draftParts(composer).draft;
        copy.hidden = !ready;
        retry.hidden = !lastRequest || !ready;
    };

    async function run({ task, source = "" }) {
        if (task === "write" && !prompt.value.trim()) { status.textContent = t("aiErrEmptyPrompt"); prompt.focus(); return; }
        controller?.abort();
        controller = new AbortController();
        const mine = controller;
        lastRequest = { task, source };
        result = "";
        showActions(false);
        retry.hidden = true;
        setBusy(true);
        status.textContent = t("aiWriting");
        output.hidden = false;
        output.replaceChildren(skeleton());
        const parts = draftParts(composer);
        const box = state.boot?.mailboxes?.find(item => item.id === composer.mailboxId);
        const sender = box?.senders?.find(item => item.address === composer.from)?.displayName || box?.displayName || "";
        try {
            result = await assist().stream({
                app: "mail", task, locale: currentLocale(),
                prompt: task === "write" ? prompt.value.trim() : "",
                source: task === "write" ? parts.draft : source,
                context: { subject: composer.subject || "", email: parts.original, senderName: sender },
            }, {
                signal: mine.signal,
                onDelta: preview => { if (mine === controller) renderText(output, preview); },
                onStatus: stage => { if (mine === controller) status.textContent = stage === "checking" ? t("aiChecking") : t("aiWriting"); },
            });
            if (mine !== controller) return;
            renderText(output, result);
            status.textContent = t("aiDisclaimer");
            showActions(true);
        } catch (error) {
            if (error?.name === "AbortError" || mine !== controller) return;
            result = "";
            output.replaceChildren(alertBox(error?.code === "blocked" ? "warning" : "danger", error?.code === "blocked" ? "gpp_maybe" : "error", aiError(error), ""));
            status.textContent = "";
            retry.hidden = error?.code === "blocked";
        } finally {
            if (mine === controller) setBusy(false);
        }
    }

    create.addEventListener("click", () => run({ task: "write" }));
    prompt.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); run({ task: "write" }); } });
    const d = dialog({
        title: t("helpMeWrite"), iconName: "auto_awesome", className: "mail-ai-dialog",
        content: [composerBox, refine, status, output, hint, el("p", { class: "mu-muted mail-ai-footnote" }, icon("verified_user"), t("aiSafetyShort"))],
        actions: [retry, copy, replace, insert],
        onClose: () => controller?.abort(),
    });
    setTimeout(() => prompt.focus(), 60);
}

/* ---------------------------------------------------------------- AI overview (reading pane) */
const overviews = new Map(); // message id → approved overview text, for this session only
let overviewController = null;

// Turning Munetios AI off removes overviews already on screen and stops any that are being written.
on("prefsChanged", () => {
    if (aiEnabled()) return;
    overviewController?.abort();
    document.querySelectorAll(".mail-ai-overview").forEach(node => node.remove());
});

// What Mail already found out about a received message, so the overview agrees with the "Sender verified" panel.
function mailChecks(message) {
    if (message.direction !== "in") return undefined;
    const { spf, dkim, dmarc } = message.auth || {};
    const links = message.html ? [...new DOMParser().parseFromString(message.html, "text/html").querySelectorAll("a[href]")] : [];
    const risks = links.map(link => linkRisk(link.getAttribute("href").trim(), link.textContent)).filter(Boolean);
    return { spf, dkim, dmarc, inSpam: message.folder === "spam", signs: [...new Set([...(message.spamReasons || []), ...risks])] };
}

export function overviewCard(message) {
    overviewController?.abort();
    overviewController = null;
    if (!aiEnabled() || !message?.id) return null;
    const source = (message.text || htmlToText(message.html || "")).trim();
    if (!source) return null;
    const body = el("div", { class: "mail-ai-overview-body", "aria-live": "polite" });
    const status = el("span", { class: "mu-muted mail-ai-status-text", role: "status" });
    const refresh = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-sm", "aria-label": t("aiRegenerate"), "data-tooltip": t("aiRegenerate"), hidden: true }, icon("refresh"));
    const toggle = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-sm", "aria-label": t("aiHideOverview"), "data-tooltip": t("aiHideOverview"), "aria-expanded": "true" }, icon("expand_less"));
    const card = el("section", { class: "mail-ai-overview", "aria-label": t("aiOverview") },
        el("div", { class: "mail-ai-overview-head" }, icon("auto_awesome"), el("h3", { text: t("aiOverview") }), status, el("span", { class: "mail-spacer" }), refresh, toggle),
        body, el("p", { class: "mu-muted mail-ai-footnote" }, icon("verified_user"), t("aiOverviewFootnote")));
    toggle.addEventListener("click", () => {
        const open = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(open));
        toggle.querySelector(".mu-icon").textContent = open ? "expand_less" : "expand_more";
        toggle.setAttribute("aria-label", t(open ? "aiHideOverview" : "aiShowOverview"));
        toggle.dataset.tooltip = t(open ? "aiHideOverview" : "aiShowOverview");
        card.classList.toggle("is-collapsed", !open);
    });

    const run = async () => {
        if (!card.isConnected || !aiEnabled()) return;
        overviewController?.abort();
        const controller = new AbortController();
        overviewController = controller;
        refresh.hidden = true;
        status.textContent = t("aiWriting");
        body.replaceChildren(skeleton());
        try {
            const text = await assist().stream({
                app: "mail", task: "overview", locale: currentLocale(),
                context: { email: source, subject: message.subject || "", from: message.from ? (message.from.name ? `${message.from.name} <${message.from.email}>` : message.from.email) : "", checks: mailChecks(message) },
            }, {
                signal: controller.signal,
                onDelta: preview => { if (!card.isConnected) { controller.abort(); return; } renderText(body, preview); },
                onStatus: stage => { status.textContent = stage === "checking" ? t("aiChecking") : t("aiWriting"); },
            });
            overviews.set(message.id, text);
            renderText(body, text);
            status.textContent = "";
        } catch (error) {
            if (error?.name === "AbortError") return;
            status.textContent = "";
            body.replaceChildren(el("p", { class: "mail-ai-error" }, icon(error?.code === "blocked" ? "gpp_maybe" : "error"), aiError(error)));
        } finally {
            if (overviewController === controller) overviewController = null;
            refresh.hidden = false;
        }
    };
    refresh.addEventListener("click", run);

    if (overviews.has(message.id)) {
        renderText(body, overviews.get(message.id));
        refresh.hidden = false;
    } else {
        const notice = el("p", { class: "mu-muted", id: "mail-ai-overview-privacy", text: t("aiOverviewPrivacy") });
        const create = button(t("aiOverviewGenerate"), run, { iconName: "auto_awesome" });
        create.setAttribute("aria-describedby", notice.id);
        body.replaceChildren(notice, create);
    }
    return card;
}
