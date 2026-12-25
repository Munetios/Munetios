import { state, on } from "./state.js";
import { fileBlob } from "./preview.js";
import { officeText } from "./formats.js";
import * as Vault from "./vault.js";
import { designText } from "./design-preview.js";

const Types = window.MunetiosDriveTypes;
const plainKinds = new Set(["text", "code", "markdown", "table"]);
const officeKinds = new Set(["document", "spreadsheet", "presentation"]);
const cache = new Map();
const cacheBudget = 8 * 1024 * 1024;
let cachedSize = 0;

export const normalizeSearch = value => String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export const metadataText = item => normalizeSearch([item.name, item.description, ...(item.tags || [])].join(" "));

function clearCache() {
    cache.clear();
    cachedSize = 0;
}
on("vaultChanged", unlocked => { if (!unlocked) clearCache(); });
const account = window.MunetiosAccount;
let identity = account?.state.account?.id;
account?.on(next => {
    if (identity !== next.account?.id || next.revocation || next.status === "locked") clearCache();
    identity = next.account?.id;
});

function htmlText(html) {
    const template = document.createElement("template");
    template.innerHTML = html || "";
    template.content.querySelectorAll("script, style, template").forEach(node => node.remove());
    template.content.querySelectorAll("p, div, section, li, tr, td, th, br, h1, h2, h3, h4, h5, h6").forEach(node => node.after(" "));
    return template.content.textContent;
}

export async function extractFileText(blob, kind, ext) {
    if (plainKinds.has(kind)) return blob.text();
    if (officeKinds.has(kind)) return officeText(blob, ext);
    if (kind === "html") return htmlText(await blob.text());
    if (kind === "mdesign") return designText(JSON.parse(await blob.text()));
    const { data } = JSON.parse(await blob.text());
    if (kind === "mwrite") return [data?.title, ...["content", "headerHtml", "footerHtml"].map(key => htmlText(data?.[key]))].join(" ");
    const parts = [data?.title];
    for (const sheet of data?.sheets || []) {
        parts.push(sheet.name);
        for (const cell of Object.values(sheet.cells || {})) parts.push(cell?.v);
    }
    return parts.join(" ");
}

async function contentText(item, signal) {
    if (item.kind !== "file" || (item.locked && !Vault.unlocked())) return "";
    const kind = Types.previewKind(item.name, item.mime);
    if (!(plainKinds.has(kind) || officeKinds.has(kind) || ["html", "mwrite", "msheet", "mdesign"].includes(kind))) return "";
    const accountId = state.account?.id;
    const key = `${accountId}:${item.id}:${item.currentVersionId}`;
    if (cache.has(key)) {
        const value = cache.get(key);
        cache.delete(key);
        cache.set(key, value);
        return value;
    }
    const value = normalizeSearch(await extractFileText(await fileBlob(item, { signal }), kind, item.ext));
    signal?.throwIfAborted();
    if (accountId !== state.account?.id || (item.locked && !Vault.unlocked())) return "";
    if (!item.locked && !item.encryption && value.length <= cacheBudget) {
        while (cachedSize + value.length > cacheBudget) {
            const [oldKey, oldValue] = cache.entries().next().value;
            cachedSize -= oldValue.length;
            cache.delete(oldKey);
        }
        cache.set(key, value);
        cachedSize += value.length;
    }
    return value;
}

export async function matchingItems(items, words, signal) {
    if (!words) return items;
    const normalized = normalizeSearch(words);
    const found = new Array(items.length);
    let next = 0;
    async function match() {
        while (next < items.length) {
            signal?.throwIfAborted();
            const index = next++;
            const item = items[index];
            if (metadataText(item).includes(normalized)) {
                found[index] = item;
                continue;
            }
            try { if ((await contentText(item, signal)).includes(normalized)) found[index] = item; }
            catch { signal?.throwIfAborted(); }
        }
    }
    await Promise.all([match(), match(), match()]);
    return found.filter(Boolean);
}
