import { t } from "./i18n.js";
import { state } from "./state.js";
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
    const sync = accountId && account.state.syncEnabled && !account.state.offline && account.state.status !== "locked" && account.settings.get("syncDocuments");
    const [local, remote] = await Promise.allSettled([
        localItems(source, accountId, signal),
        sync ? account.omniwrite.readLibrary(source.kind, { signal }) : null,
    ]);
    signal.throwIfAborted();
    if (remote.value && remote.value.accountId !== accountId) throw new Error("accountChanged");
    if (!local.value?.length && !remote.value?.items.length && (local.status === "rejected" || remote.status === "rejected")) throw new Error("unavailable");
    const records = new Map();
    for (const { data } of remote.value?.items || []) if (data?.id) records.set(data.id, data);
    for (const item of local.value || []) {
        const synced = records.get(item.id);
        if (!synced || modifiedAt(item) >= modifiedAt(synced)) records.set(item.id, item);
    }
    return [...records.values()].filter(item => item?.id && (item.workspaceId || personal) === workspace &&
        !item.trashed && !item.trashedAt && item.collab?.savedToDocuments !== false && !item.collab?.inaccessible);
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
    return pickSourceFiles({
        title: t("importFromOmniWrite"), iconName: "docs", label: t("importFromOmniWrite"),
        emptyTitle: t("omniWriteEmpty"), emptyDetail: t("omniWriteEmptyDetail"), note: t("omniWriteImportNote"),
        url: enabled.includes(documents) ? "/omniwrite/" : "/omniwrite/#/sheets", openLabel: t("openOmniWrite"),
        async load(signal) {
            const results = await Promise.allSettled(enabled.map(source => sourceItems(source, accountId, signal)));
            checkAccount(signal);
            const entries = results.flatMap(({ value }, index) => (value || []).map(item => {
                const sheet = enabled[index] === spreadsheets;
                return { item, sheet, icon: sheet ? "table_chart" : "edit_document", date: modifiedAt(item) || null,
                    name: item.title || t(sheet ? "untitledSpreadsheet" : "untitledDocument") };
            }));
            if (!entries.length && results.some(result => result.status === "rejected")) throw new Error("unavailable");
            return entries.sort((a, b) => b.date - a.date || a.name.localeCompare(b.name));
        },
        async toFile(record, signal) {
            checkAccount(signal);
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
