"use strict";

const { accountMeta } = require("./encryption");
const ID = /^[A-Za-z0-9_-]{22}$/;
const maxBytes = 128 * 1024;

function canRead(item) {
    return item && item.space === "drive" && !item.trashedAt && !item.locked && item.kind !== "shortcut";
}

function describe(item) {
    return { id: item.id, name: item.name, kind: item.kind, mime: item.mime, size: item.size,
        description: item.description, modifiedAt: item.modifiedAt };
}

async function findDriveItems(store, accountId, query, limit) {
    if (typeof query !== "string" || !query.trim()) return [];
    const { items } = await store.search(accountId, { q: query.trim().slice(0, 200), connector: true }, {
        sort: "modified", dir: "desc", foldersFirst: false, limit,
    });
    return items.map(describe);
}

async function readDriveItem(store, accountId, id) {
    if (typeof id !== "string" || !ID.test(id)) return null;
    const item = await store.getItem(id, accountId);
    if (!canRead(item) || !await store.roleFor(item, accountId)) return null;
    const data = describe(item);
    if (item.kind !== "file") return data;
    const version = await store.getVersion(item.currentVersionId);
    if (!version || version.itemId !== item.id) return data;
    if (accountMeta(item) || accountMeta(version)) return { ...data, textState: "encrypted" };
    const textual = /^(?:text\/|application\/(?:json|xml|javascript|vnd\.munetios\.(?:mwrite|msheet)\+json)$)/i.test(version.mime || item.mime)
        || ["text", "code"].includes(item.category);
    if (!textual) return { ...data, textState: "unsupported" };
    const blob = await store.getBlob(version.blobId);
    if (!blob || blob.status !== "ready") return data;
    if (!blob.size) return { ...data, text: "", truncated: false };
    const decoder = new TextDecoder();
    const parts = [];
    for await (const bytes of store.readBlob(blob, 0, Math.min(blob.size, maxBytes) - 1)) {
        parts.push(decoder.decode(bytes, { stream: true }));
    }
    parts.push(decoder.decode());
    return { ...data, text: parts.join(""), truncated: blob.size > maxBytes };
}

module.exports = { findDriveItems, readDriveItem };
