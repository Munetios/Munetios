import { t } from "./i18n.js";
import { state } from "./state.js";
import { get, request, query } from "./api.js";
import { pickSourceFiles } from "./source-picker.js";
import { openSourceDatabase, readSourceRecord, readSourceRecords } from "./source-storage.js";

const account = window.MunetiosAccount;
const personal = "workspace-personal";
const workspace = window.MunetiosWorkspaceScope?.id || personal;
const mediaStores = { image: "images", audio: "audios", video: "videos" };
const documents = { db: "omniwrite-db", store: "documents", keys: "cryptoKey", provider: "omniwrite", kind: "documents" };
const spreadsheets = { db: "omniwrite-sheets", store: "books", keys: "keys", provider: "omniwrite-sheets", kind: "spreadsheets" };
const modifiedAt = item => Number(item.updatedAt || item.timestamp || item.created) || 0;
const sourceFor = new WeakMap();

export async function linkImportedFile(item, file, accountId) {
    const source = file && sourceFor.get(file);
    if (!source || !accountId || item.locked) return;
    const links = window.MunetiosDriveEditorLinks;
    const fingerprint = await links.fingerprint(file);
    if (account.state.account?.id !== accountId || account.state.revocation) return;
    links.set(accountId, source.editorId, { driveId: item.id, sheet: source.sheet, version: item.currentVersionId, fingerprint });
}

async function localItems(source, accountId, signal) {
    const owner = account.cloudOwner(source.provider);
    if (owner && String(owner) !== String(accountId)) return [];
    const db = await openSourceDatabase(source.db);
    try {
        const stored = await readSourceRecord(db, source.keys, "main");
        if (!stored?.key) return [];
        const key = await crypto.subtle.importKey("raw", stored.key, "AES-GCM", false, ["decrypt"]);
        const records = await readSourceRecords(db, source.store, record => record.id?.startsWith?.("__omni_recovery__:") ? null : record);
        const items = [];
        for (const record of records) {
            signal.throwIfAborted();
            try {
                const enc = record.enc || record;
                const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(enc.iv) }, key, new Uint8Array(enc.data));
                const item = JSON.parse(new TextDecoder().decode(plain));
                if (!item.localSyncOwner || String(item.localSyncOwner) === String(accountId)) items.push(item);
            } catch {
                // An unreadable record should not prevent other files from appearing.
            }
        }
        return items;
    } finally {
        db?.close();
    }
}

async function sourceItems(source, accountId, signal) {
    const sync = accountId && account.state.syncEnabled && !account.state.offline && account.settings.get("syncDocuments");
    const [local, remote] = await Promise.allSettled([
        localItems(source, accountId, signal),
        sync ? account.omniwrite?.readLibrary(source.kind, { signal }) : null,
    ]);
    signal.throwIfAborted();
    if (remote.value && remote.value.accountId !== accountId) throw new Error("accountChanged");
    const records = new Map();
    for (const { data } of remote.value?.items || []) if (data?.id) records.set(data.id, data);
    for (const item of local.value || []) {
        const synced = records.get(item.id);
        if (!synced || modifiedAt(item) >= modifiedAt(synced)) records.set(item.id, item);
    }
    const items = [...records.values()].filter(item => item?.id && (item.workspaceId || personal) === workspace &&
        !item.trashed && !item.trashedAt && !item.locked && item.collab?.savedToDocuments !== false && !item.collab?.inaccessible &&
        (item.collab?.viewerAccountId === undefined || String(item.collab.viewerAccountId) === String(accountId)));
    const issue = remote.status === "rejected" ? remote.reason : local.status === "rejected" ? local.reason : null;
    return { items, issue };
}

async function driveItems(sheet, accountId, signal) {
    const ext = sheet ? "msheet" : "mwrite";
    const headers = { "x-munetios-drive-account": accountId };
    const items = [];
    let cursor;
    do {
        const page = await get("/search" + query({ ext, kind: "file", owner: "me", cursor, limit: 100 }), { signal, headers });
        for (const item of page.items) {
            if (item.locked || item.encryption) continue;
            items.push({
                driveItem: item, sheet, icon: sheet ? "table_chart" : "edit_document",
                date: item.modifiedAt, name: item.name,
            });
        }
        cursor = page.cursor;
    } while (cursor);
    return items;
}

async function documentMedia(db, kind, id, syncId, accountId, signal) {
    if (id !== null) {
        const record = await readSourceRecord(db, mediaStores[kind], Number(id));
        if (record?.file instanceof Blob && (!record.syncOwner || String(record.syncOwner) === String(accountId))) return record.file;
    }
    if (syncId) {
        const stored = await readSourceRecords(db, mediaStores[kind], record => record.syncId === syncId && String(record.syncOwner) === String(accountId) ? record.file : null);
        if (stored[0] instanceof Blob) return stored[0];
        const library = await account.omniwrite.readMedia(kind, syncId, { signal });
        if (library.accountId !== accountId) throw new Error("accountChanged");
        const parts = library.items.map(item => item.data).sort((a, b) => a.index - b.index);
        const first = parts[0];
        if (first && parts.length === first.total && parts.every((part, index) => part.index === index &&
            part.kind === kind && part.syncId === syncId && part.size === first.size && part.type === first.type)) {
            const blob = new Blob(parts.map(part => Uint8Array.from(atob(part.bytes), char => char.charCodeAt(0))), { type: first.type });
            if (blob.size === first.size) return blob;
        }
    }
    throw new Error("unavailable");
}

export function pickOmniWrite() {
    const accountId = account.state.account?.id;
    const checkAccount = signal => {
        signal.throwIfAborted();
        if (account.state.account?.id !== accountId || account.state.revocation) throw new Error("accountChanged");
    };
    const enabled = [state.prefs?.apps.omniwrite !== false ? documents : null, state.prefs?.apps.sheets !== false ? spreadsheets : null].filter(Boolean);
    let libraryLocked = false;
    return pickSourceFiles({
        title: t("importFromOmniWrite"), iconName: "docs", label: t("importFromOmniWrite"),
        emptyTitle: t("omniWriteEmpty"), emptyDetail: t("omniWriteEmptyDetail"), note: t("omniWriteImportNote"),
        url: enabled.includes(documents) ? "/omniwrite/" : "/omniwrite/#/sheets", openLabel: t("openOmniWrite"),
        emptyAction: () => libraryLocked && window.MunetiosAccountMenu?.openUnlock ? {
            title: account.t("syncLocked"), detail: account.t("unlockBody"), label: account.t("unlockSync"),
            run: () => window.MunetiosAccountMenu.openUnlock(),
        } : null,
        async load(signal) {
            libraryLocked = false;
            const results = await Promise.allSettled(enabled.map(async source => {
                const sheet = source === spreadsheets;
                const { items, issue } = await sourceItems(source, accountId, signal);
                if (issue?.message === "libraryLocked") libraryLocked = true;
                const entries = items.map(item => ({
                    item, sheet, icon: sheet ? "table_chart" : "edit_document", date: modifiedAt(item) || null,
                    name: item.title || t(sheet ? "untitledSpreadsheet" : "untitledDocument"),
                }));
                if (!entries.length && accountId && !account.state.offline) {
                    const saved = await driveItems(sheet, accountId, signal);
                    if (saved.length) return saved;
                }
                if (!entries.length && issue && issue.message !== "libraryLocked") throw issue;
                return entries;
            }));
            checkAccount(signal);
            const entries = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
            if (!entries.length && !libraryLocked && results.some(result => result.status === "rejected")) throw new Error("unavailable");
            return entries.sort((a, b) => b.date - a.date || a.name.localeCompare(b.name));
        },
        async toFile(record, signal) {
            checkAccount(signal);
            if (record.driveItem) {
                const { id, currentVersionId, mime } = record.driveItem;
                const response = await request("GET", `/items/${id}/content` + query({ version: currentVersionId }), {
                    raw: true, signal, headers: { "x-munetios-drive-account": accountId },
                });
                const blob = await response.blob();
                checkAccount(signal);
                return new File([blob], record.name, { type: mime, lastModified: record.date || Date.now() });
            }
            const native = window.OmniNativeFiles;
            const format = record.sheet ? "msheet" : "mwrite";
            const { item } = record;
            let data;
            if (record.sheet) {
                data = { title: record.name, activeSheet: item.activeSheet, sheets: item.sheets };
            } else {
                const db = await openSourceDatabase(documents.db);
                try {
                    data = await native.portableDocument({ ...item, title: record.name, content: item.content || "" },
                        (kind, id, syncId) => documentMedia(db, kind, id, syncId, accountId, signal));
                } finally {
                    db?.close();
                }
            }
            checkAccount(signal);
            const blob = native.encode(format, data);
            const title = window.MunetiosDriveTypes.cleanName(record.name) || t(record.sheet ? "untitledSpreadsheet" : "untitledDocument");
            const file = new File([blob], `${Array.from(title).slice(0, 235).join("")}.${format}`, { type: blob.type, lastModified: record.date || Date.now() });
            sourceFor.set(file, { editorId: item.id, sheet: record.sheet });
            return file;
        },
        readError: record => t("omniWriteUnavailable", { name: record.name }),
    });
}
