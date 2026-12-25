import { contentUrl } from "./api.js";
import { fileBlob } from "./preview.js";
import { extractFileText } from "./content-search.js";
import { parseDelimited } from "./formats.js";
import { designThumbnail } from "./design-preview.js";
import { state, on } from "./state.js";
import { el } from "./ui.js";

const Types = window.MunetiosDriveTypes;
const mediaKinds = new Set(["image", "svg", "video"]);
const designKinds = new Set(["mdesign", "model"]);
const paperKinds = new Set(["mwrite", "msheet", "html", "markdown", "text", "code", "table", "document", "spreadsheet", "presentation"]);
const pending = new Map();
const cache = new Map();
const queue = [];
let workers = 0, pruning = false;
const account = window.MunetiosAccount;
let identity = account?.state.account?.id;
account?.on(next => {
    if (identity !== next.account?.id || next.revocation || next.status === "locked") cache.clear();
    identity = next.account?.id;
});

function pump() {
    while (workers < 3 && queue.length) {
        const work = queue.shift();
        workers++;
        void work().finally(() => { workers--; pump(); });
    }
}

const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
        if (target.isConnected && !isIntersecting) continue;
        const load = pending.get(target);
        pending.delete(target);
        observer.unobserve(target);
        if (load && target.isConnected) queue.push(load);
    }
    pump();
});
on("routeChanged", () => {
    observer.disconnect();
    pending.clear();
    queue.length = 0;
});

function showImage(holder, source) {
    const fallback = holder.firstElementChild;
    const image = el("img", { src: source, alt: "", loading: "lazy", decoding: "async", draggable: "false" });
    image.addEventListener("load", () => fallback?.remove(), { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    holder.append(image);
}

export function mountThumbnail(holder, item, generate = true) {
    if (item.kind !== "file" || item.locked || document.body.classList.contains("no-thumbnails")) return;
    if (item.thumbnail) {
        showImage(holder, item.thumbnail);
        return;
    }
    if (!generate) return;
    const kind = Types.previewKind(item.name, item.mime);
    const streamedVideo = kind === "video" && !item.local && !item.encryption && navigator.onLine;
    if (!mediaKinds.has(kind) && !paperKinds.has(kind) && !designKinds.has(kind)) return;
    if (!streamedVideo && item.size > (paperKinds.has(kind) ? 8 : 32) * 1024 * 1024) return;

    const accountId = state.account?.id;
    const key = JSON.stringify([accountId, item.id, item.currentVersionId, item.modifiedAt]);
    const ready = cache.get(key);
    if (typeof ready === "string") { showImage(holder, ready); return; }
    if (ready === null) return;

    pending.set(holder, async () => {
        const active = () => holder.isConnected && state.account?.id === accountId && !account?.state.revocation && !document.body.classList.contains("no-thumbnails");
        if (!active()) return;
        let work = cache.get(key);
        if (!work) {
            work = (async () => {
                const version = navigator.onLine && !item.local ? item.currentVersionId : null;
                const source = streamedVideo ? contentUrl(item.id, { version }) : await fileBlob(item, { version });
                const canvas = mediaKinds.has(kind) ? await mediaThumbnail(source, kind) : designKinds.has(kind) ? await designThumbnail(source, kind, item.name) : await paperThumbnail(source, item, kind);
                return canvas?.toDataURL("image/webp", 0.78);
            })();
            cache.set(key, work);
            while (cache.size > 80) cache.delete(cache.keys().next().value);
        }
        try {
            const source = await work;
            if (cache.get(key) === work) cache.set(key, source || null);
            if (source && active()) showImage(holder, source);
        } catch {
            if (cache.get(key) === work) cache.delete(key);
        }
    });
    observer.observe(holder);
    if (!pruning) {
        pruning = true;
        queueMicrotask(() => {
            pruning = false;
            for (const node of pending.keys()) if (!node.isConnected) {
                observer.unobserve(node);
                pending.delete(node);
            }
        });
    }
}

function mediaEvent(node, event, start, timeout = 6000) {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            node.removeEventListener(event, success);
            node.removeEventListener("error", failure);
        };
        const success = () => { cleanup(); resolve(); };
        const failure = () => { cleanup(); reject(new Error("thumbnailMedia")); };
        const timer = setTimeout(failure, timeout);
        node.addEventListener(event, success);
        node.addEventListener("error", failure);
        start();
    });
}

export async function mediaThumbnail(source, kind) {
    const isBlob = source instanceof Blob;
    const url = isBlob ? URL.createObjectURL(kind === "svg" ? source.slice(0, source.size, "image/svg+xml") : source) : source;
    const video = kind === "video";
    const node = video ? el("video", { muted: true, playsinline: true, preload: "metadata" }) : el("img");
    try {
        await mediaEvent(node, video ? "loadedmetadata" : "load", () => { node.src = url; });
        if (video && Number.isFinite(node.duration) && node.duration > 0.1) {
            await mediaEvent(node, "seeked", () => { node.currentTime = Math.min(1, node.duration / 2); }, 2500).catch(() => {});
        }
        if (video && node.readyState < 2) await mediaEvent(node, "loadeddata", () => { node.preload = "auto"; });
        const width = video ? node.videoWidth : node.naturalWidth;
        const height = video ? node.videoHeight : node.naturalHeight;
        if (!width || !height) return null;
        const scale = Math.min(1, 480 / Math.max(width, height));
        const canvas = el("canvas", { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
        canvas.getContext("2d").drawImage(node, 0, 0, canvas.width, canvas.height);
        return canvas;
    } finally {
        node.removeAttribute("src");
        if (video) node.load();
        if (isBlob) URL.revokeObjectURL(url);
    }
}

async function paperThumbnail(blob, item, kind) {
    const canvas = el("canvas", { width: 400, height: 300 });
    const context = canvas.getContext("2d");
    context.fillStyle = "#f5f1fb";
    context.fillRect(0, 0, 400, 300);
    context.fillStyle = "#31244b";
    context.font = '21px "Munetios UI v4 Font", sans-serif';
    if (kind === "msheet" || kind === "table") {
        let valueAt;
        if (kind === "msheet") {
            const { data } = JSON.parse(await blob.text());
            const sheets = data?.sheets;
            const active = typeof data?.activeSheet === "number" ? sheets?.[data.activeSheet] : sheets?.find(sheet => sheet.id === data?.activeSheet);
            const cells = (active || sheets?.[0])?.cells || {};
            valueAt = (row, column) => cells[`${row}:${column}`]?.v;
        } else {
            const rows = parseDelimited((await blob.text()).slice(0, 8192), item.ext === "tsv" ? "\t" : null);
            valueAt = (row, column) => rows[row]?.[column];
        }
        context.strokeStyle = "#c6bbdc";
        context.font = '15px "Munetios UI v4 Font", sans-serif';
        for (let row = 0; row < 6; row++) for (let column = 0; column < 4; column++) {
            const x = 20 + column * 90, y = 34 + row * 39;
            context.strokeRect(x, y, 90, 39);
            const value = valueAt(row, column);
            if (value !== undefined && value !== "") context.fillText(String(value).slice(0, 14), x + 6, y + 25, 78);
        }
    } else {
        const text = (await extractFileText(blob, kind, item.ext)).trim();
        context.fillText(item.name.slice(0, 44), 28, 48, 344);
        context.font = '17px "Munetios UI v4 Font", sans-serif';
        const words = text.slice(0, 1400).split(/\s+/);
        let line = "", y = 86;
        for (const word of words) {
            const candidate = line ? line + " " + word : word;
            if (line && context.measureText(candidate).width > 344) {
                context.fillText(line, 28, y, 344);
                y += 24;
                if (y > 275) return canvas;
                line = word;
            } else line = candidate;
        }
        if (line) context.fillText(line, 28, y, 344);
    }
    return canvas;
}
