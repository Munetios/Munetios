// Locked files: end-to-end encryption in the browser.
// A random vault key is wrapped with a key derived from the person's vault passphrase (PBKDF2-SHA-256,
// 600,000 iterations). Each locked file has its own AES-256-GCM key, wrapped with the vault key. Chunks are
// encrypted before they leave the browser, so Munetios stores only ciphertext and can't read locked files.
// File names, sizes, and dates stay visible to the server so the files can be listed.
import { state, emit } from "./state.js";
import { get, put } from "./api.js";

export const ITERATIONS = 600_000;
export const OVERHEAD = 28; // 12-byte IV + 16-byte tag per chunk
const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = text => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), c => c.charCodeAt(0));
let lockTimer = null;

async function passphraseKey(passphrase, salt, iterations) {
    const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
}
async function unwrapVault(vault, passphrase, extractable = false) {
    const kek = await passphraseKey(passphrase, unb64(vault.salt), vault.iterations);
    const data = unb64(vault.wrappedKey);
    return crypto.subtle.unwrapKey("raw", data.slice(12), kek, { name: "AES-GCM", iv: data.slice(0, 12) }, { name: "AES-GCM", length: 256 }, extractable, ["wrapKey", "unwrapKey", "encrypt", "decrypt"]);
}
async function wrapVault(vaultKey, passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const kek = await passphraseKey(passphrase, salt, ITERATIONS);
    const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, kek, { name: "AES-GCM", iv });
    return { salt: b64(salt), iterations: ITERATIONS, wrappedKey: b64(new Uint8Array([...iv, ...new Uint8Array(wrapped)])) };
}

export async function hasVault() { return Boolean((await get("/vault")).vault); }
export const unlocked = () => Boolean(state.vaultKey);
function armTimer() {
    clearTimeout(lockTimer);
    const minutes = state.prefs?.privacy.lockTimeoutMinutes || 15;
    lockTimer = setTimeout(lock, minutes * 60_000);
}
export function lock() { state.vaultKey = null; clearTimeout(lockTimer); emit("vaultChanged", false); }
export function touch() { if (state.vaultKey) armTimer(); }

export async function create(passphrase) {
    const vaultKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["wrapKey", "unwrapKey", "encrypt", "decrypt"]);
    await put("/vault", { ...(await wrapVault(vaultKey, passphrase)), baseVersion: 0 });
    state.vaultKey = vaultKey;
    armTimer();
    emit("vaultChanged", true);
}
export async function unlock(passphrase) {
    const { vault } = await get("/vault");
    if (!vault) throw new Error("noVault");
    try { state.vaultKey = await unwrapVault(vault, passphrase); }
    catch { throw new Error("wrongPassphrase"); }
    armTimer();
    emit("vaultChanged", true);
}
export async function changePassphrase(current, next) {
    const { vault } = await get("/vault");
    let key;
    try { key = await unwrapVault(vault, current, true); } catch { throw new Error("wrongPassphrase"); }
    await put("/vault", { ...(await wrapVault(key, next)), baseVersion: vault.version });
}

// A new file key, wrapped with the vault key, plus the lock metadata stored with the file.
export async function newFileKey(plainSize, chunkPlain, mime) {
    const fileKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.wrapKey("raw", fileKey, state.vaultKey, { name: "AES-GCM", iv });
    touch();
    return { fileKey, meta: { v: 1, iv: b64(iv), wrappedKey: b64(wrapped), plainSize, chunkPlain, mime: mime || "application/octet-stream" } };
}
export async function fileKeyFrom(meta) {
    const parsed = typeof meta === "string" ? JSON.parse(meta) : meta;
    touch();
    return crypto.subtle.unwrapKey("raw", unb64(parsed.wrappedKey), state.vaultKey, { name: "AES-GCM", iv: unb64(parsed.iv) }, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function encryptChunk(fileKey, index, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("chunk:" + index) }, fileKey, plain);
    const out = new Uint8Array(12 + cipher.byteLength);
    out.set(iv); out.set(new Uint8Array(cipher), 12);
    return out;
}
// Downloads and decrypts a locked file (whole file) into a Blob of its original type.
export async function decryptFile(response, meta) {
    const parsed = typeof meta === "string" ? JSON.parse(meta) : meta;
    const key = await fileKeyFrom(parsed);
    const data = new Uint8Array(await response.arrayBuffer());
    const size = parsed.chunkPlain + OVERHEAD;
    const parts = [];
    for (let at = 0, index = 0; at < data.length; at += size, index++) {
        const chunk = data.subarray(at, Math.min(data.length, at + size));
        parts.push(await crypto.subtle.decrypt({ name: "AES-GCM", iv: chunk.subarray(0, 12), additionalData: enc.encode("chunk:" + index) }, key, chunk.subarray(12)));
    }
    return new Blob(parts, { type: parsed.mime || "application/octet-stream" });
}
