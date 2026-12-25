// File preview: images, video, audio, PDF, text, Markdown, code, CSV/TSV, Office documents, OmniWrite and
// Sheets files, fonts, and ZIP contents. HTML runs in an isolated preview, and SVG is shown as an image.
import { state, emit } from "./state.js";
import { contentUrl, get } from "./api.js";
import { t, formatBytes, formatDate } from "./i18n.js";
import { el, icon, iconButton, button, errorToast, segmented, closeAllMenus, copyText, toast } from "./ui.js";
import * as Formats from "./formats.js";
import * as Offline from "./offline.js";
import * as Vault from "./vault.js";
import { designPreview } from "./design-preview.js";
import * as Encryption from "./encryption.js";
import { localBlob } from "./guest.js";
import { mediaPlayer } from "./media-player.js";

const Types = window.MunetiosDriveTypes;
let overlay = null, current = null, list = [], zoom = 1, objectUrls = [], handlers = {}, opener = null, renderController = null;

export function setHandlers(next) { handlers = { ...handlers, ...next }; }
const revoke = () => { for (const url of objectUrls) URL.revokeObjectURL(url); objectUrls = []; };
const blobUrl = blob => { const url = URL.createObjectURL(blob); objectUrls.push(url); return url; };

// Gets the file as a Blob: offline copy when it matches (or when offline), decrypted copy for locked files.
async function fileBlob(item, { version = null, signal } = {}) {
    signal?.throwIfAborted();
    if (item.local) {
        if (!state.guest) throw Object.assign(new Error("notFound"), { code: "notFound" });
        const blob = await localBlob(item.id);
        return blob.type === item.mime ? blob : blob.slice(0, blob.size, item.mime);
    }
    if (!version) {
        const saved = await Offline.offlineFile(item.id);
        if (saved && (saved.versionId === item.currentVersionId || !navigator.onLine)) {
            if (saved.item.encryption) return Encryption.decryptFile(saved.blob, saved.item.encryption, saved.item.encryptionEnvelope, saved.item.mime, signal);
            return item.locked ? Vault.decryptFile(new Response(saved.blob), item.lockMeta) : saved.blob;
        }
    }
    const info = item.encryption ? await Encryption.keyInfo(item.id, { version, signal }) : null;
    if (item.encryption && !info?.encryption) throw Object.assign(new Error("encryptionAccessChanged"), { code: "encryptionAccessChanged" });
    const response = await fetch(contentUrl(item.id, { version: info?.versionId || version }), { credentials: "same-origin", signal });
    if (!response.ok) throw Object.assign(new Error("load"), { code: response.status === 404 ? "notFound" : response.status === 403 ? "noPermission" : "unavailable", status: response.status });
    if (info) return Encryption.decryptFile(await response.blob(), info.encryption, info.envelope, info.mime, signal);
    return item.locked ? Vault.decryptFile(response, item.lockMeta) : response.blob();
}
const needsBlob = item => item.local || item.locked || item.encryption || (!navigator.onLine) || Offline.isOffline(item.id);

// "Copy all text" for JavaScript, HTML, and CSS files. Files whose owner turned downloads off can't be copied whole either.
export const canCopyText = item => /\.(?:js|mjs|cjs|html?|css)$/i.test(item?.name || "") && item.canDownload !== false;
export async function copyAllText(item) {
    try {
        if (item.locked && !Vault.unlocked()) { await handlers.unlockVault?.(); if (!Vault.unlocked()) return; }
        const text = item.publicUrl ? fetchOk(item.publicUrl).then(response => response.text()) : fileBlob(item).then(blob => blob.text());
        if (!await copyText(text)) throw new Error("copy");
        toast(t("allTextCopied"), "success");
    } catch (error) { errorToast("errCopyText", error, () => copyAllText(item)); }
}

export async function open(item, items = null) {
    if (item.kind === "shortcut") { if (!item.target) return; item = { ...item.target, id: item.targetId, kind: item.target.kind }; }
    if (!item.local && !item.publicToken && navigator.onLine && ["msheet", "mwrite", "mdesign"].includes(item.ext)) {
        const accountId = state.account?.id;
        try { ({ item } = await get(`/items/${item.id}`, { retry: false })); } catch { /* The available offline version can still be previewed. */ }
        if (state.account?.id !== accountId) return;
    }
    if (item.locked && !Vault.unlocked()) { await handlers.unlockVault?.(); if (!Vault.unlocked()) return; }
    list = (items || state.items).filter(entry => entry.kind === "file" || (entry.kind === "shortcut" && entry.target?.kind === "file"));
    if (!list.some(entry => entry.id === item.id)) list = [item];
    opener ||= document.activeElement;
    build();
    await show(item);
}
function build() {
    if (overlay?.isConnected) return;
    overlay = el("div", { class: "drive-preview", role: "dialog", "aria-modal": "true", "aria-labelledby": "previewTitle", tabindex: "-1" });
    overlay.addEventListener("keydown", onKey);
    document.body.append(overlay);
    document.body.classList.add("drive-preview-open");
}
export function close() {
    if (!overlay) return;
    renderController?.abort();
    closeAllMenus();
    revoke();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    overlay.remove();
    overlay = null; current = null;
    document.body.classList.remove("drive-preview-open");
    opener?.focus?.({ preventScroll: true });
    opener = null;
}
document.addEventListener("mu-before-modal-open", close);
export const isOpen = () => Boolean(overlay);
export function refreshVersion(item) {
    if (item.id !== current?.id || item.currentVersionId === current.currentVersionId) return;
    list = list.map(entry => entry.id === item.id ? item : entry);
    void show(item);
}

async function show(item) {
    if (!overlay) return;
    closeAllMenus();
    renderController?.abort();
    renderController = new AbortController();
    const { signal } = renderController;
    revoke();
    current = item;
    zoom = 1;
    const index = list.findIndex(entry => entry.id === item.id);
    const kind = item.locked ? Types.previewKind(item.name, JSON.parse(item.lockMeta || "{}").mime) : Types.previewKind(item.name, item.mime);
    const zoomable = ["image", "svg", "text", "code", "markdown", "document", "mwrite", "mdesign", "model", "table", "spreadsheet", "msheet", "presentation", "zip", "html", "font"].includes(kind);
    const body = el("div", { class: "drive-preview-body", "data-kind": kind });
    const stage = el("div", { class: "drive-preview-stage" });
    body.append(stage);
    const zoomLabel = el("output", { class: "drive-zoom-label", text: "100%" });
    const setZoom = value => { zoom = Math.min(5, Math.max(0.25, value)); stage.style.setProperty("--zoom", zoom); zoomLabel.textContent = Math.round(zoom * 100) + "%"; };
    const toolbar = el("header", { class: "drive-preview-bar mu-glass" },
        iconButton("arrow_back", t("closePreview"), close),
        el("span", { class: "drive-preview-icon" }, icon(item.locked || item.encryption ? "lock" : Types.iconOf(item.name, item.category))),
        el("div", { class: "drive-preview-title" }, el("h2", { id: "previewTitle", text: item.name }), el("span", { class: "mu-muted", text: `${formatBytes(item.size)} · ${formatDate(item.modifiedAt, { withTime: true })}` })),
        el("div", { class: "drive-preview-tools" },
            zoomable ? iconButton("zoom_out", t("zoomOut"), () => setZoom(zoom / 1.25), { "data-preview": "zoomOut" }) : null,
            zoomable ? zoomLabel : null,
            zoomable ? iconButton("zoom_in", t("zoomIn"), () => setZoom(zoom * 1.25), { "data-preview": "zoomIn" }) : null,
            iconButton("fullscreen", t("fullscreen"), () => (document.fullscreenElement ? document.exitFullscreen() : overlay.requestFullscreen?.())?.catch?.(() => {}), { "data-preview": "fullscreen" }),
            canCopyText(item) ? iconButton("content_copy", t("copyAllText"), () => copyAllText(item), { "data-preview": "copyText", "data-org-policy": "drive.downloads" }) : null,
            handlers.openWith?.(item) ? iconButton("open_in_new", t("openWith"), event => handlers.openWithMenu?.(event.currentTarget, item), { "aria-haspopup": "menu", "aria-expanded": "false" }) : null,
            !item.local && !item.locked && handlers.share ? iconButton("person_add", t("share"), () => handlers.share(item)) : null,
            handlers.download && item.canDownload !== false ? iconButton("download", t("download"), () => handlers.download(item), { "data-org-policy": "drive.downloads" }) : null,
            handlers.details ? iconButton("info", t("fileInformation"), () => { close(); handlers.details(item); }) : null,
            iconButton("close", t("close"), close)));
    const nav = list.length > 1 ? [
        el("button", { type: "button", class: "mu-icon-btn drive-preview-nav is-prev", "aria-label": t("previousFile"), disabled: index <= 0 || undefined, onclick: () => step(-1) }, icon(document.documentElement.dir === "rtl" ? "chevron_right" : "chevron_left")),
        el("button", { type: "button", class: "mu-icon-btn drive-preview-nav is-next", "aria-label": t("nextFile"), disabled: index >= list.length - 1 || undefined, onclick: () => step(1) }, icon(document.documentElement.dir === "rtl" ? "chevron_left" : "chevron_right")),
    ] : [];
    overlay.replaceChildren(toolbar, body, ...nav, el("div", { class: "drive-preview-count mu-muted", "aria-live": "polite", text: list.length > 1 ? t("fileOfFiles", { index: index + 1, count: list.length }) : "" }));
    overlay.focus({ preventScroll: true });
    body.addEventListener("wheel", event => { if (zoomable && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? 1.1 : 0.9)); } }, { passive: false });
    stage.append(el("div", { class: "drive-preview-loading" }, el("span", { class: "mu-skeleton drive-preview-skeleton" })));
    if (state.prefs?.privacy.recordViews !== false && !item.publicToken) handlers.viewed?.(item);
    try {
        const node = await render(item, kind, signal);
        if (signal.aborted) return;
        stage.replaceChildren(node);
    } catch (error) {
        if (signal.aborted) return;
        stage.replaceChildren(Formats.unsupported(item, handlers.download && item.canDownload !== false ? () => handlers.download(item) : null));
        if (error?.code) errorToast("errPreview", error, () => show(item));
    }
}
function step(delta) {
    const index = list.findIndex(entry => entry.id === current?.id);
    const next = list[index + delta];
    if (!next) return;
    void show(next.kind === "shortcut" ? { ...next.target, id: next.targetId } : next);
}
function onKey(event) {
    if (event.target.closest("input, textarea, .drive-menu")) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "ArrowRight" && !event.target.closest(".svp-player, .drive-code, .drive-table-preview, .drive-sheet-grid")) { event.preventDefault(); step(document.documentElement.dir === "rtl" ? -1 : 1); }
    else if (event.key === "ArrowLeft" && !event.target.closest(".svp-player, .drive-code, .drive-table-preview, .drive-sheet-grid")) { event.preventDefault(); step(document.documentElement.dir === "rtl" ? 1 : -1); }
    else if ((event.key === "+" || event.key === "=") && !event.ctrlKey) overlay.querySelector('[data-preview="zoomIn"]')?.click();
    else if (event.key === "-" && !event.ctrlKey) overlay.querySelector('[data-preview="zoomOut"]')?.click();
    else if (event.key === "f" && !event.ctrlKey && !event.metaKey) overlay.querySelector('[data-preview="fullscreen"]')?.click();
    else if (event.key === "Tab") {
        const focusable = [...overlay.querySelectorAll("button:not([disabled]):not([hidden]), input:not([hidden]), [tabindex='0'], iframe, a[href]")];
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
}

async function render(item, kind, signal) {
    const createUrl = blob => { signal.throwIfAborted(); return blobUrl(blob); };
    const readBlob = () => fileBlob(item, { signal });
    const url = item.publicUrl || contentUrl(item.id);
    // Media streams straight from the server (HTTP range requests); locked and offline files use a decrypted local copy.
    const source = async () => (item.publicUrl ? item.publicUrl : needsBlob(item) ? createUrl(await readBlob()) : url);
    const text = async () => (item.publicUrl ? (await fetchOk(item.publicUrl, { signal })).text() : (await readBlob()).text());
    switch (kind) {
        case "image": return el("img", { class: "drive-preview-image", src: await source(), alt: item.name, draggable: "false" });
        case "svg": {
            // SVG is always shown through <img>, where scripts and external loads are disabled.
            const svg = await text();
            return el("img", { class: "drive-preview-image", src: createUrl(new Blob([svg], { type: "image/svg+xml" })), alt: item.name });
        }
        // SuperVidPlayer controls (drive/js/media-player.js); native media controls are never shown.
        case "video": case "audio": return mediaPlayer({ src: await source(), title: item.name, kind, signal, tracks: captionTracks(item, signal), onDownload: handlers.download && item.canDownload !== false ? () => handlers.download(item) : null });
        case "pdf": return el("iframe", { class: "drive-preview-frame", src: await source(), title: item.name });
        case "markdown": return el("div", { class: "drive-preview-doc" }, Formats.markdown(await text()));
        case "table": return Formats.table(Formats.parseDelimited(await text(), item.ext === "tsv" ? "\t" : null));
        case "text": case "code": return Formats.codeView(await text());
        case "font": {
            const { fontPreview } = await import("./font-preview.js");
            return fontPreview(item.publicUrl ? await (await fetchOk(item.publicUrl, { signal })).blob() : await readBlob(), item.name, signal);
        }
        case "html": {
            const { htmlPreview } = await import("./html-preview.js");
            const html = await text();
            const holder = el("div", { class: "drive-preview-html" });
            const sourceView = Formats.codeView(html);
            const isNote = /<meta name="generator" content="SupaNotes">/i.test(html.slice(0, 2048));
            const rendered = () => el("div", { class: "drive-preview-html-rendered" },
                el("p", { class: "mu-muted drive-preview-html-note", text: t("htmlPreviewIsolation") }), htmlPreview(html, item.name, isNote));
            const body = el("div", { class: "drive-preview-html-body" }, isNote ? rendered() : sourceView);
            holder.append(segmented(t("htmlView"), [{ value: "source", label: t("source") }, { value: "rendered", label: t("renderedSafe") }], isNote ? "rendered" : "source", value => body.replaceChildren(value === "source" ? sourceView : rendered())), body);
            return holder;
        }
        case "mwrite": return Formats.mwrite(JSON.parse(await text()), item.name);
        case "msheet": return Formats.msheet(JSON.parse(await text()), signal);
        case "mdesign": case "model": {
            const blob = item.publicUrl ? await (await fetchOk(item.publicUrl, { signal })).blob() : await readBlob();
            return designPreview(blob, kind, item.name, signal);
        }
        case "document": case "spreadsheet": case "presentation": {
            const blob = item.publicUrl ? await (await fetchOk(item.publicUrl, { signal })).blob() : await readBlob();
            const content = await Formats.office(blob, item.ext, { signal, createUrl });
            return kind === "spreadsheet" ? content : el("div", { class: "drive-preview-doc" }, content);
        }
        case "zip": {
            const blob = !item.publicUrl && needsBlob(item) ? await readBlob() : null;
            const read = async (start, end) => {
                signal.throwIfAborted();
                if (blob) return blob.slice(start, end).arrayBuffer();
                const response = await fetchOk(url, { signal, headers: { range: "bytes=" + start + "-" + (end - 1) } });
                if (response.status !== 206 && (start !== 0 || end !== item.size)) {
                    await response.body?.cancel();
                    throw new Error("range");
                }
                return response.arrayBuffer();
            };
            const list = await Formats.zipEntries(read, blob?.size ?? item.size, signal);
            return el("div", { class: "drive-preview-doc" }, await Formats.zipList(list));
        }
        default: return Formats.unsupported(item, handlers.download && item.canDownload !== false ? () => handlers.download(item) : null);
    }
}
// Caption files saved next to a video or audio file: "Meeting.webm" uses "Meeting.vtt", "Meeting.srt", or
// "Meeting.en.vtt" in the same folder (Munetios Meet saves recordings with captions this way).
const stem = name => String(name).replace(/\.[^./]+$/, "");
async function captionTracks(item, signal) {
    const Captions = window.SVPCaptions;
    if (!Captions || item.publicToken) return [];
    const base = stem(item.name).toLocaleLowerCase();
    const matches = entry => entry && entry.kind === "file" && entry.id !== item.id && !entry.trashed && /\.(vtt|srt)$/i.test(entry.name || "")
        && (entry.parentId ?? null) === (item.parentId ?? null)
        && (stem(entry.name).toLocaleLowerCase() === base || stem(entry.name).toLocaleLowerCase().startsWith(base + "."));
    const found = new Map();
    for (const entry of [...list, ...state.items]) if (matches(entry)) found.set(entry.id, entry);
    // Opened from Home, Recent, or search: look in the file's folder
    if (!found.size && item.parentId && navigator.onLine !== false) {
        try {
            let cursor = null, pages = 0;
            do {
                const page = await get(`/items/${item.parentId}/children?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { signal, retry: false });
                for (const entry of page.items || []) if (matches(entry)) found.set(entry.id, entry);
                cursor = page.cursor;
            } while (cursor && ++pages < 50 && !signal.aborted);
        } catch { /* captions are optional */ }
    }
    const languages = (() => { try { return new Intl.DisplayNames([document.documentElement.lang || "en-US"], { type: "language" }); } catch { return null; } })();
    const tracks = [];
    for (const entry of [...found.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        if (signal.aborted) break;
        try {
            const text = await (await fileBlob(entry, { signal })).text();
            const { cues } = Captions.parse(entry.name, text);
            const code = stem(entry.name).slice(base.length).replace(/^\./, "");
            let label = stem(entry.name);
            if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/i.test(code)) { try { label = languages?.of(code) || code; } catch { label = code; } }
            else if (!code) label = t("playerCaptionsDefaultTrack");
            tracks.push({ id: entry.id, label, language: code || "", cues, renderMode: "instant" });
        } catch { /* skip a caption file that can't be read */ }
    }
    return tracks;
}
async function fetchOk(url, init = {}) {
    const response = await fetch(url, { credentials: "same-origin", ...init });
    if (!response.ok) throw Object.assign(new Error("load"), { code: response.status === 404 ? "notFound" : "unavailable", status: response.status });
    return response;
}
export { fileBlob };
document.addEventListener("fullscreenchange", () => {
    const b = overlay?.querySelector('[data-preview="fullscreen"] .mu-icon');
    if (b) b.textContent = document.fullscreenElement ? "fullscreen_exit" : "fullscreen";
});
emit("previewReady");
