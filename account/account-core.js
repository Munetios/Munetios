/*!
 * Munetios account core: sessions, end-to-end encryption, and sync.
 *
 * Encryption model
 *  - The password never leaves the browser. Two keys are derived from it with
 *    PBKDF2-SHA-256: a login secret (sent instead of the password) and a key
 *    that wraps a random AES-GCM data key. The server stores only the wrapped key.
 *  - Every synced item is encrypted with the data key (AES-GCM, random IV, and
 *    the account id + item key as associated data) before upload.
 *  - The unwrapped data key is kept on this device as a non-extractable CryptoKey.
 *
 * Sync model
 *  - Providers describe local data as items ({ key, data, updatedAt }).
 *  - Each item has a server version. Pulls use a cursor per provider; pushes
 *    send the version they are based on, and the server rejects stale writes.
 *  - On a conflict the newer change wins (by updatedAt).
 *  - If this device's data belonged to a different account, that account's
 *    data replaces it instead of being merged.
 * Requires account-i18n.js.
 */
(() => {
  "use strict";
  const API = "/api/auth";
  const S = window.MunetiosAccountStrings;
  const config = Object.assign({ autoSync: true }, window.MunetiosAccountConfig || {});
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const ITERATIONS = 310000;
  const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
  const unhex = value => new Uint8Array(value.match(/../g).map(b => parseInt(b, 16)));
  const b64 = buffer => { const bytes = new Uint8Array(buffer); let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } },
    remove(key) { try { localStorage.removeItem(key); } catch {} },
    json(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
  };

  /* ---------------------------------------------------------- strings */
  let localeSource = () => store.get("munetiosLanguage") || navigator.language;
  const locale = () => S.resolveLocale(localeSource());
  function t(key, vars) {
    let text = (S.catalog[locale()] || S.catalog.en)[key] ?? S.catalog.en[key] ?? key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (vars[name] ?? m));
    return text;
  }
  // Times use standard AM / PM.
  const meridiem = text => text;
  const formatDate = value => { try { return new Intl.DateTimeFormat(locale(), accountDateOptions(false)).format(new Date(value)); } catch { return String(value); } };
  const formatTime = value => { try { return meridiem(new Intl.DateTimeFormat(locale(), accountDateOptions(true)).format(new Date(value))); } catch { return String(value); } };

  const accountSettingDefinitions = [
    ['dateStyle', 'account', 'medium', ['short', 'medium', 'long']],
    ['hourCycle', 'account', 'auto', ['auto', 'h12', 'h23']],
    ['timeZone', 'account', 'auto', 'timeZones'],
    ['maskEmail', 'account', false],
    ['showPictures', 'account', true],
    ['syncHistory', 'sync', true],
    ['syncAppearance', 'sync', true],
    ['syncSearchSettings', 'sync', true],
    ['syncShortcuts', 'sync', true],
    ['syncWorkspaces', 'sync', true],
    ['syncDocuments', 'sync', true],
    ['syncInterval', 'sync', '30000', ['30000', '60000', '300000', '900000']],
    ['syncOnReconnect', 'sync', true],
    ['syncInBackground', 'sync', false],
    ['syncOnDataSaver', 'sync', false],
    ['exportFormatting', 'data', 'pretty', ['pretty', 'compact']],
    ['exportHistory', 'data', true],
    ['exportAppearance', 'data', true],
    ['exportShortcuts', 'data', true],
    ['exportEmail', 'data', true]
  ];
  const settingsKey = () => state.account ? `munetios-account-settings:${state.account.id}` : null;
  function getAccountSetting(name) {
    const definition = accountSettingDefinitions.find(item => item[0] === name);
    if (!definition) return undefined;
    const value = store.json(settingsKey(), {})[name];
    if (typeof definition[2] === 'boolean') return typeof value === 'boolean' ? value : definition[2];
    if (definition[3] === 'timeZones') {
      try { if (value === 'auto') return value; if (typeof value === 'string') { new Intl.DateTimeFormat('en', { timeZone: value }); return value; } } catch {}
      return definition[2];
    }
    return definition[3].includes(value) ? value : definition[2];
  }
  function setAccountSetting(name, value) {
    const definition = accountSettingDefinitions.find(item => item[0] === name);
    const key = settingsKey();
    if (!key || !definition) throw new Error('invalidSetting');
    if (typeof definition[2] === 'boolean') { if (typeof value !== 'boolean') throw new Error('invalidSetting'); }
    else if (definition[3] === 'timeZones') {
      if (typeof value !== 'string') throw new Error('invalidSetting');
      if (value !== 'auto') new Intl.DateTimeFormat('en', { timeZone: value });
    }
    else if (!definition[3].includes(value)) throw new Error('invalidSetting');
    const values = store.json(key, {}); values[name] = value;
    localStorage.setItem(key, JSON.stringify(values));
    document.dispatchEvent(new CustomEvent('munetios-account-settings-changed', { detail: { name } }));
    emit();
  }
  function accountDateOptions(withTime) {
    const timeZone = getAccountSetting('timeZone');
    const hourCycle = getAccountSetting('hourCycle');
    return { dateStyle: getAccountSetting('dateStyle'), ...(timeZone !== 'auto' ? { timeZone } : {}), ...(withTime ? { timeStyle: 'short', ...(hourCycle !== 'auto' ? { hourCycle } : {}) } : {}) };
  }
  const displayEmail = account => getAccountSetting('maskEmail') ? `•••@${String(account?.email || '').split('@').pop()}` : account?.email || '';
  const providerSetting = { 'ls:search-history': 'syncHistory', 'ls:appearance': 'syncAppearance', 'ls:settings': 'syncSearchSettings', 'ls:shortcuts': 'syncShortcuts', 'ls:workspaces': 'syncWorkspaces', 'omniwrite': 'syncDocuments', 'omniwrite-media': 'syncDocuments', 'omniwrite-sheets': 'syncDocuments', 'omniwrite-designs': 'syncDocuments' };
  const providerEnabled = provider => (!providerSetting[provider.id] || getAccountSetting(providerSetting[provider.id])) && (provider.enabled?.() ?? true);
  function checkProvider(provider) {
    if (!providerEnabled(provider)) throw Object.assign(new Error('syncCategoryDisabled'), { code: 'syncCategoryDisabled' });
  }
  let automaticSyncDeferredUntil = 0;
  function automaticSyncAllowed() {
    return Boolean(Date.now() >= automaticSyncDeferredUntil && navigator.onLine !== false && state.account && (document.visibilityState === 'visible' || getAccountSetting('syncInBackground')) && (!navigator.connection?.saveData || getAccountSetting('syncOnDataSaver')));
  }
  window.addEventListener('storage', event => {
    if (event.key === settingsKey() || event.key === null) { document.dispatchEvent(new CustomEvent('munetios-account-settings-changed')); emit(); }
  });

  /* ---------------------------------------------------------- api */
  // While the session is invalid the account still shows as signed in, but account and sync
  // requests fail. Only the requests that check the session or sign in/out again are sent.
  const SIGNED_OUT_ALLOWED = new Set(["/session", "/signin", "/signup", "/signup/challenge", "/signup/challenge/google", "/signout", "/email-code", "/password-reset/request", "/password-reset/complete", "/forgot-email"]);
  const signedOutError = () => Object.assign(new Error("signedOut"), { status: 401, code: "signedOut", data: { error: "signedOut" } });
  async function api(path, body, { signal } = {}) {
    if (state.revocation && !SIGNED_OUT_ALLOWED.has(path.split("?")[0])) throw signedOutError();
    const timeout = AbortSignal.timeout(45000);
    const response = await fetch(API + path, {
      method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    let data = null;
    try { data = await response.json(); } catch {}
    if (response.status === 401 && data?.error === "signedOut" && path !== "/session" && state.account && !state.revocation) void refresh({ scheduleSync: false });
    if (!response.ok) throw Object.assign(new Error(data?.error || "unavailable"), { status: response.status, code: data?.error || "unavailable", data });
    return data;
  }

  /* ---------------------------------------------------------- crypto */
  const passwordKey = (password, usage) => crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [usage]);
  async function authSecret(password, email) {
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(`munetios-auth-v1:${email.trim().toLowerCase()}`), iterations: ITERATIONS }, await passwordKey(password, "deriveBits"), 256);
    return hex(bits);
  }
  async function wrappingKey(password, saltHex) {
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: ITERATIONS }, await passwordKey(password, "deriveKey"), { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  }
  async function wrap(password, dataKey) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.wrapKey("raw", dataKey, await wrappingKey(password, hex(salt)), { name: "AES-GCM", iv });
    return { salt: hex(salt), iv: hex(iv), wrapped: b64(wrapped) };
  }
  async function createKeys(password) {
    const exportable = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const material = await wrap(password, exportable);
    const dataKey = await crypto.subtle.importKey("raw", await crypto.subtle.exportKey("raw", exportable), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    return { material, dataKey };
  }
  async function unwrapKeys(password, material, extractable = false) {
    return crypto.subtle.unwrapKey("raw", unb64(material.wrapped), await wrappingKey(password, material.salt), { name: "AES-GCM", iv: unhex(material.iv) }, { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
  }
  async function encryptItem(dataKey, accountId, key, payload) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`${accountId}|${key}`) }, dataKey, enc.encode(JSON.stringify(payload)));
    return { iv: hex(iv), ciphertext: b64(ciphertext) };
  }
  const omniFileKey = /^(?:omniwrite:doc:([A-Za-z0-9:._-]{1,170})|omniwrite-sheets:book:([A-Za-z0-9._-]{1,150}))$/;
  function omniAtRest(key, data) {
    const match = omniFileKey.exec(key);
    return Boolean(match && data && data.id === (match[1] || match[2]) &&
      !data.locked && !data.lock && !data.lockPassphraseHash && !data.lockPreventViewing);
  }
  async function decryptItem(dataKey, accountId, item) {
    if (item.atRest === true) {
      if (!omniAtRest(item.key, item.data)) throw new Error("invalidSyncItem");
      return { d: item.data, u: item.updatedAt };
    }
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unhex(item.iv), additionalData: enc.encode(`${accountId}|${item.key}`) }, dataKey, unb64(item.ciphertext));
    return JSON.parse(dec.decode(plain));
  }
  const digest = async data => hex(await crypto.subtle.digest("SHA-256", enc.encode(JSON.stringify(data))));
  // Three-way merge for key/value groups (settings, appearance…). base = the last synced copy.
  // A key changed only on this device keeps the local value; otherwise the synced value wins.
  // On a device's first sync (no base) the synced value wins for every key it has.
  function mergeGroups(local = {}, remote = {}, base) {
    const merged = {};
    for (const key of new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base || {})])) {
      const localChanged = base ? local[key] !== base[key] : !(key in remote);
      const value = localChanged ? local[key] : remote[key];
      if (value !== undefined) merged[key] = value;
    }
    return merged;
  }

  /* ---------------------------------------------------------- key store (this device) */
  function openKeyStore() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("munetios-account", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("keys", { keyPath: "accountId" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function keyStore(mode, action) {
    const db = await openKeyStore();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("keys", mode);
        const request = action(tx.objectStore("keys"));
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  /* ---------------------------------------------------------- device data guard */
  // Sync state (what was synced, per item) lives in localStorage, but most app data lives in IndexedDB.
  // If IndexedDB is cleared while localStorage survives, every remembered item looks deleted on this
  // device, and sync would delete it from Munetios Cloud too. A random device marker kept in both places
  // tells the two cases apart: when IndexedDB lost its marker, synced data is downloaded again instead.
  function openGuard() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("munetios-sync-guard", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("devices", { keyPath: "accountId" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("blocked"));
    });
  }
  async function guardStore(mode, action) {
    const db = await openGuard();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("devices", mode);
        const request = action(tx.objectStore("devices"));
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  const guardRead = async accountId => (await guardStore("readonly", s => s.get(String(accountId))))?.device || null;
  const guardWrite = (accountId, device) => guardStore("readwrite", s => s.put({ accountId: String(accountId), device }));
  // Forgets what was synced for matching keys, so the next pull downloads those items again
  // and nothing missing on this device is mistaken for a deletion.
  function forgetSynced(syncState, match) {
    for (const key of Object.keys(syncState.items || {})) if (match(key)) delete syncState.items[key];
    for (const key of Object.keys(syncState.cursor || {})) if (match(key)) delete syncState.cursor[key];
    for (const key of Object.keys(syncState.pulled || {})) if (match(key)) delete syncState.pulled[key];
  }
  // Returns true when this device's IndexedDB data was cleared since the last sync.
  async function checkDeviceData(accountId, syncState) {
    let marker;
    try { marker = await guardRead(accountId); }
    catch { return null; } // Without a readable marker, do not infer deletions.
    if (!syncState.device) {
      // Older sync state cannot prove that its IndexedDB data still exists.
      forgetSynced(syncState, key => !key.startsWith("ls:"));
      syncState.device = hex(crypto.getRandomValues(new Uint8Array(16)));
      try { await guardWrite(accountId, syncState.device); } catch {}
      return false;
    }
    if (marker === syncState.device) return false;
    // IndexedDB was cleared: forget everything that apps keep there ("ls:" groups live in localStorage)
    // and pull it from Munetios Cloud again. Media that isn't on this device downloads when it's opened.
    forgetSynced(syncState, key => !key.startsWith("ls:"));
    try { await guardWrite(accountId, syncState.device); } catch {}
    return true;
  }
  // Sync key hub (account/key-hub.html on accounts.munetios.com): Munetios hosts share one copy of the data key,
  // so unlocking sync on one subdomain unlocks it on the others. Keys travel as non-extractable CryptoKeys.
  const HUB_ORIGIN = "https://accounts.munetios.com";
  const usesHub = (() => {
    const host = window.location?.hostname || "";
    return window.location?.protocol === "https:" && (host === "munetios.com" || host.endsWith(".munetios.com")) && window.location.origin !== HUB_ORIGIN;
  })();
  let hubFrame = null;
  let hubSeq = 0;
  function hubWindow() {
    if (!hubFrame) hubFrame = new Promise(resolve => {
      const frame = document.createElement("iframe");
      frame.src = HUB_ORIGIN + "/account/key-hub.html";
      frame.title = "";
      frame.hidden = true;
      frame.tabIndex = -1;
      frame.setAttribute("aria-hidden", "true");
      const timeout = setTimeout(() => resolve(null), 8000);
      frame.addEventListener("load", () => { clearTimeout(timeout); resolve(frame.contentWindow); }, { once: true });
      (document.body || document.documentElement).append(frame);
    });
    return hubFrame;
  }
  async function hubCall(message) {
    if (!usesHub) return null;
    const target = await hubWindow();
    if (!target) return null;
    const id = ++hubSeq;
    return new Promise(resolve => {
      const done = value => { clearTimeout(timer); window.removeEventListener("message", onMessage); resolve(value); };
      const onMessage = event => { if (event.origin === HUB_ORIGIN && event.source === target && event.data?.id === id) done(event.data); };
      const timer = setTimeout(() => done(null), 8000);
      window.addEventListener("message", onMessage);
      target.postMessage({ ...message, id }, HUB_ORIGIN);
    });
  }
  const keys = {
    async get(accountId) {
      let key = null;
      try { key = (await keyStore("readonly", s => s.get(String(accountId))))?.key || null; } catch {}
      if (key || !usesHub) return key;
      const shared = await hubCall({ type: "munetios-key-get", accountId: String(accountId) });
      if (shared?.ok && shared.key instanceof CryptoKey) {
        try { await keyStore("readwrite", s => s.put({ accountId: String(accountId), key: shared.key })); } catch {}
        return shared.key;
      }
      return null;
    },
    async put(accountId, key) {
      await keyStore("readwrite", s => s.put({ accountId: String(accountId), key }));
      void hubCall({ type: "munetios-key-put", accountId: String(accountId), key });
    },
    async remove(accountId) {
      try { await keyStore("readwrite", s => s.delete(String(accountId))); } catch {}
      void hubCall({ type: "munetios-key-remove", accountId: String(accountId) });
    }
  };

  /* ---------------------------------------------------------- state */
  const revokedKey = "munetios-revoked-session";
  const accountCacheKey = "munetios-account-cache";
  const state = { ready: false, account: null, accounts: [], status: "signed-out", lastSynced: null, offline: false, syncEnabled: true, storage: null, revocation: store.json(revokedKey, null) };
  const listeners = new Set();
  let sessionRequest = 0;
  function cacheAccount(account) {
    const { id, email, displayName, birthday, picture, showProfilePictureToEveryone } = account;
    store.set(accountCacheKey, JSON.stringify({ id, email, displayName, birthday, picture, showProfilePictureToEveryone }));
  }
  function emit() {
    for (const listener of listeners) { try { listener(state); } catch {} }
    document.dispatchEvent(new CustomEvent("munetios-account", { detail: state }));
  }
  function setStatus(status) { if (state.status !== status) { state.status = status; emit(); } }
  async function updateLock() {
    if (!state.account) { state.status = "signed-out"; return; }
    state.syncEnabled = store.get(`munetios-sync-disabled:${state.account.id}`) !== "true";
    if (!state.syncEnabled) { state.status = "paused"; return; }
    const key = await keys.get(state.account.id);
    if (!key) state.status = "locked";
    else if (state.status === "signed-out" || state.status === "locked" || state.status === "paused") state.status = "idle";
    state.lastSynced = Number(store.get(`munetios-last-synced:${state.account.id}`)) || null;
  }
  // Google-only accounts have no password, so their data key is protected by a server-derived secret.
  // This runs whenever such an account has no key on this device, so sync is on right after Google sign-in.
  const notGoogleOnly = new Set();
  async function provisionGoogleKey() {
    const account = state.account;
    if (!account || notGoogleOnly.has(account.id)) return false;
    try {
      const { secret } = await api("/google/sync-secret");
      const { keys: material } = await api("/keys");
      if (state.account?.id !== account.id) return false;
      if (!material) await storeNewKeys(account.id, secret);
      else await keys.put(account.id, await unwrapKeys(secret, material));
      return true;
    } catch (error) {
      if (error.status === 404 || error.status === 401) notGoogleOnly.add(account.id);
      return false;
    }
  }
  async function refresh({ deliberate = false, enableSyncFor = null, scheduleSync = true } = {}) {
    const request = ++sessionRequest;
    const wasRevoked = Boolean(state.revocation);
    try {
      if (navigator.onLine === false) throw new Error("offline");
      const data = await api("/session");
      if (request !== sessionRequest) return state;
      const previous = state.account || store.json(accountCacheKey, null);
      // Every https *.munetios.com host shares the session (auth/public-hosts.js).
      const host = window.location?.hostname || '';
      const sharedHost = window.location?.protocol === 'https:' && (host === 'munetios.com' || host.endsWith('.munetios.com'));
      const googleCookie = sharedHost ? 'munetios-shared-google-sync' : 'munetios-google-sync';
      const googleSync = String(document.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith(googleCookie + '='))?.slice(googleCookie.length + 1);
      const googleSignIn = Boolean(data.account && String(data.account.id) === googleSync);
      // A Sign out that didn't finish keeps the session invalid here until the server confirms it.
      const pendingSignOut = Boolean(!deliberate && !googleSignIn && state.revocation?.pendingSignOut && data.account && String(data.account.id) === String(state.revocation.accountId));
      if (pendingSignOut) void finishPendingSignOut();
      else if (!deliberate && !googleSignIn && (data.sessionRevoked || (!data.account && previous))) {
        if (!state.revocation) {
          state.revocation = { accountId: previous?.id || null, id: Date.now() };
          store.set(revokedKey, JSON.stringify(state.revocation));
        }
      } else if (deliberate || googleSignIn || (data.account && state.revocation?.accountId === data.account.id)) {
        state.revocation = null;
        store.remove(revokedKey);
      }
      // The session is invalid: keep showing the account as signed in (account and sync requests fail).
      const keepAccount = Boolean(state.revocation && previous && String(previous.id) === String(state.revocation.accountId));
      const nextAccount = keepAccount ? previous : data.account;
      if (state.account?.id !== nextAccount?.id) state.storage = null;
      state.account = nextAccount; state.offline = false;
      if (!keepAccount) state.accounts = data.accounts || [];
      if (state.account && (state.account.id === enableSyncFor || googleSignIn)) {
        store.remove(`munetios-sync-disabled:${state.account.id}`);
      }
      if (googleSync) document.cookie = `${googleCookie}=; Max-Age=0; Path=/; SameSite=Lax${sharedHost ? '; Domain=munetios.com; Secure' : ''}`;
      if (state.account && !keepAccount) cacheAccount(state.account);
      else if (!state.account) store.remove(accountCacheKey);
    } catch {
      if (request !== sessionRequest) return state;
      // Offline or server unavailable: keep showing the last known account; sync reports the failure.
      state.offline = true;
      if (!state.account) state.account = store.json(accountCacheKey, null);
    }
    state.ready = true;
    await updateLock();
    // Signed in again: the failure came from the invalid session, so it no longer applies.
    if (wasRevoked && !state.revocation && state.status === "error") state.status = "idle";
    if (state.status === "locked" && !state.offline && !state.revocation && await provisionGoogleKey()) await updateLock();
    if ((state.revocation || state.offline) && state.account && state.syncEnabled && state.status !== "locked") state.status = "error";
    emit();
    if (scheduleSync && config.autoSync && state.account && !state.offline) schedule(300);
    return state;
  }
  // Marks this device's session as invalid while still showing the account as signed in.
  // pendingSignOut: a Sign out that failed or took too long; it's finished once the server answers.
  function invalidateSession({ pendingSignOut = false } = {}) {
    if (!state.account) return;
    state.revocation = { accountId: state.account.id, id: Date.now(), ...(pendingSignOut ? { pendingSignOut: true } : {}) };
    store.set(revokedKey, JSON.stringify(state.revocation));
    clearTimeout(timer); rerun = false;
    if (state.syncEnabled && state.status !== "locked") state.status = "error";
    emit();
  }
  let finishingSignOut = null;
  function finishPendingSignOut() {
    if (finishingSignOut) return finishingSignOut;
    const revocation = state.revocation;
    const accountId = revocation?.accountId;
    finishingSignOut = (async () => {
      try {
        await api("/signout", {}, { signal: AbortSignal.timeout(15000) });
        if (accountId != null) await keys.remove(accountId);
        await refresh({ deliberate: true });
      } catch (error) {
        if (error?.code === "signOutUnavailable" && state.revocation === revocation) await refresh({ deliberate: true });
      }
      finally { finishingSignOut = null; }
    })();
    return finishingSignOut;
  }

  /* ---------------------------------------------------------- account actions */
  async function storeNewKeys(accountId, password) {
    const { material, dataKey } = await createKeys(password);
    await api("/keys", { keys: material });
    await keys.put(accountId, dataKey);
  }
  // Before another account becomes active on this device, upload the current account's changes.
  async function syncBeforeAdding(add) {
    if (add && state.account && state.status !== "locked") { try { await sync(); } catch {} }
  }
  async function signIn({ email, password, code, add = false }) {
    await syncBeforeAdding(add);
    const secret = await authSecret(password, email);
    let result;
    try {
      result = await api("/signin", { email, password: secret, code, add });
    } catch (error) {
      // Accounts created before end-to-end encryption upgrade once with the original password.
      if (!error.data?.upgradeAvailable) throw error;
      result = await api("/signin", { email, password, upgrade: secret, code, add });
    }
    if (result.keys) {
      let key;
      try { key = await unwrapKeys(password, result.keys); }
      catch (error) {
        // A password reset changes sign-in credentials without replacing encrypted data keys.
        if (error.name !== "OperationError") throw error;
      }
      if (key) await keys.put(result.account.id, key);
    }
    else await storeNewKeys(result.account.id, password);
    await refresh({ deliberate: true, enableSyncFor: result.account.id });
    return result.account;
  }
  async function signUp({ email, password, emailCode, add = false, displayName = "", birthday = null, signupProfile, signupProof = {} }) {
    await syncBeforeAdding(add);
    const secret = await authSecret(password, email);
    const { material, dataKey } = await createKeys(password);
    const { signupToken, signupWork, captchaAnswer, companyWebsite } = signupProof;
    const result = await api("/signup", { email, password: secret, keys: material, emailCode, add, displayName, birthday: birthday || undefined, signupProfile, signupToken, signupWork, captchaAnswer, companyWebsite });
    await keys.put(result.account.id, dataKey);
    await refresh({ deliberate: true, enableSyncFor: result.account.id });
    return result.account;
  }
  // Turns sync on for a device that is signed in but has no data key yet.
  async function unlock(password) {
    const account = state.account;
    if (!account) throw Object.assign(new Error("signedOut"), { code: "signedOut" });
    const { keys: material } = await api("/keys");
    if (!material) { await storeNewKeys(account.id, password); }
    else {
      let key;
      try { key = await unwrapKeys(password, material); } catch { throw Object.assign(new Error("invalidCredentials"), { code: "invalidCredentials" }); }
      await keys.put(account.id, key);
    }
    await updateLock(); emit(); schedule(100);
  }
  async function changePassword(current, next) {
    const account = state.account;
    const { keys: material } = await api("/keys");
    let newMaterial;
    if (material) {
      let dataKey;
      try { dataKey = await unwrapKeys(current, material, true); } catch { throw Object.assign(new Error("invalidCredentials"), { code: "invalidCredentials" }); }
      newMaterial = await wrap(next, dataKey);
    } else {
      const created = await createKeys(next);
      newMaterial = created.material;
      await keys.put(account.id, created.dataKey);
    }
    await api("/password", { currentPassword: await authSecret(current, account.email), newPassword: await authSecret(next, account.email), keys: newMaterial });
  }
  async function deleteAccount(password, confirmation) {
    const account = state.account;
    await api("/delete", { password: await authSecret(password, account.email), confirmation });
    await keys.remove(account.id);
    store.remove(`munetios-sync:${account.id}`); store.remove(`munetios-last-synced:${account.id}`);
    await refresh({ deliberate: true });
  }
  // Pass { birthday } to set it ("YYYY-MM-DD") or clear it (null); leaving it out keeps the saved birthday.
  async function updateProfile(displayName, extra = {}) {
    const result = await api("/profile", { displayName, ...("birthday" in extra ? { birthday: extra.birthday || null } : {}) });
    state.account = result.account;
    cacheAccount(state.account);
    emit();
    return result.account;
  }
  async function updateProfilePicture(picture) {
    const result = await api('/profile-picture', { picture });
    state.account = result.account;
    cacheAccount(state.account);
    emit();
    return result.account;
  }
  async function updateProfilePicturePrivacy(showProfilePictureToEveryone) {
    const accountId = state.account?.id;
    const result = await api('/profile-picture/privacy', { showProfilePictureToEveryone });
    if (result.showProfilePictureToEveryone !== showProfilePictureToEveryone) throw new Error('invalidResponse');
    if (accountId && state.account?.id === accountId) {
      state.account = { ...state.account, showProfilePictureToEveryone };
      cacheAccount(state.account);
      emit();
    }
  }
  // If the server doesn't confirm in time (or fails), the session is marked invalid on this device:
  // the account still shows as signed in, nothing syncs, and the sign-out finishes once the server answers.
  async function signOut({ timeout = 12000 } = {}) {
    const account = state.account;
    // Upload the latest changes first; data on this device stays either way.
    if (!state.revocation) { try { await Promise.race([sync(), new Promise(resolve => setTimeout(resolve, 8000))]); } catch {} }
    try { await api("/signout", {}, { signal: AbortSignal.timeout(timeout) }); }
    catch (error) {
      if (error?.code === "signOutUnavailable") throw error;
      invalidateSession({ pendingSignOut: true });
      throw Object.assign(error, { code: "signOutPending" });
    }
    if (account) await keys.remove(account.id);
    store.remove(accountCacheKey);
    await refresh({ deliberate: true });
    // The server signed out but the session couldn't be checked: don't keep showing this account.
    if (state.offline && state.account?.id === account?.id) { state.account = null; state.accounts = []; await updateLock(); emit(); }
  }
  async function switchAccount(accountId) {
    if (state.account && !state.revocation && state.syncEnabled && state.status !== "locked") {
      const ok = await sync();
      if (!ok) throw Object.assign(new Error("switchBlocked"), { code: "switchBlocked" });
    }
    await api("/switch", { accountId });
    await refresh({ deliberate: true });
    await sync();
  }

  /* ---------------------------------------------------------- workspaces (shared with OmniWrite) */
  const WORKSPACES_KEY = "omniwrite-workspaces";
  const ACTIVE_WORKSPACE_KEY = "omniwrite-active-workspace";
  const PERSONAL = "workspace-personal";
  const workspaces = {
    PERSONAL,
    list() {
      const list = store.json(WORKSPACES_KEY, []);
      const valid = Array.isArray(list) ? list.filter(ws => ws && ws.id && typeof ws.name === "string") : [];
      if (!valid.some(ws => ws.id === PERSONAL)) valid.unshift({ id: PERSONAL, name: "Personal", createdAt: Date.now(), updatedAt: Date.now(), locked: false });
      return valid;
    },
    label: ws => (ws.id === PERSONAL ? t("personal") : ws.name),
    active() { const id = store.get(ACTIVE_WORKSPACE_KEY); return workspaces.list().some(ws => ws.id === id) ? id : PERSONAL; },
    setActive(id) { if (!store.set(ACTIVE_WORKSPACE_KEY, id)) throw new Error("storage"); },
    save(list) { if (!store.set(WORKSPACES_KEY, JSON.stringify(list))) throw new Error("storage"); document.dispatchEvent(new CustomEvent("munetios-workspaces-changed")); schedule(400); },
    create(name) {
      const clean = String(name || "").trim().replace(/\s+/g, " ");
      if (!clean) throw Object.assign(new Error("wsNameRequired"), { code: "wsNameRequired" });
      const list = workspaces.list();
      const ws = { id: `workspace-${crypto.randomUUID()}`, name: clean, createdAt: Date.now(), updatedAt: Date.now() };
      list.push(ws); workspaces.save(list);
      return ws;
    },
    rename(id, name) {
      const clean = String(name || "").trim().replace(/\s+/g, " ");
      if (!clean) throw Object.assign(new Error("wsNameRequired"), { code: "wsNameRequired" });
      const list = workspaces.list();
      const ws = list.find(item => item.id === id);
      if (!ws) throw Object.assign(new Error("missing"), { code: "wsRenameFailed" });
      ws.name = clean; ws.updatedAt = Date.now(); workspaces.save(list);
    },
    remove(id, documentCount) {
      if (id === PERSONAL) throw Object.assign(new Error("personal"), { code: "wsDeletePersonal" });
      if (documentCount > 0) throw Object.assign(new Error("hasDocs"), { code: "wsDeleteHasDocs" });
      workspaces.save(workspaces.list().filter(ws => ws.id !== id));
      if (workspaces.active() === id || store.get(ACTIVE_WORKSPACE_KEY) === id) store.set(ACTIVE_WORKSPACE_KEY, PERSONAL);
    },
    // Document counts per workspace as last seen by OmniWrite on this device.
    localCounts: () => store.json("munetios-workspace-doc-counts", {})
  };

  /* ---------------------------------------------------------- sync engine */
  const providers = new Map();
  // localStorage groups shared by Ganetios, OmniWrite, and Account settings (same origin).
  function localGroup(id, list, prefixes = []) {
    return {
      id: `ls:${id}`, prefix: `ls:${id}`, mergeable: true,
      keysNow() {
        const found = new Set(list.filter(key => store.get(key) !== null));
        if (prefixes.length) { try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (prefixes.some(p => key.startsWith(p))) found.add(key); } } catch {} }
        return [...found].sort();
      },
      async snapshot() {
        const data = {};
        for (const key of this.keysNow()) data[key] = store.get(key);
        return Object.keys(data).length ? [{ key: this.prefix, data, updatedAt: Date.now() }] : [];
      },
      async apply(items, { replace = false } = {}) {
        let changed = false;
        // Replacing another account's data: if this account has nothing for the group, clear it.
        if (replace && !items.some(item => !item.deleted && item.data)) {
          for (const key of this.keysNow()) { store.remove(key); changed = true; }
          return changed;
        }
        for (const item of items) {
          if (item.deleted || !item.data) continue;
          for (const key of this.keysNow()) if (!(key in item.data)) { store.remove(key); changed = true; }
          for (const [key, value] of Object.entries(item.data)) if (store.get(key) !== value) { store.set(key, value); changed = true; }
        }
        return changed;
      }
    };
  }
  const LOCAL_GROUPS = [
    localGroup("search-history", ["munetiosSearchHistory", "munetiosSearchPersonalizationProfile", "munetiosSearchHistoryPersonalization"]),
    localGroup("appearance", ["munetiosTheme", "munetiosThemeUserOverride", "munetiosBgColor", "munetiosTextColor", "munetiosBgImage", "munetiosFontFamily", "munetiosFontUserOverride", "munetiosReduceTransparency", "munetiosToastColor", "munetiosToastPosition"], ["munetiosFont_"]),
    localGroup("settings", ["munetiosLanguage", "safeSearchLevel", "munetiosDefaultSearchMode", "munetiosCountry", "munetiosTTS", "munetiosVoiceSpeed", "munetiosVoiceName", "munetiosVoiceMusic", "munetiosMusicUrl", "schoolMode"]),
    localGroup("shortcuts", ["shortcuts", "munetiosBookmarks"]),
    localGroup("workspaces", [WORKSPACES_KEY])
  ];
  LOCAL_GROUPS.forEach(group => providers.set(group.id, group));

  let running = null, rerun = false, timer = null;
  const SYNC_BATCH_BYTES = 4 * 1024 * 1024;
  // After the server says "rateLimited", no sync runs until its Retry-After time has passed.
  let rateLimitedUntil = 0;
  function schedule(delay = 1500) { if (!config.autoSync || !state.syncEnabled) return; clearTimeout(timer); timer = setTimeout(() => { if (automaticSyncAllowed()) sync().catch(() => {}); }, Math.max(delay, rateLimitedUntil - Date.now())); }
  // Apps whose data belongs to one workspace. Outside Personal, their sync keys live under
  // "ws.<workspace id>." so each workspace has its own encrypted copy; Personal keeps its keys as they were.
  const WORKSPACE_SCOPED = new Set(["munetios-calendar", "munetios-photos", "munetios-tasks", "munetios-tasks-extras", "munetios-supanotes", "munetios-supanotes-extras", "munetios-maps", "munetios-meals", "munetios-meals-prefs"]);
  function workspaceScoped(provider) {
    const scope = window.MunetiosWorkspaceScope;
    const id = scope ? scope.id : workspaces.active();
    if (id === PERSONAL || !WORKSPACE_SCOPED.has(provider.id)) return provider;
    const ns = `ws.${id}.`;
    const add = key => ns + key;
    const strip = key => (key.startsWith(ns) ? key.slice(ns.length) : key);
    const wrapped = {};
    for (const [name, value] of Object.entries(provider)) wrapped[name] = typeof value === "function" ? value.bind(provider) : value;
    return Object.assign(wrapped, {
      prefix: ns + provider.prefix,
      workspace: id,
      snapshot: async () => (await provider.snapshot()).map(item => ({ ...item, key: add(item.key) })),
      apply: (list, options) => provider.apply(list.map(item => ({ ...item, key: strip(item.key) })), options),
      retainMissingItem: provider.retainMissingItem ? key => provider.retainMissingItem(strip(key)) : undefined,
      onDeleted: provider.onDeleted ? (key, accountId) => provider.onDeleted(strip(key), accountId) : undefined,
      onSynced: provider.onSynced ? (key, accountId, data) => provider.onSynced(strip(key), accountId, data) : undefined,
    });
  }
  function register(provider) { providers.set(provider.id, workspaceScoped(provider)); schedule(400); }
  const syncStateKey = id => `munetios-sync:${id}`;
  async function syncProvider(provider, account, dataKey, syncState, owners, applied, { unchanged = false, recovered = new Set(), deviceVerified = true } = {}) {
    checkProvider(provider);
    if (state.revocation) throw signedOutError();
    if (!state.syncEnabled) throw Object.assign(new Error("syncDisabled"), { code: "syncDisabled" });
    const hashData = data => provider.hash ? provider.hash(data) : digest(data);
    const replace = !provider.preserveLocal && Boolean(owners[provider.id]) && owners[provider.id] !== account.id;
    const omni = provider.id === "omniwrite" || provider.id === "omniwrite-sheets";
    syncState.omniScanned = syncState.omniScanned || {};
    const scanEncryption = omni && !syncState.omniScanned[provider.prefix];
    const getItems = cursor => api(`/sync/items?prefix=${encodeURIComponent(provider.prefix)}&since=${cursor}${provider.paginated ? "&paged=1" : ""}${omni ? "&format=omni-v1" : ""}`);
    let since = replace || scanEncryption ? "0" : (syncState.cursor[provider.prefix] || "0");
    // Nothing changed on the server since the last sync: skip the pull and only push local changes.
    syncState.pulled = syncState.pulled || {};
    const skipPull = unchanged && !replace && !scanEncryption && syncState.pulled[provider.prefix] === true;
    let remote = skipPull ? { seq: syncState.seq || "0", items: [] } : await getItems(since);
    if (!skipPull && BigInt(remote.seq) < BigInt(syncState.seq || "0")) {
      // The account's synced data was deleted: upload everything again.
      syncState.items = {}; syncState.cursor = {}; syncState.seq = "0"; syncState.pulled = {};
      if (since !== "0") { since = "0"; remote = await getItems("0"); }
    }
    // Fetch every page before applying changes or uploading local documents.
    if (remote.hasMore) {
      const complete = [...remote.items];
      while (remote.hasMore) {
        checkProvider(provider);
        if (!remote.items.length) throw new Error("invalidSyncPage");
        const nextCursor = String(remote.items.at(-1).version);
        if (!/^\d{1,19}$/.test(nextCursor) || BigInt(nextCursor) <= BigInt(since)) throw new Error("invalidSyncPage");
        since = nextCursor;
        remote = await getItems(since);
        if (!Array.isArray(remote.items)) throw new Error("invalidSyncPage");
        complete.push(...remote.items);
      }
      remote = { ...remote, items: complete };
    }
    const atRestSupported = omni && remote.omniAtRest === true;
    if (state.revocation) throw signedOutError();
    if (!state.syncEnabled) throw Object.assign(new Error("syncDisabled"), { code: "syncDisabled" });
    const decoded = [];
    let cursor = BigInt(syncState.cursor[provider.prefix] || "0");
    for (const item of remote.items) {
      if (BigInt(item.version) > cursor) cursor = BigInt(item.version);
      if (item.deleted) { decoded.push({ key: item.key, version: item.version, deleted: true }); continue; }
      const payload = await decryptItem(dataKey, account.id, item);
      decoded.push({ key: item.key, version: item.version, data: payload.d, updatedAt: payload.u || 0,
        ...(omni && omniFileKey.test(item.key) ? { atRest: item.atRest === true } : {}) });
    }
    checkProvider(provider);
    const localNow = new Map((await provider.snapshot()).map(item => [item.key, item]));
    if (replace && !provider.mergeable) {
      // Documents must never be lost: if the previous account still has unsynced changes here,
      // keep this device's copy until that account syncs again.
      const previousState = store.json(syncStateKey(owners[provider.id]), { items: {} });
      for (const item of localNow.values()) {
        if (item.deleted) continue;
        if (previousState.items[item.key]?.h === await hashData(item.data)) continue;
        if (!provider.keepLocalChange?.(item)) return { conflicts: 0, blocked: true };
      }
    }
    // Sync state per item: version, content hash, and (for mergeable groups) the synced copy as the merge base.
    const remember = (item, data) => ({ v: item.version, ...(item.atRest === undefined ? {} : { atRest: item.atRest }),
      ...(provider.mergeable && data ? { d: data } : {}) });
    checkProvider(provider);
    if (replace) {
      if (await provider.apply(decoded.filter(item => !item.deleted), { replace: true })) applied.add(provider.id);
      syncState.items = Object.fromEntries(Object.entries(syncState.items).filter(([key]) => !key.startsWith(provider.prefix)));
      for (const item of decoded) syncState.items[item.key] = { ...remember(item, item.deleted ? null : item.data), h: item.deleted ? null : await hashData(item.data) };
    } else {
      const toApply = [];
      for (const item of decoded) {
        const previous = syncState.items[item.key];
        if (previous && previous.v === item.version) {
          if (item.atRest !== undefined) previous.atRest = item.atRest;
          continue; // already have this version
        }
        const local = localNow.get(item.key);
        if (provider.mergeable && !item.deleted) {
          // Key/value groups merge instead of one side replacing the other; a changed result is pushed below.
          const merged = mergeGroups(local?.data, item.data, previous?.d);
          toApply.push({ key: item.key, version: item.version, data: merged });
          syncState.items[item.key] = { ...remember(item, item.data), h: await hashData(item.data) };
          continue;
        }
        const localHash = local ? await hashData(local.data) : null;
        if (local?.deleted) {
          syncState.items[item.key] = { v: item.version, h: item.deleted ? null : await hashData(item.data) };
          continue;
        }
        const localChanged = previous ? localHash !== previous.h : Boolean(local);
        const remoteWins = (!local && provider.recoverMissing) || !localChanged || (!item.deleted && (item.updatedAt || 0) >= (local?.updatedAt || 0));
        if (remoteWins) {
          toApply.push(item);
          syncState.items[item.key] = { v: item.version, h: item.deleted ? null : await hashData(item.data) };
        } else {
          syncState.items[item.key] = { ...remember(item), h: "conflict" }; // keep the newer local change and push it
        }
      }
      checkProvider(provider);
      if (toApply.length && await provider.apply(toApply, { replace: false })) applied.add(provider.id);
    }
    if (cursor > 0n) syncState.cursor[provider.prefix] = cursor.toString();
    if (BigInt(remote.seq) > BigInt(syncState.seq || "0")) syncState.seq = remote.seq;
    if (!skipPull && !remote.hasMore) syncState.pulled[provider.prefix] = true;

    const pushes = [];
    let deferred = false;
    const present = new Set();
    for (const item of await provider.snapshot()) {
      present.add(item.key);
      const previous = syncState.items[item.key];
      if (item.deleted) {
        if (previous?.h === null) await provider.onDeleted?.(item.key, account.id);
        else pushes.push({ key: item.key, baseVersion: previous?.v || "0", deleted: true, hash: null });
        continue;
      }
      const hash = await hashData(item.data);
      if (provider.canPush && !provider.canPush(item.data, syncState.items)) { deferred = true; continue; }
      const atRest = atRestSupported && omniAtRest(item.key, item.data);
      const migrate = atRest && previous?.atRest === false;
      if (previous?.h === hash && !migrate) await provider.onSynced?.(item.key, account.id, item.data);
      else pushes.push({ key: item.key, baseVersion: previous?.v || "0", data: item.data,
        updatedAt: migrate && previous.h === hash ? item.updatedAt || 0 : item.updatedAt || Date.now(), hash, atRest });
    }
    // Items synced before but missing here are deletions, unless nearly everything this provider synced
    // vanished at once (its database was deleted, or the app hasn't loaded its data yet). That is lost
    // local data: download it again instead of deleting it from Munetios Cloud.
    const remembered = provider.retainMissing ? [] : Object.entries(syncState.items)
      .filter(([key, previous]) => key.startsWith(provider.prefix) && previous.h !== null && !provider.retainMissingItem?.(key)).map(([key]) => key);
    const missing = remembered.filter(key => !present.has(key));
    // Each provider keeps at most two fixed keys (such as settings), which survive a lost database.
    const lostLocalData = missing.length > 0 && (provider.recoverMissing || !deviceVerified || (missing.length >= 5 && remembered.length - missing.length <= 2));
    if (lostLocalData && !recovered.has(provider.prefix)) {
      recovered.add(provider.prefix);
      const lost = new Set(missing);
      forgetSynced(syncState, key => lost.has(key));
      delete syncState.cursor[provider.prefix];
      if (syncState.pulled) delete syncState.pulled[provider.prefix];
      return { conflicts: 0, full: false, blocked: false, pushed: 0, more: true }; // run again: pull from the start
    }
    // Still missing after downloading them again (the app couldn't restore them): keep them in the cloud.
    if (!lostLocalData) for (const key of missing) pushes.push({ key, baseVersion: syncState.items[key].v, deleted: true, hash: null });
    let conflicts = 0, full = deferred, blocked = false;
    const pushedVersions = [];
    const batchSize = provider.batchSize || 20;
    const upload = async (items, chunk) => {
      if (state.revocation) throw signedOutError();
      if (!state.syncEnabled || state.account?.id !== account.id) throw Object.assign(new Error("syncDisabled"), { code: "syncDisabled" });
      checkProvider(provider);
      let results;
      try { ({ results } = await api("/sync/batch", { items })); }
      catch (error) {
        if (error.status !== 413) throw error;
        if (items.length === 1) blocked = true;
        else {
          const middle = Math.floor(items.length / 2);
          await upload(items.slice(0, middle), chunk.slice(0, middle));
          await upload(items.slice(middle), chunk.slice(middle));
        }
        return;
      }
      for (const result of results) {
        const sent = chunk.find(item => item.key === result.key);
        if (result.status === "ok") {
          pushedVersions.push(result.version);
          syncState.items[result.key] = { v: result.version, h: sent.hash,
            ...(omni && !sent.deleted && omniFileKey.test(sent.key) ? { atRest: sent.atRest } : {}),
            ...(provider.mergeable && sent.data ? { d: sent.data } : {}) };
          if (!sent.deleted) {
            provider.onPushed?.(result.key, account.id);
            await provider.onSynced?.(result.key, account.id, sent.data);
          } else await provider.onDeleted?.(result.key, account.id);
        }
        else if (result.status === "quotaExceeded") full = true;
        else conflicts++;
      }
    };
    let items = [], chunk = [], bytes = 12;
    for (const item of pushes) {
      const version = { key: item.key, baseVersion: item.baseVersion };
      let wireItem;
      if (item.deleted) wireItem = { ...version, deleted: true };
      else if (item.atRest) wireItem = { ...version, atRest: true, data: item.data, updatedAt: item.updatedAt };
      else {
        const data = provider.loadItem ? await provider.loadItem(item.data) : item.data;
        wireItem = { ...version, ...(await encryptItem(dataKey, account.id, item.key, { d: data, u: item.updatedAt })) };
      }
      const size = wireItem.ciphertext ? JSON.stringify({ ...wireItem, ciphertext: "" }).length + wireItem.ciphertext.length + 1
        : enc.encode(JSON.stringify(wireItem)).length + 1;
      if (items.length && (items.length >= batchSize || bytes + size > SYNC_BATCH_BYTES)) {
        await upload(items, chunk);
        items = []; chunk = []; bytes = 12;
      }
      items.push(wireItem);
      chunk.push(item);
      bytes += size;
    }
    if (items.length) await upload(items, chunk);
    if (atRestSupported && scanEncryption) syncState.omniScanned[provider.prefix] = true;
    // If our writes were the only ones (versions follow the last seen sequence with no gaps),
    // the device is still up to date, so the next sync can skip pulling again.
    if (pushedVersions.length) {
      const start = BigInt(syncState.seq || "0");
      const sorted = pushedVersions.map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (sorted.every((version, index) => version === start + BigInt(index + 1))) syncState.seq = (start + BigInt(sorted.length)).toString();
    }
    owners[provider.id] = account.id;
    return { conflicts, full, blocked, pushed: pushedVersions.length };
  }
  async function runSync() {
    const account = state.account;
    if (!account) { setStatus("signed-out"); return false; }
    if (!state.syncEnabled) { setStatus("paused"); return false; }
    if (navigator.onLine === false) return false;
    const dataKey = await keys.get(account.id);
    if (!dataKey) { setStatus("locked"); return false; }
    setStatus("syncing");
    try {
      const syncState = store.json(syncStateKey(account.id), { cursor: {}, items: {}, seq: "0" });
      syncState.cursor = syncState.cursor || {}; syncState.items = syncState.items || {};
      const owners = store.json("munetios-sync-owner", {});
      // IndexedDB was cleared since the last sync: download synced data again instead of deleting it.
      // Saved right away, so an interrupted sync still downloads everything again next time.
      const deviceVerified = (await checkDeviceData(account.id, syncState)) !== null;
      store.set(syncStateKey(account.id), JSON.stringify(syncState));
      const recovered = new Set();
      const applied = new Set();
      let conflicts = 0, blocked = false, full = false, pushed = 0;
      // An account-wide sequence is not a substitute for a per-provider cursor.
      // Always reconcile each provider before reporting a successful sync.
      const unchanged = false;
      for (const provider of providers.values()) {
        if (!providerEnabled(provider)) continue;
        let result;
        do {
          const beforeProvider = structuredClone(syncState);
          try { result = await syncProvider(provider, account, dataKey, syncState, owners, applied, { unchanged, recovered, deviceVerified }); }
          catch (error) { if (error.code === 'syncCategoryDisabled') { Object.assign(syncState, beforeProvider); break; } throw error; }
          full = full || result.full;
          pushed += result.pushed || 0;
          conflicts += result.conflicts; blocked = blocked || result.blocked;
          store.set(syncStateKey(account.id), JSON.stringify(syncState));
          store.set("munetios-sync-owner", JSON.stringify(owners));
        } while (result.more);
      }
      if (applied.size) document.dispatchEvent(new CustomEvent("munetios-sync-applied", { detail: { providers: [...applied] } }));
      state.offline = false;
      if (blocked) { setStatus("error"); return false; } // "Couldn't sync. Saved locally instead"
      state.lastSynced = Date.now();
      store.set(`munetios-last-synced:${account.id}`, String(state.lastSynced));
      if (pushed || !state.storage) await storage().catch(() => {});
      setStatus(state.revocation ? "error" : !state.syncEnabled ? "paused" : full ? "full" : "synced");
      if (conflicts) rerun = true;
      return !full;
    } catch (error) {
      if (error.code === "syncDisabled") { setStatus("paused"); return false; }
      if (error.status === 429) {
        // Too many sync requests from this session: wait as long as the server asks, then continue.
        rateLimitedUntil = Date.now() + Math.max(5, Number(error.data?.retryAfter) || 60) * 1000;
        setStatus("idle");
        clearTimeout(timer);
        timer = setTimeout(() => { if (automaticSyncAllowed()) sync().catch(() => {}); }, rateLimitedUntil - Date.now() + 500);
        return false;
      }
      // Invalid session: check it again (without starting another sync) and report the failure.
      if (error.status === 401 && !state.revocation) await refresh({ scheduleSync: false });
      setStatus("error");
      return false;
    }
  }
  function sync() {
    if (running) { rerun = true; return running; }
    running = runSync().finally(() => {
      running = null;
      if (rerun) { rerun = false; schedule(800); }
    });
    return running;
  }
  // Confirms a change the person just made (message is the app's own "Folder created" text).
  // When sync is on, it syncs first: if that fails, the toast says the change is saved on this
  // device but couldn't sync. A slow sync shows the confirmation right away and reports a failure later.
  const notSyncedText = (message, language) => {
    const base = String(message ?? "").trim().replace(/^[¡¿]+/u, "").replace(/[\s.!?。！？؟।…]+$/u, "");
    return (S.notSyncedPattern ? S.notSyncedPattern(language) : "{message}. It's saved on this device, but it couldn't sync.").replace("{message}", base);
  };
  function reportChange(message, { locale: language, show, type = "success" } = {}) {
    const display = show || ((text, kind) => window.MunetiosUI?.toast ? window.MunetiosUI.toast(text, { type: kind }) : window.showToast?.(text, { type: kind }));
    const lang = language || localeSource();
    const intendedOff = () => !state.account || !state.syncEnabled || ["locked", "paused", "signed-out"].includes(state.status);
    if (intendedOff()) { display(message, type); return Promise.resolve(true); }
    let shown = false;
    const showOnce = (text, kind) => { if (!shown) { shown = true; display(text, kind); } };
    let early = null;
    return (async () => {
      let ok;
      try {
        // Let the app finish writing the change before it's read for sync.
        await new Promise(resolve => setTimeout(resolve, 150));
        early = setTimeout(() => showOnce(message, type), 1500);
        if (running) await running.catch(() => {});
        ok = Date.now() < rateLimitedUntil ? true : await sync();
      } catch { ok = false; }
      clearTimeout(early);
      const failed = ok === false && !intendedOff();
      if (!failed) { showOnce(message, type); return true; }
      if (!shown) showOnce(notSyncedText(message, lang), "error");
      else display(notSyncedText(message, lang), "error");
      return false;
    })();
  }
  async function setSyncEnabled(enabled) {
    state.syncEnabled = Boolean(enabled);
    if (state.account) store.set(`munetios-sync-disabled:${state.account.id}`, String(!state.syncEnabled));
    clearTimeout(timer); rerun = false;
    await updateLock(); emit();
    if (state.syncEnabled) schedule(100);
  }
  async function storage() {
    const result = await api('/sync/storage'); state.storage = result; emit(); return result;
  }
  async function securityAction(path, password, details = {}) {
    return api(`/security/${path}`, { ...details, password: await authSecret(password, state.account.email) });
  }
  async function exportLocal() {
    const out = { exportedAt: new Date().toISOString(), account: state.account && getAccountSetting('exportEmail') ? { email: state.account.email } : null, data: {} };
    const exportOptions = { 'ls:search-history': 'exportHistory', 'ls:appearance': 'exportAppearance', 'ls:shortcuts': 'exportShortcuts' };
    for (const provider of providers.values()) {
      if (exportOptions[provider.id] && !getAccountSetting(exportOptions[provider.id])) continue;
      out.data[provider.id] = await provider.snapshot();
    }
    return out;
  }
  async function resetSynced() {
    await api("/sync/reset", {});
    if (state.account) store.remove(syncStateKey(state.account.id));
  }
  // Decrypts synced OmniWrite documents to count them per workspace (used before deleting a workspace).
  async function remoteWorkspaceCounts() {
    const account = state.account;
    const dataKey = account && await keys.get(account.id);
    if (!dataKey) return null;
    const counts = {};
    let cursor = "0", page;
    do {
      page = await api(`/sync/items?prefix=omniwrite:doc:&since=${cursor}&paged=1&format=omni-v1`);
      for (const item of page.items) {
        cursor = item.version;
        if (item.deleted) continue;
        try { const { d } = await decryptItem(dataKey, account.id, item); const ws = d?.workspaceId || PERSONAL; counts[ws] = (counts[ws] || 0) + 1; } catch {}
      }
    } while (page.hasMore && page.items.length);
    return counts;
  }

  async function readLibraryItems(prefix, { signal, allowUnreadable = false } = {}) {
    signal?.throwIfAborted();
    if (!state.ready || state.offline) await refresh({ scheduleSync: false });
    const accountId = state.account?.id;
    const checkAccount = () => {
      signal?.throwIfAborted();
      if (!accountId || state.account?.id !== accountId || state.revocation || state.offline || !state.syncEnabled) throw new Error("libraryUnavailable");
    };
    checkAccount();
    const dataKey = await keys.get(accountId);
    if (!dataKey) throw new Error("libraryLocked");
    const items = [];
    let cursor = "0";
    for (;;) {
      checkAccount();
      const page = await api(`/sync/items?prefix=${encodeURIComponent(prefix)}&since=${cursor}&paged=1&format=omni-v1`, undefined, { signal });
      checkAccount();
      if (!Array.isArray(page?.items)) throw new Error("libraryUnavailable");
      for (const item of page.items) {
        checkAccount();
        if (item.deleted || !item.key.startsWith(prefix)) continue;
        try {
          const { d: data, u: updatedAt } = await decryptItem(dataKey, accountId, item);
          items.push({ key: item.key, data, updatedAt });
        } catch (error) {
          if (!allowUnreadable) throw error;
        }
      }
      if (!page.hasMore || !page.items.length) break;
      const next = String(page.items.at(-1).version);
      if (!/^\d+$/.test(next) || BigInt(next) <= BigInt(cursor)) throw new Error("libraryUnavailable");
      cursor = next;
    }
    checkAccount();
    return { accountId, items };
  }

  async function readPhotosLibrary({ signal } = {}) {
    const prefix = window.MunetiosWorkspaceScope?.syncPrefix("munetios-photos:item:") || "munetios-photos:item:";
    const { accountId, items } = await readLibraryItems(prefix, { signal });
    const photos = items.filter(({ data }) => data?.cloud?.blobId && !data.trashed && !data.locked).map(({ key, data }) => {
      const { cloud, name, type, thumb, takenAt, date, cloudId, isVideo, archived, color, size, updatedAt } = data;
      return { cloud, name, type, thumb, takenAt, date, cloudId: cloudId || key.slice(prefix.length), isVideo, archived, color, size, updatedAt };
    });
    return { accountId, photos };
  }

  function readOmniWriteLibrary(kind, { signal } = {}) {
    const prefix = { documents: "omniwrite:doc:", spreadsheets: "omniwrite-sheets:book:", designs: "omniwrite-designs:design:" }[kind];
    if (!prefix || typeof prefix !== "string") throw new Error("libraryUnavailable");
    return readLibraryItems(prefix, { signal, allowUnreadable: true });
  }

  function readOmniWriteMedia(kind, id, { signal } = {}) {
    if (!["image", "audio", "video"].includes(kind) || !/^[a-f0-9]{32}$/.test(id)) throw new Error("libraryUnavailable");
    return readLibraryItems(`omniwrite-media:${kind}:${id}:`, { signal });
  }

  /* ---------------------------------------------------------- auto sync */
  if (config.autoSync) {
    let nextSync = Date.now() + 30000;
    setInterval(() => {
      if (Date.now() < nextSync) return;
      nextSync = Date.now() + Number(getAccountSetting('syncInterval'));
      if (Date.now() < rateLimitedUntil) return;
      if (automaticSyncAllowed() && !running) sync().catch(() => {});
    }, 1000);
    document.addEventListener('munetios-account-settings-changed', () => { nextSync = Date.now() + Number(getAccountSetting('syncInterval')); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") schedule(700); });
  }
  window.addEventListener("online", () => {
    const scheduleSync = config.autoSync && getAccountSetting('syncOnReconnect');
    if (state.offline) void refresh({ scheduleSync });
    else if (scheduleSync) schedule(500);
  });
  window.addEventListener("offline", () => {
    if (!state.offline) { state.offline = true; emit(); }
  });

  window.MunetiosAccount = {
    settings: { definitions: accountSettingDefinitions, get: getAccountSetting, set: setAccountSetting }, displayEmail,
    t, locale, formatDate, formatTime, setLocaleSource(fn) { localeSource = fn; emit(); },
    state, on(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // Munetios for Business and Education: a managed account's one-time setup page derives the sign-in secret and a
    // new wrapped data key in the browser, the same way sign-up does. The password itself never leaves the device.
    async prepareCredentials(email, password) {
      return { password: await authSecret(password, email), keys: (await createKeys(password)).material };
    },
    refresh, signIn, signUp, requestEmailCode: email => api("/email-code", { email }), unlock, signOut, switchAccount, changePassword, deleteAccount, updateProfile, updateProfilePicture, updateProfilePicturePrivacy,
    cloudOwner(provider) { return store.json("munetios-sync-owner", {})[provider]; },
    cloudItems(prefix, provider) {
      const owner = state.revocation?.accountId || store.json("munetios-sync-owner", {})[provider];
      return new Set(Object.entries(store.json(syncStateKey(owner), { items: {} }).items)
        .filter(([key, item]) => key.startsWith(prefix) && item.h !== null).map(([key]) => key.slice(prefix.length)));
    },
    getSignupChallenge: captcha => api(captcha ? "/signup/challenge?captcha=1" : "/signup/challenge"),
    authorizeGoogleSignup: proof => api("/signup/challenge/google", proof),
    requestPasswordReset: email => api("/password-reset/request", { email }),
    requestForgotEmail: email => api('/forgot-email', { email }),
    async requestEmailChangeCode(email, password) {
      return api('/email-change/code', { email, password: await authSecret(password, state.account.email) });
    },
    async changeEmail(email, password, code, factor) {
      const current = state.account.email;
      await api('/email-change', { email, code, factor, password: await authSecret(password, current), nextSecret: await authSecret(password, email) });
      await refresh();
    },
    async resetPassword(email, proof, password, factor) {
      return api("/password-reset/complete", { email, proof, password: await authSecret(password, email), factor });
    },
    sessions: () => api("/sessions"), revokeSession: id => api("/sessions/revoke", { id }), revokeOtherSessions: () => api("/sessions/revoke-others", {}),
    google: { connection: () => api('/google/connection'), async disconnect(password) {
      return api('/google/disconnect', { password: await authSecret(password, state.account.email) });
    } },
    security: { get: () => api("/security"), action: securityAction, googleFactor: code => api("/google/factor", { code }) },
    sync: { storage, setEnabled: setSyncEnabled, register, now: sync, schedule, deferAutomatic(delay) { automaticSyncDeferredUntil = Date.now() + delay; }, exportLocal, reset: resetSynced, remoteWorkspaceCounts, report: reportChange },
    invalidateSession,
    photos: { readLibrary: readPhotosLibrary },
    omniwrite: { readLibrary: readOmniWriteLibrary, readMedia: readOmniWriteMedia },
    workspaces
  };
  if (config.autoRefresh !== false) {
    refresh();
    const checkSession = () => { if (state.account && document.visibilityState === "visible") void refresh({ scheduleSync: false }); };
    setInterval(checkSession, 15000);
    document.addEventListener("visibilitychange", checkSession);
    window.addEventListener("online", checkSession);
    window.addEventListener("storage", event => {
      if (event.key !== revokedKey || !event.newValue || state.revocation) return;
      state.revocation = store.json(revokedKey, null);
      void refresh({ scheduleSync: false });
    });
  }
})();
