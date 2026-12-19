import { get, put, query, ApiError } from "./api.js";

const account = window.MunetiosAccount;
const enc = new TextEncoder();
const rsa = { name: "RSA-OAEP", hash: "SHA-256" };
const aes = { name: "AES-GCM", length: 256 };
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
const label = keyId => enc.encode("munetios-drive:file:" + keyId);
const aad = (keyId, index) => enc.encode(`munetios-drive:file:${keyId}:${index}`);
let identityPromise = null;
let identityAccount, identityGeneration = 0;

account?.on(state => {
    if (identityAccount !== state.account?.id || state.revocation || state.status === "locked") {
        identityPromise = null;
        identityGeneration++;
    }
    identityAccount = state.account?.id;
});

export function prepareIdentity() {
    const id = account?.state.account?.id;
    if (!id || account.state.revocation) return Promise.reject(new ApiError("accountLocked", 401));
    if (identityPromise && identityAccount === id) return identityPromise;
    identityAccount = id;
    const generation = identityGeneration;
    const verify = () => {
        if (identityGeneration !== generation || account.state.account?.id !== id || account.state.revocation) throw new ApiError("accountLocked", 401);
    };
    const work = (async () => {
        await account.driveEncryption.requirePasswordKey();
        verify();
        const storageKey = `munetios-drive-encryption:${id}`;
        let identity;
        if (navigator.onLine) ({ identity } = await get("/encryption/identity"));
        else try { identity = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch { /* private browser storage */ }
        verify();
        if (!identity) {
            if (!navigator.onLine) throw new ApiError("offline", 0);
            const pair = await crypto.subtle.generateKey({ ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
            const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
            const privateBox = await account.driveEncryption.sealIdentity(await crypto.subtle.exportKey("jwk", pair.privateKey));
            verify();
            ({ identity } = await put("/encryption/identity", { publicKey, privateBox }));
        }
        const privateJwk = await account.driveEncryption.openIdentity(identity.privateBox);
        if (privateJwk.n !== identity.publicKey.n || privateJwk.e !== identity.publicKey.e) throw new ApiError("encryptionKeyMissing", 422);
        const privateKey = await crypto.subtle.importKey("jwk", privateJwk, rsa, false, ["decrypt"]);
        verify();
        try { localStorage.setItem(storageKey, JSON.stringify(identity)); } catch { /* private browser storage */ }
        return { privateKey, publicKey: identity.publicKey };
    })();
    identityPromise = work;
    work.catch(() => { if (identityPromise === work) identityPromise = null; });
    return work;
}

export async function keyInfo(itemId, { version, signal } = {}) {
    return get(`/items/${itemId}/encryption` + query({ version }), { signal });
}

async function openKey(keyId, envelope) {
    if (!envelope) throw new ApiError("encryptionKeyMissing", 403);
    const { privateKey } = await prepareIdentity();
    return crypto.subtle.decrypt({ name: "RSA-OAEP", label: label(keyId) }, privateKey, unb64(envelope));
}

export async function decryptFile(blob, metadata, envelope, mime, signal) {
    signal?.throwIfAborted();
    const generation = identityGeneration;
    const raw = await openKey(metadata.keyId, envelope);
    const key = await crypto.subtle.importKey("raw", raw, aes, false, ["decrypt"]);
    const parts = [];
    const bufferSize = metadata.chunkPlain + 28;
    const expected = metadata.plainSize + 28 * Math.ceil(metadata.plainSize / metadata.chunkPlain);
    if (blob.size !== expected) throw new ApiError("errLoad", 422);
    for (let offset = 0, index = 0; offset < blob.size; offset += bufferSize, index++) {
        signal?.throwIfAborted();
        if (identityGeneration !== generation) throw new ApiError("accountLocked", 401);
        const bytes = new Uint8Array(await blob.slice(offset, offset + bufferSize).arrayBuffer());
        parts.push(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: aad(metadata.keyId, index) }, key, bytes.subarray(12)));
    }
    signal?.throwIfAborted();
    if (identityGeneration !== generation) throw new ApiError("accountLocked", 401);
    return new Blob(parts, { type: mime });
}

export async function audience(id, signal) {
    return get(`/encryption/audience/${id}`, { signal });
}

async function sealGrants(keyId, raw, recipients, publicAccess) {
    const boxes = Object.fromEntries(await Promise.all(recipients.map(async ({ accountId, publicKey }) => {
        if (!publicKey) throw new ApiError("recipientEncryptionUnavailable", 409);
        const me = account.state.account?.id;
        if (!me || account.state.revocation) throw new ApiError("accountLocked", 401);
        let observed;
        if (String(me) === String(accountId)) {
            observed = (await prepareIdentity()).publicKey.n;
        } else {
            const pin = `munetios-drive-recipient:${me}:${accountId}`;
            try {
                observed = localStorage.getItem(pin);
                if (!observed) localStorage.setItem(pin, publicKey.n);
            } catch { /* private browser storage */ }
        }
        if (observed && observed !== publicKey.n) throw new ApiError("encryptionAccessChanged", 409);
        const key = await crypto.subtle.importKey("jwk", publicKey, rsa, false, ["encrypt"]);
        const wrapped = await crypto.subtle.encrypt({ name: "RSA-OAEP", label: label(keyId) }, key, raw);
        return [accountId, b64(wrapped)];
    })));
    return { boxes, ...(publicAccess ? { publicKey: b64(raw) } : {}) };
}

export async function scopeGrants(ids, recipients, publicAccess = false) {
    const grants = {};
    for (const id of ids) {
        const { items } = await get(`/items/${id}/encryption-scope` + query({ history: recipients.length > 0 }));
        for (const item of items) {
            if (grants[item.keyId]) continue;
            const info = await keyInfo(item.id, { version: item.versionId });
            if (info.encryption?.keyId !== item.keyId) throw new ApiError("encryptionAccessChanged", 409);
            const raw = await openKey(item.keyId, info.envelope);
            grants[item.keyId] = await sealGrants(item.keyId, raw, recipients, publicAccess && item.current !== false);
        }
    }
    return grants;
}

export async function destinationGrants(ids, parentId) {
    const { recipients, hasLinks } = await audience(parentId);
    return scopeGrants(ids, recipients, hasLinks);
}

export async function restoralGrants(id, versionId) {
    const { hasLinks } = await audience(id);
    if (!hasLinks) return undefined;
    const info = await keyInfo(id, { version: versionId });
    if (!info.encryption) return undefined;
    return sealGrants(info.encryption.keyId, await openKey(info.encryption.keyId, info.envelope), [], true);
}
