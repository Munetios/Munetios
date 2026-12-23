// Munetios AI in OmniWrite: the AI button at the top right of the editor opens a side panel with Help me write (from a
// prompt) and writing tools (rewrite, shorten, expand, tone, grammar, summarize, continue) for the selection or the
// whole document. Runs on Munetios's self-hosted GPT-OSS servers through /api/ai/assist with safety filters.
// On by default; Settings > Munetios AI turns it off (stored on this device as omniwrite-ai-enabled).
(() => {
    "use strict";
    const STORAGE_KEY = "omniwrite-ai-enabled";
    const EDITOR = ".document-page-editor, #editorArea";
    const ACTIONS = [
        ["rewrite", "edit_note"], ["shorten", "short_text"], ["expand", "notes"], ["formal", "business_center"],
        ["friendly", "sentiment_satisfied"], ["proofread", "spellcheck"], ["summarize", "summarize"], ["continue", "east"],
    ];
    const assist = () => window.MunetiosAIAssist;

    function uiLanguage() {
        try { return localStorage.getItem("omniwrite-lang") || document.documentElement.lang || navigator.language || "en"; }
        catch { return document.documentElement.lang || "en"; }
    }
    function localeCode() {
        const L = window.MunetiosLocales;
        return (L && L.resolve(uiLanguage())) || "en-US";
    }
    function t(key) {
        const all = window.OmniAIStrings || {};
        const value = (all[localeCode()] || {})[key];
        return typeof value === "string" ? value : ((all["en-US"] || {})[key] ?? key);
    }
    const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    function enabled() { try { return localStorage.getItem(STORAGE_KEY) !== "false"; } catch { return true; } }
    function setEnabled(value) { try { localStorage.setItem(STORAGE_KEY, value ? "true" : "false"); } catch { /* storage blocked */ } sync(); }
    function toast(message, type = "info") {
        if (window.MunetiosUI?.toast) window.MunetiosUI.toast(message, { type });
    }
    function h(tag, attrs = {}, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(attrs)) {
            if (value === undefined || value === null || value === false) continue;
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value === true ? "" : value);
        }
        for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        return node;
    }
    const icon = name => h("span", { class: "mu-icon", "aria-hidden": "true", text: name });

    /* ------------------------------------------------------------ selection and document text */
    let saved = null; // { range, editor } from the last selection inside the document
    const editorFor = node => {
        const element = node?.nodeType === 1 ? node : node?.parentElement;
        const editor = element?.closest?.(EDITOR);
        return editor && editor.closest("#editorContent") ? editor : null;
    };
    document.addEventListener("selectionchange", () => {
        const selection = getSelection();
        if (!selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        const editor = editorFor(range.commonAncestorContainer);
        if (!editor) return; // focus moved elsewhere (like this panel): keep the last document selection
        saved = { range: range.cloneRange(), editor };
        if (panel && !panel.hidden) updateScope();
    });
    const selectedText = () => (saved && !saved.range.collapsed && saved.editor.isConnected ? saved.range.toString().trim() : "");
    function documentText() {
        const pages = [...document.querySelectorAll("#editorContent .document-page-editor")];
        const nodes = pages.length ? pages : [document.getElementById("editorArea")].filter(Boolean);
        return nodes.map(node => window.OmniEngineHost?.text(node) ?? (node.innerText || "")).join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    function documentTitle() {
        return (document.getElementById("documentTitle")?.textContent || "").trim();
    }

    function insertText(text, replaceSelection) {
        let editor = saved?.editor?.isConnected ? saved.editor : document.getElementById("editorArea");
        if (!editor) return false;
        if (!editor.isContentEditable) { toast(t("locked"), "error"); return false; }
        editor.focus({ preventScroll: true });
        let range = saved?.range && editor.contains(saved.range.startContainer) ? saved.range.cloneRange() : null;
        if (!range) {
            range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
        }
        if (!replaceSelection) range.collapse(false);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const clean = text.trim();
        const single = !/\n/.test(clean);
        // One paragraph goes in as text so it keeps the surrounding formatting; longer results become paragraphs and lists.
        let ok = false;
        try { ok = single ? document.execCommand("insertText", false, clean) : document.execCommand("insertHTML", false, assist().toHtml(clean)); } catch { ok = false; }
        if (!ok) {
            range.deleteContents();
            const template = document.createElement("template");
            template.innerHTML = single ? escapeHtml(clean) : assist().toHtml(clean);
            range.insertNode(template.content);
            editor.dispatchEvent(new Event("input", { bubbles: true }));
        }
        saved = null;
        return true;
    }

    /* ------------------------------------------------------------ AI button */
    let button = null;
    function ensureButton() {
        const right = document.querySelector("#editorContent .navbar__right");
        if (!right) return null;
        if (!button) {
            button = h("button", { type: "button", id: "omniAiBtn", class: "mu-btn omni-ai-btn", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "omniAiPanel", hidden: true },
                icon("auto_awesome"), h("span", { class: "omni-ai-label" }));
            button.addEventListener("click", () => (panel && !panel.hidden ? closePanel() : openPanel()));
        }
        if (button.parentElement !== right) right.append(button);
        return button;
    }

    /* ------------------------------------------------------------ side panel */
    let panel = null;
    let refs = {};
    let controller = null;
    let lastRequest = null;
    let result = "";

    function buildPanel() {
        const prompt = h("textarea", { class: "mu-textarea", rows: "3", dir: "auto", id: "omniAiPrompt", name: "prompt" });
        const create = h("button", { type: "submit", class: "mu-btn mu-btn-primary" }, icon("auto_awesome"), h("span"));
        const closeButton = h("button", { type: "button", class: "mu-icon-btn mu-icon-btn-soft" }, icon("close"));
        const actions = ACTIONS.map(([task, iconName]) => {
            const chip = h("button", { type: "button", class: "mu-chip", "data-task": task }, icon(iconName), h("span"));
            chip.addEventListener("click", () => runTool(task));
            return chip;
        });
        const status = h("p", { class: "mu-muted omni-ai-status", role: "status", "aria-live": "polite" });
        const output = h("div", { class: "omni-ai-output mu-scroll", "aria-live": "polite" });
        const insert = h("button", { type: "button", class: "mu-btn mu-btn-primary" }, icon("add"), h("span"));
        const replace = h("button", { type: "button", class: "mu-btn" }, icon("swap_horiz"), h("span"));
        const copy = h("button", { type: "button", class: "mu-btn" }, icon("content_copy"), h("span"));
        const retry = h("button", { type: "button", class: "mu-btn" }, icon("refresh"), h("span"));
        const discard = h("button", { type: "button", class: "mu-btn mu-btn-ghost" }, icon("delete"), h("span"));
        // The result reads like a comment in the Comments panel: an icon beside a bubble.
        const resultCard = h("section", { class: "omni-ai-result mu-comments", hidden: true, "aria-labelledby": "omniAiResultTitle" },
            h("article", { class: "mu-comment" }, h("span", { class: "mu-avatar omni-ai-avatar", "aria-hidden": "true" }, icon("auto_awesome")),
                h("div", { class: "mu-comment-bubble" },
                    h("div", { class: "mu-comment-meta" }, h("span", { id: "omniAiResultTitle", class: "omni-ai-result-title" }), status),
                    output)),
            h("div", { class: "mu-dialog-actions omni-ai-result-actions" }, discard, retry, copy, replace, insert));
        // Same structure, classes, and placement as the Comments panel (docked beside the page, bottom sheet on phones).
        const form = h("form", { class: "omni-comment-composer omni-ai-composer", novalidate: true, "aria-labelledby": "omniAiWriteTitle" },
            h("span", { id: "omniAiWriteTitle", class: "mu-field-label" }), prompt, h("div", { class: "mu-dialog-actions" }, create));
        const node = h("aside", { class: "mu-side-panel omni-comments-panel omni-ai-panel", id: "omniAiPanel", "aria-labelledby": "omniAiTitle", hidden: true },
            h("div", { class: "mu-sheet-grip", "aria-hidden": "true" }),
            h("div", { class: "mu-side-panel-header" }, h("span", { class: "mu-icon-circle" }, icon("auto_awesome")), h("h2", { id: "omniAiTitle" }), closeButton),
            form,
            h("section", { class: "omni-ai-section", "aria-labelledby": "omniAiToolsTitle" },
                h("span", { id: "omniAiToolsTitle", class: "mu-field-label" }),
                h("p", { class: "mu-muted omni-ai-scope", "aria-live": "polite" }),
                h("div", { class: "omni-ai-actions", role: "group", "aria-labelledby": "omniAiToolsTitle" }, actions)),
            resultCard,
            h("p", { class: "mu-muted omni-ai-footnote" }, h("span", { class: "mu-icon", "aria-hidden": "true", text: "verified_user" }), h("span", { class: "omni-ai-footnote-text" })));

        closeButton.addEventListener("click", closePanel);
        form.addEventListener("submit", event => { event.preventDefault(); runWrite(); });
        prompt.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); runWrite(); } });
        node.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); closePanel(); } });
        insert.addEventListener("click", () => { if (result && insertText(result, false)) { toast(t("inserted"), "success"); clearResult(); } });
        replace.addEventListener("click", () => { if (result && insertText(result, true)) { toast(t("inserted"), "success"); clearResult(); } });
        copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(result); toast(t("copied"), "success"); } catch { toast(t("errCopy"), "error"); } });
        retry.addEventListener("click", () => lastRequest && run(lastRequest));
        discard.addEventListener("click", clearResult);
        refs = { prompt, create, closeButton, actions, status, output, resultCard, insert, replace, copy, retry, discard };
        return node;
    }

    function label() {
        if (button) {
            button.querySelector(".omni-ai-label").textContent = t("button");
            button.setAttribute("aria-label", t("buttonLabel"));
            button.setAttribute("data-tooltip", t("buttonLabel"));
        }
        if (!panel) return;
        panel.querySelector("#omniAiTitle").textContent = t("title");
        panel.querySelector("#omniAiWriteTitle").textContent = t("helpMeWrite");
        panel.querySelector("#omniAiToolsTitle").textContent = t("tools");
        panel.querySelector("#omniAiResultTitle").textContent = t("result");
        panel.querySelector(".omni-ai-footnote-text").textContent = t("safetyShort");
        refs.prompt.placeholder = t("promptPlaceholder");
        refs.prompt.setAttribute("aria-label", t("promptLabel"));
        refs.create.querySelector("span:last-child").textContent = t("create");
        refs.closeButton.setAttribute("aria-label", t("close"));
        refs.closeButton.setAttribute("data-tooltip", t("close"));
        refs.actions.forEach(chip => { chip.querySelector("span:last-child").textContent = t("act_" + chip.dataset.task); });
        for (const [node, key] of [[refs.insert, "insert"], [refs.replace, "replaceSelection"], [refs.copy, "copy"], [refs.retry, "retry"], [refs.discard, "discard"]]) node.querySelector("span:last-child").textContent = t(key);
        updateScope();
    }

    function updateScope() {
        if (!panel) return;
        const scope = panel.querySelector(".omni-ai-scope");
        const selection = selectedText();
        scope.textContent = selection ? t("scopeSelection") : documentText() ? t("scopeDocument") : t("scopeEmpty");
        if (!refs.resultCard.hidden && result) refs.replace.hidden = !selection;
    }

    // Both panels use the same spot beside the page, so only one is open at a time.
    const commentsPanel = () => document.getElementById("omniCommentsPanel");
    function openPanel() {
        if (!enabled()) return;
        const editor = document.querySelector("#editorContent .editor-content-editor");
        if (!editor) return;
        if (!panel) panel = buildPanel();
        const comments = commentsPanel();
        if (comments && !comments.hidden) comments.querySelector('[data-action="close"]')?.click();
        if (panel.parentElement !== editor) editor.prepend(panel);
        label();
        panel.hidden = false;
        document.body.classList.add("omni-comments-open", "omni-ai-open");
        button?.setAttribute("aria-expanded", "true");
        window.dispatchEvent(new Event("resize"));
        setTimeout(() => refs.prompt.focus(), 40);
    }
    function closePanel({ restoreFocus = true } = {}) {
        if (!panel || panel.hidden) return;
        controller?.abort();
        panel.hidden = true;
        document.body.classList.remove("omni-ai-open");
        const comments = commentsPanel();
        if (!comments || comments.hidden) document.body.classList.remove("omni-comments-open");
        button?.setAttribute("aria-expanded", "false");
        window.dispatchEvent(new Event("resize"));
        if (restoreFocus && button && !button.hidden) button.focus();
    }
    function clearResult() {
        controller?.abort();
        result = "";
        lastRequest = null;
        refs.resultCard.hidden = true;
        refs.output.replaceChildren();
        refs.status.textContent = "";
    }

    function errorText(error) {
        if (error?.code === "blocked") return t(error.stage === "request" ? "errBlockedRequest" : "errBlockedReply");
        if (error?.code === "safetyUnavailable") return t("errSafetyUnavailable");
        if (error?.code === "offline") return t("errOffline");
        if (error?.code === "aiBusy") return t("errBusy");
        return t("errUnavailable");
    }

    function setBusy(busy) {
        refs.create.disabled = busy;
        refs.prompt.readOnly = busy;
        refs.actions.forEach(chip => { chip.disabled = busy; });
    }
    function showResultActions(ready, hasSelection) {
        refs.insert.hidden = !ready;
        refs.replace.hidden = !ready || !hasSelection;
        refs.copy.hidden = !ready;
        refs.retry.hidden = !ready;
        refs.discard.hidden = false;
    }
    const skeleton = () => h("div", { class: "omni-ai-skeleton", "aria-hidden": "true" },
        h("span", { class: "mu-skeleton is-text" }), h("span", { class: "mu-skeleton is-text" }), h("span", { class: "mu-skeleton is-text", style: "width:60%" }));

    function runWrite() {
        const prompt = refs.prompt.value.trim();
        if (!prompt) { refs.resultCard.hidden = false; refs.output.replaceChildren(); refs.status.textContent = t("errEmptyPrompt"); showResultActions(false, false); refs.prompt.focus(); return; }
        const context = selectedText() || documentText();
        run({ task: "write", prompt, source: context.slice(-6000) });
    }
    function runTool(task) {
        const selection = selectedText();
        const source = selection || documentText();
        if (!source) { refs.resultCard.hidden = false; refs.output.replaceChildren(); refs.status.textContent = t("errNoText"); showResultActions(false, false); return; }
        run({ task, source, prompt: refs.prompt.value.trim() && task !== "proofread" ? refs.prompt.value.trim() : "", hasSelection: Boolean(selection) });
    }

    async function run(request) {
        controller?.abort();
        const mine = new AbortController();
        controller = mine;
        lastRequest = request;
        result = "";
        const hasSelection = request.hasSelection ?? Boolean(selectedText());
        refs.resultCard.hidden = false;
        showResultActions(false, hasSelection);
        refs.retry.hidden = true;
        refs.status.textContent = t("writing");
        refs.output.replaceChildren(skeleton());
        setBusy(true);
        try {
            const text = await assist().stream({
                app: "omniwrite", task: request.task, locale: uiLanguage().replace(/_/g, "-"),
                prompt: request.prompt || "", source: request.source || "", context: { subject: documentTitle() },
            }, {
                signal: mine.signal,
                onDelta: preview => { if (mine === controller) refs.output.innerHTML = assist().toHtml(preview); },
                onStatus: stage => { if (mine === controller) refs.status.textContent = stage === "checking" ? t("checking") : t("writing"); },
            });
            if (mine !== controller) return;
            result = text;
            refs.output.innerHTML = assist().toHtml(text);
            refs.status.textContent = t("disclaimer");
            showResultActions(true, hasSelection && Boolean(selectedText()));
        } catch (error) {
            if (error?.name === "AbortError" || mine !== controller) return;
            result = "";
            refs.output.replaceChildren(h("p", { class: "omni-ai-error" }, icon(error?.code === "blocked" ? "gpp_maybe" : "error"), h("span", { text: errorText(error) })));
            refs.status.textContent = "";
            showResultActions(false, false);
            refs.retry.hidden = error?.code === "blocked";
        } finally {
            if (mine === controller) setBusy(false);
        }
    }

    /* ------------------------------------------------------------ on/off */
    function sync() {
        const on = enabled() && Boolean(assist());
        const node = ensureButton();
        if (node) node.hidden = !on;
        if (!on) closePanel();
        label();
    }

    /* ------------------------------------------------------------ Settings > Munetios AI */
    const settingsNavHtml = () => `<div class="settings-sidebar-item" data-target="aiSettingsCard"><icon>auto_awesome</icon><div class="settings-sidebar-copy"><strong>${escapeHtml(t("settingsNav"))}</strong><span>${escapeHtml(t("settingsNavDesc"))}</span></div></div>`;
    const settingsCardHtml = () => `
                    <div class="settings-card" id="aiSettingsCard">
                        <h3><icon class="omni-settings-section-icon" aria-hidden="true">auto_awesome</icon><span>${escapeHtml(t("title"))}</span></h3>
                        <p>${escapeHtml(t("settingsDesc"))}</p>
                        <div class="settings-grid">
                            <div class="settings-row">
                                <div class="settings-row-info">
                                    <div class="settings-row-title" id="omniAiToggleTitle">${escapeHtml(t("toggleTitle"))}</div>
                                    <div class="settings-row-subtitle">${escapeHtml(t("toggleDesc"))}</div>
                                </div>
                                <label class="setting-toggle"><input type="checkbox" id="omniAiToggle" aria-labelledby="omniAiToggleTitle"><span class="setting-toggle-track"></span></label>
                            </div>
                            <div class="settings-row">
                                <div class="settings-row-info">
                                    <div class="settings-row-title">${escapeHtml(t("statusTitle"))}</div>
                                    <div class="settings-row-subtitle">${escapeHtml(t("statusDesc"))}</div>
                                </div>
                                <span class="omni-ai-model-status" id="omniAiModelStatus" role="status"><span class="mu-icon" aria-hidden="true">hourglass_empty</span><span>${escapeHtml(t("statusChecking"))}</span></span>
                            </div>
                        </div>
                        <div class="mu-alert omni-ai-safety" role="status"><span class="mu-icon" aria-hidden="true">verified_user</span><div class="mu-alert-body"><span class="mu-alert-title">${escapeHtml(t("safetyTitle"))}</span><span class="mu-muted">${escapeHtml(t("safetyDetail"))}</span></div></div>
                        <p class="omni-ai-privacy">${escapeHtml(t("privacyNote"))}</p>
                    </div>`;
    function bindSettings(modal) {
        const toggle = modal?.querySelector("#omniAiToggle");
        if (!toggle) return;
        toggle.checked = enabled();
        toggle.addEventListener("change", () => {
            setEnabled(toggle.checked);
            toast(toggle.checked ? t("turnedOn") : t("turnedOff"), "success");
        });
        const status = modal.querySelector("#omniAiModelStatus");
        assist()?.status().then(info => {
            if (!status?.isConnected) return;
            status.querySelector(".mu-icon").textContent = info.available ? "check_circle" : "error";
            status.querySelector("span:last-child").textContent = info.available ? t("statusReady") : t("statusUnavailable");
        });
    }

    /* ------------------------------------------------------------ start */
    function start() {
        sync();
        // OmniWrite sets <html lang> when the language changes.
        new MutationObserver(() => label()).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
        // The topbar customizer may rebuild the right side of the navbar; keep the AI button in it.
        const right = document.querySelector("#editorContent .navbar__right");
        if (right) new MutationObserver(() => { if (button && button.parentElement !== right) right.append(button); }).observe(right, { childList: true });
        // Opening Comments closes the AI panel (they share the same place beside the page).
        new MutationObserver(() => {
            const comments = commentsPanel();
            if (comments && !comments.hidden && panel && !panel.hidden) closePanel({ restoreFocus: false });
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
        window.addEventListener("storage", event => { if (event.key === STORAGE_KEY) sync(); if (event.key === "omniwrite-lang") label(); });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();

    window.OmniAI = Object.freeze({ t, enabled, setEnabled, open: openPanel, close: closePanel, settingsNavHtml, settingsCardHtml, bindSettings });
})();
