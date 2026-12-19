import { t } from "./i18n.js";
import { pickSourceFiles } from "./source-picker.js";
import { openSourceDatabase, readSourceRecord, readSourceRecords } from "./source-storage.js";

const libraryName = window.MunetiosWorkspaceScope?.local("munetios_photos") || "munetios_photos";
const account = window.MunetiosAccount;
const dateOf = record => new Date(record.takenAt || record.date || 0).getTime() || 0;
const allowed = record => record && !record.trashed && !record.locked && !record.archived &&
    /^(image|video)\//.test(record.type || "");

async function localPhotos(accountId) {
    const owner = account?.cloudOwner("munetios-photos");
    if (owner && String(owner) !== String(accountId)) return [];
    const db = await openSourceDatabase(libraryName);
    try {
        return await readSourceRecords(db, "photos", record => {
            const { id, cloudId, name, type, isVideo, thumb, size, cloud, updatedAt, encryption } = record;
            return cloudId || allowed(record) ? {
                id, cloudId, name, type, isVideo, thumb, size: size || encryption?.originalSize || record.data?.byteLength,
                cloud, updatedAt, date: dateOf(record), hidden: !allowed(record),
            } : null;
        });
    } finally {
        db?.close();
    }
}

async function localBlob(id) {
    const db = await openSourceDatabase(libraryName);
    try {
        const record = await readSourceRecord(db, "photos", id);
        if (!allowed(record)) throw Object.assign(new Error("unavailable"), { hidden: true });
        if (!record.data) return null;
        const bytes = Array.isArray(record.data) ? new Uint8Array(record.data) : record.data;
        if (!record.encryption?.enabled) return new Blob([bytes], { type: record.type });
        const stored = await readSourceRecord(db, "photo_keys", record.encryption.keyId);
        if (!stored?.keyData) return null;
        const key = await crypto.subtle.importKey("raw", stored.keyData, "AES-GCM", false, ["decrypt"]);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.encryption.iv) }, key, bytes);
        return new Blob([plain], { type: record.type });
    } finally {
        db?.close();
    }
}

export function pickPhotos() {
    const accountId = account?.state.account?.id;
    const checkAccount = signal => {
        signal.throwIfAborted();
        if (account?.state.account?.id !== accountId || account?.state.revocation) throw new Error("unavailable");
    };
    return pickSourceFiles({
        title: t("importFromPhotos"), iconName: "photo_library", label: t("photos"),
        emptyTitle: t("photosEmpty"), emptyDetail: t("photosEmptyDetail"), note: t("photosImportNote"),
        openLabel: t("openPhotos"), url: "/photos/", photos: true,
        async load(signal) {
            const sync = accountId && account.state.syncEnabled && !account.state.offline && account.state.status !== "locked";
            const [local, remote] = await Promise.allSettled([
                localPhotos(accountId), sync ? account.photos.readLibrary({ signal }) : null,
            ]);
            checkAccount(signal);
            const records = local.value || [];
            const library = remote.value;
            if (library && library.accountId !== accountId) throw new Error("accountChanged");
            if (!records.some(record => !record.hidden) && !library?.photos.length &&
                (local.status === "rejected" || remote.status === "rejected")) throw new Error("unavailable");

            const byCloudId = new Map(records.filter(record => record.cloudId).map(record => [record.cloudId, record]));
            for (const photo of library?.photos || []) {
                const existing = byCloudId.get(photo.cloudId);
                if (!existing || Number(photo.updatedAt || 0) > Number(existing.updatedAt || 0)) {
                    if (existing) Object.assign(existing, photo, { date: dateOf(photo), hidden: !allowed(photo), preferCloud: true });
                    else records.push({ ...photo, date: dateOf(photo), hidden: !allowed(photo) });
                }
            }
            return records.filter(record => !record.hidden)
                .sort((a, b) => b.date - a.date)
                .map(record => ({
                    ...record,
                    icon: record.isVideo ? "movie" : "image",
                    name: record.name || t("photo"),
                    thumb: /^data:image\/(?:webp|jpeg|png|gif);base64,/i.test(record.thumb || "") ? record.thumb : undefined,
                    size: Number(record.size || record.cloud?.plainSize) || 0,
                }));
        },
        async toFile(record, signal) {
            checkAccount(signal);
            let blob;
            if (record.id != null && !record.preferCloud) {
                try { blob = await localBlob(record.id); }
                catch (error) { if (error.hidden || !record.cloud) throw error; }
            }
            if (!blob && record.cloud) {
                checkAccount(signal);
                blob = await window.MunetiosCloud.downloadBlob(record.cloud, record.type, { signal });
            }
            checkAccount(signal);
            if (!blob) throw new Error("unavailable");
            return new File([blob], record.name, { type: blob.type || record.type, lastModified: record.date || Date.now() });
        },
        readError: record => t("photoUnavailable", { name: record.name }),
    });
}
