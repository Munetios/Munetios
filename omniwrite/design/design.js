/*
 * OmniWrite Design
 * 2D and 3D designs as part of OmniWrite: the editor is a page inside OmniWrite (#designEditorApp),
 * and OmniWrite's sidebar, dashboard, search, templates, folders, and trash list designs next to
 * documents and spreadsheets through window.OmniDesign (see the API at the end of this file).
 *
 * The 2D and 3D engines (design-2d.js, design-3d.js) share one interface: see ENGINE-CONTRACT.md.
 * This file owns the toolbar, the Properties and Layers panel, pages, undo, storage, sync, and dialogs.
 *
 * Storage: IndexedDB "omniwrite-designs", every design AES-GCM encrypted with a key kept on this device.
 * Sync: an "omniwrite-designs" provider in ../account/account-core.js; designs sync end-to-end encrypted.
 * Split view and reading aloud don't apply to designs, so their buttons are never shown here.
 */
(() => {
    'use strict';
    const E2 = window.OmniDesign2D, E3 = window.OmniDesign3D;
    if (!E2 || !E3) { console.error('OmniWrite Design: engine missing'); return; }
    const engineOf = page => (page && page.kind === '3d' ? E3 : E2);
    const PAGE_ID = 'designEditorApp';
    // Ids OmniWrite's document editor also uses carry a "ds" prefix (editableTitle -> dsEditableTitle).
    const $ = id => document.getElementById('ds' + id.charAt(0).toUpperCase() + id.slice(1));
    const byId = id => document.getElementById(id);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
    const clone = value => JSON.parse(JSON.stringify(value));
    const UI = () => window.MunetiosUI;
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch {} },
        json(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
    };
    function makeId(length = 24) {
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        const bytes = crypto.getRandomValues(new Uint8Array(length));
        let id = alphabet[bytes[0] % 52];
        for (let i = 1; i < length; i++) id += alphabet[bytes[i] % alphabet.length];
        return id;
    }

    /* ================================================================ i18n
       Strings live in ../languages/<locale>.json with OmniWrite's; English below is the fallback. */
    const EN = Object.assign({}, E2.STRINGS, E3.STRINGS, {
        design_designs: 'Designs',
        design_new: 'New design',
        design_untitled: 'Untitled design',
        design_no_designs: 'No designs',
        design_none: 'None',
        design_lock: 'Lock',
        design_toolbar: 'Design toolbar',
        design_canvas: 'Design canvas',
        design_properties: 'Properties',
        design_layers: 'Layers',
        design_no_objects: 'No objects yet',
        design_selected: '{count} selected',
        design_page_n: 'Page {n}',
        design_pages: 'Pages',
        design_shapes: 'Shapes',
        design_objects: 'Objects',
        design_group: 'Group',
        design_ungroup: 'Ungroup',
        design_begin: 'Add something to start',
        design_tip_2d: 'Drag the dots to resize. Drag the object to move it.',
        design_tip_3d: 'Drag the dots to resize and the arrow to lift. Drag the object to move it.',
        design_show: 'Slideshow',
        design_show_previous: 'Previous page',
        design_show_next: 'Next page',
        design_show_play: 'Play slideshow',
        design_show_pause: 'Pause slideshow',
        design_show_repeat: 'Repeat slideshow',
        design_show_speed: 'Time per page',
        design_show_exit: 'Exit slideshow',
        design_image_3d: 'Image to 3D',
        design_cutout: 'Cutout',
        design_color_layers: 'Color layers',
        design_relief: 'Raised picture',
        design_colors: 'Colors',
        design_remove_background: 'Remove background',
        design_invert: 'Invert',
        design_add_object: 'Add to design',
        design_arrange_menu: 'Arrange',
        design_space_across: 'Space evenly across',
        design_space_down: 'Space evenly down',
        design_to_front: 'Bring to front',
        design_forward: 'Bring forward',
        design_backward: 'Send backward',
        design_to_back: 'Send to back',
        design_switch_title: 'Switch to {kind}?',
        design_switch_desc: 'This page already has objects. Replace the page, or keep it and add a new {kind} page.',
        design_template_desc: 'This page already has objects. Replace the page, or keep it and add the template on a new page.',
        design_replace_page: 'Replace page',
        design_new_page: 'New page',
        design_new_2d_page: 'New 2D page',
        design_new_3d_page: 'New 3D page',
        design_convert: 'Turn the shapes into 3D objects',
        design_last_page: 'A design needs at least one page.',
        design_import_model: 'Import 3D model',
        design_fit: 'Fit to screen',
        design_export: 'Export design',
        design_this_page: 'This page',
        design_all_pages: 'All pages',
        design_selection: 'Selection',
        design_quality: 'Quality',
        design_transparent: 'Transparent background',
        design_exported: 'Design exported.',
        design_export_failed: "Couldn't export this design.",
        design_file: 'Munetios Design file',
        design_print_check: 'Print check',
        design_pin: 'Pin design',
        design_unpin: 'Unpin design',
        design_lock_file: 'Lock design',
        design_unlock_file: 'Unlock design',
        design_info: 'Design info',
        design_restore: 'Restore design',
        design_restored: 'Design restored.',
        design_share: 'Share design',
        design_not_found: "This design doesn't exist or was deleted.",
        design_change_edited: 'Changed: {name}',
        design_delete_forever: 'Delete this design forever? This cannot be undone.',
        design_save_failed: "Couldn't save this design.",
        design_lock_desc: 'A locked design is view-only. It cannot be edited, shared, exported, or printed until it is unlocked.',
        design_lock_hide_desc: 'Hide the design until it is unlocked.',
        design_unlock_desc: 'Enter your passphrase to unlock this design.',
        design_locked_now: 'Design locked.',
        design_unlocked_now: 'Design unlocked.',
        design_locked_toast: 'This design is locked. Unlock it to make changes.',
        design_templates_desc: 'Start from a ready-made 2D or 3D design.',
        design_search_files: 'Search files',
        design_recent_files: 'Recent files'
    });
    function t(key, vars) {
        let text = typeof window._t === 'function' ? window._t(key) : key;
        if (!text || text === key) text = EN[key] ?? key;
        return vars ? String(text).replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m) : String(text);
    }
    const currentLang = () => store.get('omniwrite-lang') || store.get('munetiosLanguage') || navigator.language || 'en';
    function locale() { const lang = currentLang(); try { return Intl.getCanonicalLocales(lang === 'en' ? 'en-US' : lang)[0]; } catch { return 'en-US'; } }
    const num = (value, digits = 2) => new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value);
    function formatDateTime(ms) { try { return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)); } catch { return new Date(ms).toISOString(); } }

    /* ================================================================ toasts and dialogs (Munetios UI v4) */
    const toast = (message, type = 'info') => { if (typeof window.showToast === 'function') window.showToast(message, { type }); };
    function syncedToast(message) {
        const account = window.MunetiosAccount;
        if (!account?.sync?.report) { toast(message, 'success'); return; }
        account.sync.report(message, { locale: currentLang(), show: (text, type) => toast(text, type) });
    }
    // Resolves with whatever done(value) receives, or null when the dialog is dismissed.
    function dialog({ icon, title, html, wide = false, danger = false, setup }) {
        return new Promise(resolve => {
            const id = 'design-dialog-' + makeId(8);
            const modal = document.createElement('div');
            modal.id = id;
            modal.className = 'mu-modal omni-workspace-modal ds-modal';
            modal.hidden = true;
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'false');
            modal.setAttribute('aria-labelledby', id + '-title');
            modal.innerHTML = `<section class="mu-dialog liquid-glass${wide ? ' mu-dialog-lg' : ''}">
                <header class="mu-dialog-header"><div class="mu-dialog-heading"><span class="mu-icon-circle${danger ? ' mu-icon-circle-danger' : ''}" aria-hidden="true"><span class="mu-icon">${icon}</span></span><h2 id="${id}-title">${esc(title)}</h2></div>
                <button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-close aria-label="${esc(t('close'))}"><span class="mu-icon" aria-hidden="true">close</span></button></header>${html}</section>`;
            document.body.appendChild(modal);
            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                observer.disconnect();
                if (!modal.hidden) UI().closeModal(modal);
                modal.remove();
                resolve(value);
            };
            const observer = new MutationObserver(() => { if (modal.hidden || !modal.isConnected) finish(null); });
            if (setup) setup(modal, finish);
            UI().openModal(id);
            // Start on the chosen option of a set.
            setTimeout(() => modal.querySelector('[role="radio"][aria-checked="true"]')?.focus(), 60);
            observer.observe(modal, { attributes: true, attributeFilter: ['hidden'] });
        });
    }
    const actionsHtml = (...buttons) => `<footer class="mu-dialog-actions">${buttons.join('')}</footer>`;
    const button = (act, label, kind = '', icon = '') => `<button type="button" class="mu-btn ${kind}" data-act="${act}">${icon ? `<span class="mu-icon" aria-hidden="true">${icon}</span>` : ''}${esc(label)}</button>`;
    const wireActs = (modal, finish) => modal.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => finish(el.dataset.act)));
    async function confirmDelete(message) {
        return await dialog({ icon: 'delete_forever', danger: true, title: t('confirm_to_delete'), html: `<p>${esc(message)}</p>` + actionsHtml(button('no', t('cancel'), 'mu-btn-ghost'), button('yes', t('delete_forever'), 'mu-btn-danger')), setup: wireActs }) === 'yes';
    }
    async function promptText(title, value, icon = 'edit') {
        return dialog({
            icon, title,
            html: `<form class="omni-workspace-form"><input class="mu-input" type="text" aria-label="${esc(title)}" autocomplete="off">` + actionsHtml(`<button type="button" class="mu-btn mu-btn-ghost" data-mu-close>${esc(t('cancel'))}</button>`, `<button type="submit" class="mu-btn mu-btn-primary">${esc(t('save'))}</button>`) + '</form>',
            setup(modal, finish) {
                const input = modal.querySelector('input');
                input.value = value;
                modal.querySelector('form').addEventListener('submit', event => { event.preventDefault(); finish(input.value.trim() || null); });
                setTimeout(() => { input.focus(); input.select(); }, 40);
            }
        });
    }

    /* ================================================================ menus (Munetios UI v4) */
    let menu = null, fontPicker = null;
    function closeMenu(returnFocus) {
        if (!menu) return;
        const { el, anchor } = menu;
        menu = null;
        el.remove();
        if (anchor) { anchor.setAttribute('aria-expanded', 'false'); if (returnFocus) anchor.focus(); }
    }
    // items: { icon, label, action, checked, disabled, danger, hint } | { sep } | { heading }; grid: tiles in columns.
    function openMenu(anchor, items, { x, y, grid = false, align = 'start' } = {}) {
        const same = menu && anchor && menu.anchor === anchor;
        closeMenu();
        if (same) return;
        UI().closePicker?.();
        const el = document.createElement('div');
        el.className = 'mu-menu ds-menu mu-scroll' + (grid ? ' is-grid' : '');
        el.setAttribute('role', 'menu');
        el.setAttribute('data-omni-keep-dom', '');
        for (const item of items.filter(Boolean)) {
            if (item.sep) { const hr = document.createElement('div'); hr.className = 'mu-menu-sep'; hr.setAttribute('role', 'separator'); el.appendChild(hr); continue; }
            if (item.heading) { const h = document.createElement('div'); h.className = 'ds-menu-heading mu-muted'; h.textContent = item.heading; el.appendChild(h); continue; }
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'mu-menu-item' + (item.checked ? ' is-selected' : '') + (item.danger ? ' is-danger' : '');
            b.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
            if (item.checked !== undefined) b.setAttribute('aria-checked', String(!!item.checked));
            b.tabIndex = -1;
            b.disabled = !!item.disabled;
            b.innerHTML = `<span class="mu-icon" aria-hidden="true">${esc(item.icon || 'circle')}</span><span class="ds-menu-label">${esc(item.label)}</span>${item.hint ? `<span class="ds-menu-hint">${esc(item.hint)}</span>` : ''}`;
            b.addEventListener('click', () => { closeMenu(); item.action?.(); });
            el.appendChild(b);
        }
        document.body.appendChild(el);
        const w = el.offsetWidth, h = el.offsetHeight, rtl = document.documentElement.dir === 'rtl';
        let left = x, top = y;
        if (anchor) {
            const r = anchor.getBoundingClientRect();
            left = (align === 'end') !== rtl ? r.right - w : r.left;
            top = r.bottom + 8;
            if (top + h > innerHeight - 8) top = r.top - h - 8 >= 8 ? r.top - h - 8 : innerHeight - h - 8;
            anchor.setAttribute('aria-expanded', 'true');
        }
        el.style.left = clamp(left, 8, Math.max(8, innerWidth - w - 8)) + 'px';
        el.style.top = clamp(top, 8, Math.max(8, innerHeight - h - 8)) + 'px';
        menu = { el, anchor };
        (el.querySelector('.is-selected:not(:disabled)') || el.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
    }
    document.addEventListener('pointerdown', event => { if (menu && !menu.el.contains(event.target) && !menu.anchor?.contains(event.target)) closeMenu(); }, true);
    document.addEventListener('keydown', event => {
        if (!menu) return;
        const items = [...menu.el.querySelectorAll('button:not(:disabled)')], index = items.indexOf(document.activeElement);
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        if (event.key === 'Escape') closeMenu(true);
        else if (event.key === 'Tab') { closeMenu(true); return; }
        else if (step && items.length) items[(index + step + items.length) % items.length].focus();
        else if (event.key === 'Home') items[0]?.focus();
        else if (event.key === 'End') items.at(-1)?.focus();
        else return;
        event.preventDefault();
        event.stopPropagation();
    }, true);
    addEventListener('resize', () => closeMenu());

    /* ================================================================ workspaces (shared with OmniWrite) */
    const PERSONAL = 'workspace-personal';
    const allWorkspaces = () => { const list = store.json('omniwrite-workspaces', []); return Array.isArray(list) ? list.filter(ws => ws && ws.id && typeof ws.name === 'string') : []; };
    function workspaces() {
        const valid = allWorkspaces().filter(ws => !ws.locked);
        if (!valid.some(ws => ws.id === PERSONAL)) valid.unshift({ id: PERSONAL, name: 'Personal' });
        return valid;
    }
    const workspaceLabel = ws => (ws.id === PERSONAL && window.MunetiosAccount ? window.MunetiosAccount.t('personal') : ws.name);
    const activeWorkspace = () => { const id = store.get('omniwrite-active-workspace'); return workspaces().find(ws => ws.id === id) || workspaces()[0]; };
    const canWrite = () => typeof window.isCurrentWorkspaceWritable !== 'function' || window.isCurrentWorkspaceWritable('failed_save_documents') !== false;

    /* ================================================================ storage (encrypted IndexedDB) */
    const DB_NAME = 'omniwrite-designs';
    let db = null, cryptoKey = null, memoryOnly = false, markReady;
    const ready = new Promise(resolve => { markReady = resolve; });
    let designs = [];
    const request = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const finished = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error || new Error('storage')); });
    function openDB() {
        return new Promise((resolve, reject) => {
            const r = indexedDB.open(DB_NAME, 1);
            r.onupgradeneeded = () => {
                r.result.createObjectStore('designs', { keyPath: 'id' });
                r.result.createObjectStore('keys', { keyPath: 'name' });
                r.result.createObjectStore('versions', { keyPath: 'id' }).createIndex('designId', 'designId');
            };
            r.onsuccess = () => {
                const connection = r.result;
                const drop = () => { if (db === connection) db = null; };
                connection.onversionchange = () => { connection.close(); drop(); };
                connection.onclose = drop;
                resolve(connection);
            };
            r.onerror = () => reject(r.error);
        });
    }
    async function database() {
        await ready;
        if (memoryOnly) return null;
        if (!db) db = await openDB();
        return db;
    }
    async function loadKey() {
        const candidate = crypto.getRandomValues(new Uint8Array(32));
        // Read and first write share one transaction, so tabs opened together agree on the key.
        const tx = db.transaction('keys', 'readwrite'), done = finished(tx), keys = tx.objectStore('keys');
        let raw;
        const read = keys.get('main');
        read.onsuccess = () => { raw = read.result?.key || candidate; if (!read.result?.key) keys.put({ name: 'main', key: raw }); };
        await done;
        return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    }
    async function encrypt(value) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        return { iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, new TextEncoder().encode(JSON.stringify(value)))) };
    }
    const decrypt = async record => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, cryptoKey, record.data)));
    async function initStorage() {
        try {
            await window.OmniLocalSignIn?.editorReady;
            db = await openDB();
            cryptoKey = await loadKey();
            const loaded = [];
            for (const record of await request(db.transaction('designs').objectStore('designs').getAll())) {
                try { loaded.push(normalizeDesign(await decrypt(record))); } catch (error) { console.warn('Design: a design could not be read and was skipped.', error); }
            }
            const stored = new Set(loaded.map(d => d.id));
            designs = [...designs.filter(d => !stored.has(d.id)), ...loaded];
        } catch (error) {
            console.error('Design storage unavailable', error);
            memoryOnly = true;
            toast(t('sheets_storage_error'), 'error');
        } finally { markReady(); }
    }
    async function persist(design) {
        const connection = await database();
        if (!connection || !cryptoKey) throw new Error('Design storage is unavailable');
        const record = { id: design.id, ...(await encrypt(design)) };
        const tx = connection.transaction('designs', 'readwrite');
        tx.objectStore('designs').put(record);
        await finished(tx);
    }
    async function removeRecord(id) {
        const connection = await database();
        if (!connection) return;
        const tx = connection.transaction(['designs', 'versions'], 'readwrite');
        tx.objectStore('designs').delete(id);
        const keys = tx.objectStore('versions').index('designId').getAllKeys(id);
        keys.onsuccess = () => keys.result.forEach(key => tx.objectStore('versions').delete(key));
        await finished(tx);
    }

    /* ================================================================ design model */
    const SYNC_ID = /^[A-Za-z0-9._-]{1,150}$/;
    const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
    function createPage(kind, fields) {
        const page = engineOf({ kind }).normalizePage(Object.assign(engineOf({ kind }).createPage({}), fields || {}, { kind }));
        page.id = makeId(12);
        return page;
    }
    function safePages(list) {
        const used = new Set(), pages = (Array.isArray(list) ? list : []).filter(isRecord).map(page => {
            const safe = engineOf(page).normalizePage(page);
            safe.kind = page.kind === '3d' ? '3d' : '2d';
            safe.id = typeof page.id === 'string' && page.id && !used.has(page.id) ? page.id : makeId(12);
            used.add(safe.id);
            return safe;
        });
        return pages.length ? pages : [createPage('2d')];
    }
    function normalizeDesign(input) {
        const d = Object.assign({}, isRecord(input) ? input : {});
        if (!SYNC_ID.test(d.id || '')) d.id = makeId();
        d.title = String(d.title || t('design_untitled')).slice(0, 200);
        d.created = Number(d.created) || Date.now();
        d.updatedAt = Number(d.updatedAt) || d.created;
        d.workspaceId = typeof d.workspaceId === 'string' ? d.workspaceId : activeWorkspace().id;
        d.pinned = !!d.pinned;
        d.trashed = !!d.trashed;
        const assets = {};
        if (isRecord(d.assets)) for (const [id, value] of Object.entries(d.assets)) if (/^[A-Za-z0-9_-]{1,64}$/.test(id) && typeof value === 'string') assets[id] = value;
        d.assets = assets;
        d.pages = safePages(d.pages);
        if (!d.pages.some(page => page.id === d.activePage)) d.activePage = d.pages[0].id;
        return d;
    }
    const PERSISTED = design => {
        // Leave out images and models nothing refers to anymore (undo still has them in memory).
        const pages = JSON.stringify(design.pages);
        const assets = Object.fromEntries(Object.entries(design.assets).filter(([id]) => pages.includes(id)));
        return { ...design, assets, pages: JSON.parse(pages) };
    };
    const findDesign = id => designs.find(d => d.id === id);
    const visibleDesigns = () => {
        const active = activeWorkspace().id, known = new Set(allWorkspaces().map(ws => ws.id));
        return designs.filter(d => (d.workspaceId || PERSONAL) === active || (active === PERSONAL && !known.has(d.workspaceId)));
    };
    // Shared designs stay out of the library until they're added to it, and when their access ended or belongs to another account.
    const inLibrary = d => !d.collab || (d.collab.savedToDocuments !== false && !d.collab.inaccessible &&
        (d.collab.viewerAccountId === undefined || d.collab.viewerAccountId === String(window.MunetiosAccount?.state?.account?.id || '')));
    const liveDesigns = () => visibleDesigns().filter(d => !d.trashed && inLibrary(d)).sort((a, b) => b.updatedAt - a.updatedAt);
    const trashedDesigns = () => visibleDesigns().filter(d => d.trashed).sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));
    function addDesign(fields) {
        const design = normalizeDesign({ workspaceId: activeWorkspace().id, ...fields });
        designs.unshift(design);
        touch(design);
        flush();
        renderLists();
        openRoute(design.id);
        return design;
    }

    /* ================================================================ saving and sync */
    let saveTimer = 0, saving = null;
    const dirty = new Set(), revisions = new Map();
    function touch(design) {
        design.updatedAt = Date.now();
        dirty.add(design.id);
        revisions.set(design.id, (revisions.get(design.id) || 0) + 1);
        clearTimeout(saveTimer);
        if (ed.design === design) setStatus(t('saving'), 'sync');
        saveTimer = setTimeout(flush, 500);
        window.dispatchEvent(new CustomEvent('omni-design-changed', { detail: [design.id] })); // ../collab.js
    }
    function flush() {
        clearTimeout(saveTimer);
        if (saving) return saving;
        if (!dirty.size) return Promise.resolve(true);
        saving = (async () => {
            while (dirty.size) {
                let failed = false;
                for (const id of [...dirty]) {
                    const design = findDesign(id);
                    if (!design) { dirty.delete(id); continue; }
                    const revision = revisions.get(id), copy = PERSISTED(design);
                    try {
                        await persist(copy);
                        if (revisions.get(id) === revision) dirty.delete(id);
                        window.dispatchEvent(new CustomEvent('omni-design-saved', { detail: [id] })); // ../drive-bridge.js
                        saveVersion(copy).catch(error => console.warn('Design: version not saved', error));
                    } catch (error) { failed = true; console.error('Design: save failed', error); }
                }
                if (failed) { setStatus(t('design_save_failed'), 'error'); toast(t('design_save_failed'), 'error'); return false; }
            }
            afterSave();
            return true;
        })().finally(() => { saving = null; });
        return saving;
    }
    const signedIn = () => { const s = window.MunetiosAccount?.state; return !!(s?.account && s.status !== 'locked' && s.status !== 'signed-out'); };
    const syncSoon = () => { if (signedIn()) window.MunetiosAccount.sync.schedule(1200); };
    const idle = () => !dirty.size && !saving;
    function afterSave() {
        if (!signedIn()) { setStatus(t('saved'), 'cloud_done'); setTimeout(() => { if (idle()) setStatus(); }, 2500); return; }
        window.MunetiosAccount.sync.now().then(ok => {
            if (!idle()) return;
            if (!ok) { setStatus(syncFailure(), 'cloud_off'); return; }
            setStatus(t('synced'), 'cloud_done');
            setTimeout(() => { if (idle() && window.MunetiosAccount.state.status === 'synced') setStatus(); }, 3000);
        });
    }
    function syncFailure() {
        const account = window.MunetiosAccount, status = account?.state.status;
        return status === 'paused' ? account.t('syncOff') : status === 'full' ? account.t('storageFull') : t('sync_failed_saved_locally');
    }
    const protection = () => t(signedIn() || ed.design?.locked ? 'e2e_encrypted' : 'encrypted_at_rest');
    let status = [];
    function setStatus(text, icon) {
        status = [text, icon];
        if (window.MunetiosAccount?.state.revocation && icon !== 'error') { text = syncFailure(); icon = 'cloud_off'; }
        if (navigator.onLine === false && icon !== 'error') { text = t('you_are_offline'); icon = 'cloud_off'; }
        const offline = navigator.onLine === false, drive = window.OmniDriveSavingStatus?.('design');
        $('savingStatusPill').classList.toggle('omni-is-drive', !!drive);
        if (drive && !offline && icon !== 'error') {
            const pending = dirty.has(ed.design?.id) || drive.icon === 'sync';
            text = pending ? t('saving') : drive.text || t('design_save_failed');
            icon = pending ? 'sync' : drive.icon;
        }
        $('savingStatus').textContent = text || protection();
        $('savingStatusIcon').textContent = icon || 'lock';
    }
    addEventListener('omni-drive-status', () => setStatus(...status));
    addEventListener('beforeunload', event => { if (idle()) return; flush(); event.preventDefault(); event.returnValue = ''; });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { finishEditing(); flush(); } });
    addEventListener('online', () => { if (dirty.size) flush(); else setStatus(); });
    addEventListener('offline', () => setStatus());

    function setupSync() {
        const account = window.MunetiosAccount;
        if (!account || window.__omniDesignSyncStarted) return;
        window.__omniDesignSyncStarted = true;
        const PREFIX = 'omniwrite-designs:design:';
        account.sync.register({
            id: 'omniwrite-designs', prefix: 'omniwrite-designs:',
            snapshot: async () => designs.filter(d => SYNC_ID.test(d.id)).map(d => ({ key: PREFIX + d.id, data: PERSISTED(d), updatedAt: d.updatedAt })),
            async apply(items, options = {}) {
                const changed = new Set();
                const drop = async id => { designs = designs.filter(d => d.id !== id); changed.add(id); await removeRecord(id).catch(() => {}); };
                if (options.replace) {
                    const incoming = new Set(items.map(item => item.key));
                    for (const design of [...designs]) if (!incoming.has(PREFIX + design.id)) await drop(design.id);
                }
                for (const item of items) {
                    if (!item.key.startsWith(PREFIX)) continue;
                    const id = item.key.slice(PREFIX.length);
                    if (item.deleted) { if (findDesign(id)) await drop(id); continue; }
                    if (!item.data || item.data.id !== id) continue;
                    const design = normalizeDesign(item.data), index = designs.findIndex(d => d.id === id);
                    if (index >= 0) designs[index] = design; else designs.unshift(design);
                    changed.add(id);
                    await persist(design);
                }
                if (!changed.size) return false;
                renderLists();
                if (ed.design && changed.has(ed.design.id)) {
                    const fresh = findDesign(ed.design.id);
                    if (!fresh || fresh.trashed) goHome(); else load(fresh, true);
                }
                return true;
            }
        });
        const reload = () => { if (ed.design && (ed.design.workspaceId || PERSONAL) !== activeWorkspace().id) goHome(); renderLists(); };
        document.addEventListener('munetios-sync-applied', event => { if (event.detail.providers.includes('ls:workspaces')) reload(); });
        document.addEventListener('munetios-workspaces-changed', reload);
        let last;
        account.on(state => {
            if (state.status === last) return;
            last = state.status;
            if (!ed.design || !idle()) return;
            if (['error', 'full', 'paused'].includes(state.status)) setStatus(syncFailure(), 'cloud_off'); else setStatus();
        });
    }

    /* ================================================================ OmniWrite lists, routing */
    const isActive = () => !!byId(PAGE_ID)?.classList.contains('active');
    function renderLists() {
        for (const name of ['renderDocumentsList', 'renderHomeDashboard']) try { window[name]?.(); } catch (error) { console.error(error); }
        if (byId('trashApp')?.classList.contains('active')) window.omniRenderTrash?.();
        document.dispatchEvent(new CustomEvent('omni-sheets-changed')); // OmniWrite's Folders page listens for this
        updatePin();
    }
    const hashPrefix = () => (typeof window.getWorkspaceHashPrefix === 'function' ? window.getWorkspaceHashPrefix() : '#/profile/personal');
    function openRoute(id) { const target = hashPrefix() + '/design/' + id; if (location.hash === target) show(id); else location.hash = target; }
    function goHome() {
        unload();
        if (location.hash && location.hash !== '#' && location.hash !== '#/') location.hash = ''; else window.switchPage?.('selectArea');
    }
    let showRequest = 0;
    async function show(id) {
        const turn = ++showRequest;
        await ready;
        if (turn !== showRequest) return;
        const design = findDesign(id);
        if (!design || design.trashed) { toast(t('design_not_found'), 'error'); goHome(); return; }
        if (ed.design !== design) { unload(); load(design); }
        window.switchPage?.(PAGE_ID);
        renderLists();
    }
    function updateTitle() { if (ed.design && isActive()) document.title = ed.design.title + ' - Munetios OmniWrite'; }
    function onPageChange(pageId) {
        const mine = pageId === PAGE_ID;
        document.body.classList.toggle('omni-design', mine);
        if (mine) {
            updateTitle();
            topbarSignature = '';
            requestAnimationFrame(() => { applyTopbar(); layout(); stage()?.setActive(true); stage()?.resize(); if (ed.needsFit) { ed.needsFit = false; stage()?.zoomFit(); } });
            return;
        }
        closeMenu();
        closeFontPicker();
        UI()?.closePicker?.();
        if (ed.design) { finishEditing(); for (const s of Object.values(stages)) s.setActive(false); flush(); }
    }

    /* ================================================================ editor state, pages, undo */
    const ed = { design: null, page: null, undo: [], redo: [], committed: null, needsFit: false };
    const stages = {}; // '2d' and '3d', created when first used
    const sessions = new WeakMap();
    const stage = () => (ed.page ? stages[ed.page.kind] : null);
    const isLocked = design => !!(design?.locked && (typeof window.isEffectivelyLocked === 'function' ? window.isEffectivelyLocked(design) : true));
    // Designs shared with this person as View only, and designs that are locked, can't be edited.
    const viewOnly = new Set();
    const isViewOnly = design => !!design && (viewOnly.has(design.id) || (design.collab?.localId === design.id && design.collab.role === 'view'));
    const cannotEdit = design => isLocked(design) || isViewOnly(design);
    const isHidden = design => !!(design?.lockPreventViewing && isLocked(design));
    let lockToastAt = 0;
    function lockedNow() {
        if (!isLocked(ed.design)) return false;
        if (Date.now() - lockToastAt > 2000) { lockToastAt = Date.now(); toast(t('design_locked_toast'), 'warning'); }
        return true;
    }
    function blocked() {
        if (lockedNow()) return true;
        if (!isViewOnly(ed.design)) return false;
        if (Date.now() - lockToastAt > 2000) { lockToastAt = Date.now(); toast(t('collab_view_only_toast')); }
        return true;
    }
    const finishEditing = () => { const s = stage(); if (s?.isEditing()) s.stopEditing(); };
    function stageFor(kind) {
        if (!stages[kind]) {
            const host = document.createElement('div');
            host.className = 'ds-stage-host';
            host.dataset.kind = kind;
            byId('designStage').appendChild(host);
            stages[kind] = engineOf({ kind }).createStage(host, {
                t, locale,
                asset: id => ed.design?.assets[id],
                addAsset(value) { const id = 'a' + makeId(15); ed.design.assets[id] = value; return id; },
                readOnly: () => !ed.design || cannotEdit(ed.design),
                drawn: () => window.dispatchEvent(new Event('omni-design-drawn')), // keeps shared selections in place
                commit,
                selectionChanged: () => refresh(),
                viewChanged: updateZoom,
                toolChanged() { updateToolbar(); refresh(); },
                contextMenu: openObjectMenu,
                toast
            });
        }
        return stages[kind];
    }
    const pageText = page => JSON.stringify({ ...page, camera: undefined });
    const snapshot = previous => ({
        active: ed.page.id,
        // Pages that didn't change share the same string, so long undo histories stay small.
        pages: ed.design.pages.map((page, i) => { const text = pageText(page), old = previous?.pages.find(p => p.id === page.id); return old?.text === text ? old : { id: page.id, text }; })
    });
    const sameSnapshot = (a, b) => a.pages.length === b.pages.length && a.pages.every((page, i) => page === b.pages[i]);
    // Records one undo step for whatever changed since the last commit, then saves.
    function commit() {
        if (!ed.design) return;
        const next = snapshot(ed.committed);
        if (ed.committed && sameSnapshot(ed.committed, next)) { ed.committed.active = next.active; refresh(); return; }
        if (ed.committed) ed.undo.push(ed.committed);
        ed.redo = [];
        ed.committed = next;
        touch(ed.design);
        refresh();
        queueThumbnails();
    }
    // Undo only takes back this person's changes. A change that arrives from someone else is kept in both
    // histories as { from, to }, and the steps below it are brought up to date when they are reached.
    const hasSteps = list => list.some(entry => entry.pages);
    function noteShared(list, from, to) {
        if (!hasSteps(list)) return;
        const last = list[list.length - 1];
        if (last.to === from) list[list.length - 1] = { from: last.from, to }; else list.push({ from, to });
    }
    function takeStep(list) {
        const shared = [];
        while (!list[list.length - 1].pages) shared.unshift(list.pop());
        let step = list.pop();
        for (const { from, to } of shared) step = {
            active: step.active,
            pages: window.OmniDesignMerge.mergeList(from.pages, step.pages, to.pages, (before, mine, theirs) => {
                if (!before || mine === before || mine.text === before.text) return theirs;
                if (theirs === before || theirs.text === before.text || theirs.text === mine.text) return mine;
                return { id: mine.id, text: JSON.stringify(window.OmniDesignMerge.mergePage(JSON.parse(before.text), JSON.parse(mine.text), JSON.parse(theirs.text))) };
            })
        };
        if (hasSteps(list)) list.push(...shared); else list.length = 0;
        const now = new Map(ed.committed.pages.map(p => [p.id, p]));
        step.pages = step.pages.map(p => (now.get(p.id)?.text === p.text ? now.get(p.id) : p));
        return step.pages.length ? step : ed.committed;
    }
    function travel(from, to) {
        finishEditing();
        if (!hasSteps(from) || blocked()) return;
        let target;
        // Skip steps that other people's changes left with nothing to do.
        do target = takeStep(from); while (sameSnapshot(target, ed.committed) && hasSteps(from));
        if (sameSnapshot(target, ed.committed)) { refresh(); return; }
        const selected = stage().getSelection();
        to.push(ed.committed);
        const current = new Map(ed.design.pages.map(page => [page.id, page])), known = new Map(ed.committed.pages.map(p => [p.id, p]));
        ed.design.pages = target.pages.map(p => {
            const old = current.get(p.id);
            if (old && known.get(p.id) === p) return old;
            const page = JSON.parse(p.text);
            if (old?.camera && old.kind === page.kind) page.camera = old.camera;
            return page;
        });
        ed.committed = target;
        // Show the page where the change happened.
        const changed = target.pages.find(p => known.get(p.id) !== p);
        showPage(changed?.id || target.active, { selected, keepView: true });
        touch(ed.design);
        queueThumbnails();
    }
    const undo = () => travel(ed.undo, ed.redo), redo = () => travel(ed.redo, ed.undo);
    function showPage(id, { selected, keepView } = {}) {
        finishEditing();
        const before = ed.page;
        ed.page = ed.design.pages.find(page => page.id === id) || ed.design.pages[0];
        ed.design.activePage = ed.page.id;
        const s = stageFor(ed.page.kind);
        for (const [kind, other] of Object.entries(stages)) {
            const on = kind === ed.page.kind;
            byId('designStage').querySelector(`[data-kind="${kind}"]`).hidden = !on;
            other.setActive(on && isActive());
        }
        s.setPage(ed.page);
        s.resize();
        if (selected) { const ids = new Set(s.layers().map(layer => layer.id)); s.select(selected.filter(item => ids.has(item))); } else s.select([]);
        if (!(keepView && before && before.id === ed.page.id && before.kind === ed.page.kind)) { if (isActive()) s.zoomFit(); else ed.needsFit = true; }
        buildToolbar();
        renderPages();
        refresh();
        updateZoom();
    }
    function load(design, keep = false) {
        const session = keep ? null : sessions.get(design);
        const activePage = keep && design.pages.some(p => p.id === ed.page?.id) ? ed.page.id : design.activePage;
        ed.design = design;
        ed.undo = session?.undo || [];
        ed.redo = session?.redo || [];
        ed.page = design.pages.find(p => p.id === activePage) || design.pages[0];
        ed.committed = snapshot(session?.committed);
        // The design changed somewhere else (sync, version restore) while its undo history was parked.
        if (session && !sameSnapshot(session.committed, ed.committed)) { ed.undo = []; ed.redo = []; }
        thumbs.clear();
        $('editableTitle').textContent = design.title;
        updateTitle();
        setStatus();
        showPage(activePage);
        updateLock();
        updatePin();
        queueThumbnails();
    }
    function unload() {
        if (!ed.design) return;
        finishEditing();
        closeShow?.();
        flush();
        sessions.set(ed.design, { undo: ed.undo, redo: ed.redo, committed: ed.committed });
        for (const s of Object.values(stages)) s.setActive(false);
        ed.design = ed.page = ed.committed = null;
        ed.undo = []; ed.redo = [];
    }

    /* ---------------------------------------------------------------- pages */
    function addPage(page) {
        if (blocked()) return;
        finishEditing();
        ed.design.pages.splice(ed.design.pages.indexOf(ed.page) + 1, 0, page);
        showPage(page.id);
        commit();
        byId('designPages').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    function replacePage(page) {
        if (blocked()) return;
        finishEditing();
        page.id = ed.page.id;
        if (ed.page.name) page.name = ed.page.name;
        ed.design.pages[ed.design.pages.indexOf(ed.page)] = page;
        showPage(page.id);
        commit();
    }
    async function placePage(page, { title, description, convert }) {
        if (blocked()) return;
        finishEditing();
        if (!ed.page.objects.length) { replacePage(page); return; }
        const design = ed.design, from = ed.page;
        let useShapes = false;
        const choice = await dialog({
            icon: page.kind === '3d' ? 'deployed_code' : 'draw', title,
            html: `<p>${esc(description)}</p>${convert ? `<label class="mu-check"><input type="checkbox" data-convert checked>${esc(t('design_convert'))}</label>` : ''}`
                + actionsHtml(button('cancel', t('cancel'), 'mu-btn-ghost'), button('replace', t('design_replace_page'), 'mu-btn-danger-outline'), button('new', t('design_new_page'), 'mu-btn-primary')),
            setup(modal, finish) {
                modal.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => { useShapes = !!modal.querySelector('[data-convert]')?.checked; finish(el.dataset.act); }));
            }
        });
        // The design may have been closed or changed while the dialog was open.
        if (!['replace', 'new'].includes(choice) || ed.design !== design || ed.page !== from) return;
        if (useShapes) {
            try { page = createPage('3d', { ...page, objects: await convert() }); }
            catch (error) { console.error(error); toast(t('design_export_failed'), 'error'); return; }
            if (ed.design !== design || ed.page !== from) return;
        }
        if (choice === 'replace') replacePage(page); else addPage(page);
    }
    // The 2D and 3D buttons: an empty page just switches; otherwise ask whether to replace it or add a page.
    async function switchKind(kind) {
        if (!ed.page || ed.page.kind === kind) return;
        const from = ed.page, outlines = kind === '3d' ? from.objects.filter(o => !o.hidden).flatMap(o => E2.outline(o, from)) : [];
        await placePage(createPage(kind), {
            title: t('design_switch_title', { kind: kind.toUpperCase() }),
            description: t('design_switch_desc', { kind: kind.toUpperCase() }),
            convert: outlines.length ? async () => E3.fromOutline(outlines, { pageWidth: from.width, pageHeight: from.height, targetSize: 120, height: 5 }) : null
        });
        updateToolbar();
    }
    const pageLabel = (page, index) => page.name || t('design_page_n', { n: index + 1 });
    async function pageAction(action, page) {
        if (blocked()) return;
        finishEditing();
        const pages = ed.design.pages, index = pages.indexOf(page);
        if (index < 0) return;
        if (action === 'duplicate') { showPage(page.id); const copy = clone(page); copy.id = makeId(12); addPage(copy); return; }
        if (action === 'delete') {
            if (pages.length < 2) { toast(t('design_last_page')); return; }
            pages.splice(index, 1);
            if (page === ed.page) showPage(pages[Math.min(index, pages.length - 1)].id);
        } else if (action === 'rename') {
            const name = await promptText(t('sheets_rename_sheet'), pageLabel(page, index));
            if (!name || !ed.design?.pages.includes(page)) return;
            page.name = name.slice(0, 200);
        } else {
            const to = index + (action === 'before' ? -1 : 1);
            if (to < 0 || to >= pages.length) return;
            pages.splice(index, 1);
            pages.splice(to, 0, page);
        }
        commit();
        renderPages();
    }
    function openPageMenu(page, anchor, point) {
        const index = ed.design.pages.indexOf(page), locked = cannotEdit(ed.design);
        openMenu(anchor, [
            { icon: 'edit', label: t('sheets_rename_sheet'), disabled: locked, action: () => pageAction('rename', page) },
            { icon: 'content_copy', label: t('sheets_duplicate_sheet'), disabled: locked, action: () => pageAction('duplicate', page) },
            { icon: 'arrow_back', label: t('sheets_move_left'), disabled: locked || index === 0, action: () => pageAction('before', page) },
            { icon: 'arrow_forward', label: t('sheets_move_right'), disabled: locked || index === ed.design.pages.length - 1, action: () => pageAction('after', page) },
            { sep: true },
            { icon: 'delete', label: t('delete'), danger: true, disabled: locked || ed.design.pages.length < 2, action: () => pageAction('delete', page) }
        ], point);
    }
    const thumbs = new Map(); // page id -> { text, canvas }
    let thumbTimer = 0, thumbRun = 0;
    function queueThumbnails() { clearTimeout(thumbTimer); thumbTimer = setTimeout(drawThumbnails, 350); }
    async function drawThumbnails() {
        const run = ++thumbRun, design = ed.design;
        if (!design) return;
        for (const page of [...design.pages]) {
            const text = pageText(page);
            if (thumbs.get(page.id)?.text !== text) {
                try {
                    const canvas = await engineOf(page).thumbnail(page, design.assets, 192, 128);
                    if (run !== thumbRun || design !== ed.design) return;
                    thumbs.set(page.id, { text, canvas });
                } catch (error) { console.warn('Design: thumbnail failed', error); }
            }
            placeThumbnail(page.id);
        }
    }
    function placeThumbnail(id) {
        const slot = byId('designPages').querySelector(`[data-page="${CSS.escape(id)}"] .ds-page-thumb`), canvas = thumbs.get(id)?.canvas;
        if (slot && canvas && slot.firstChild !== canvas) slot.replaceChildren(canvas);
    }
    function renderPages() {
        const list = byId('designPages'), focused = document.activeElement?.closest?.('[data-page]')?.dataset.page;
        list.replaceChildren(...ed.design.pages.map((page, index) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ds-page';
            b.dataset.page = page.id;
            b.setAttribute('aria-current', String(page === ed.page));
            b.innerHTML = '<span class="ds-page-thumb" aria-hidden="true"></span><span class="ds-page-name"></span>';
            b.querySelector('.ds-page-name').textContent = pageLabel(page, index);
            b.setAttribute('aria-label', pageLabel(page, index) + ', ' + page.kind.toUpperCase());
            b.addEventListener('click', () => { if (page !== ed.page) showPage(page.id); });
            b.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); openPageMenu(page, null, { x: event.clientX, y: event.clientY }); });
            return b;
        }));
        ed.design.pages.forEach(page => placeThumbnail(page.id));
        if (focused) list.querySelector(`[data-page="${CSS.escape(focused)}"]`)?.focus();
    }

    /* ================================================================ toolbar */
    const toolbar = byId('designToolbar');
    let tools = [];     // [{ el, active?(), disabled?() }]
    let toolbarKind = '';
    // Inserts with their own toolbar button; every other one is in the Shapes / Objects menu.
    const DIRECT = {
        '2d': ['heading', 'body', 'rect', 'ellipse', 'line', 'arrow', 'sticky', 'icon', 'table', 'bar-chart', 'qr'],
        '3d': ['box', 'sphere', 'cylinder', 'cone', 'torus', 'text']
    };
    function item({ id, icon, label, action, active, disabled, popup }) {
        const el = document.createElement('div');
        el.className = 'toolbar-item';
        el.id = 'dsTool' + id;
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', label);
        el.setAttribute('data-tooltip', label);
        if (popup) { el.setAttribute('aria-haspopup', popup); el.setAttribute('aria-expanded', 'false'); }
        el.innerHTML = `<icon aria-hidden="true">${esc(icon)}</icon>`;
        el.addEventListener('click', () => { if (!disabled?.()) action(el); });
        tools.push({ el, active, disabled });
        return el;
    }
    const insert = (id, props) => { if (blocked()) return; finishEditing(); stage().insert(id, props); if (ed.page.kind === '3d' && ed.page.objects.length === 1) stage().setZoom(Math.max(stage().getZoom(), 1.6)); byId('designStage').focus({ preventScroll: true }); };
    function buildToolbar() {
        if (!ed.page) return;
        const kind = ed.page.kind, engine = engineOf(ed.page), locked = () => cannotEdit(ed.design);
        if (toolbarKind === kind + currentLang() && tools.length) { updateToolbar(); return; }
        toolbarKind = kind + currentLang();
        tools = [];
        const divider = () => document.createElement('vl');
        const switcher = document.createElement('div');
        switcher.className = 'mu-segmented ds-kind';
        switcher.setAttribute('role', 'group');
        switcher.setAttribute('aria-label', '2D / 3D');
        for (const value of ['2d', '3d']) {
            const b = document.createElement('button');
            b.type = 'button';
            b.id = 'dsKind' + value.toUpperCase();
            b.setAttribute('aria-pressed', String(value === kind));
            b.innerHTML = `<icon aria-hidden="true">${value === '2d' ? 'draw' : 'deployed_code'}</icon><span>${value.toUpperCase()}</span>`;
            b.addEventListener('click', () => { switchKind(value); updateToolbar(); setTimeout(updateToolbar); });
            switcher.appendChild(b);
        }
        const inserts = new Map(engine.INSERTS.map(entry => [entry.id, entry]));
        const direct = DIRECT[kind].filter(id => inserts.has(id)), rest = engine.INSERTS.filter(entry => !direct.includes(entry.id));
        const many = () => stage().getSelection().length < 1 || locked();
        const nodes = [
            switcher, divider(),
            ...stage().TOOLS.map(tool => item({ id: 'Mode' + tool.id, icon: tool.icon, label: t(tool.labelKey), action: () => stage().setTool(tool.id), active: () => stage().getTool() === tool.id, disabled: () => locked() && !['select', 'pan'].includes(tool.id) })),
            divider(),
            ...direct.map(id => item({ id: 'Insert' + id, icon: inserts.get(id).icon, label: t(inserts.get(id).labelKey), disabled: locked, popup: id === 'icon' ? 'dialog' : undefined, action: () => (id === 'icon' ? pickIcon() : insert(id)) })),
            item({ id: 'Shapes', icon: 'category', label: t('design_shapes'), popup: 'menu', disabled: locked, action: anchor => openInsertMenu(anchor, rest) }),
            kind === '2d'
                ? item({ id: 'Image', icon: 'add_photo_alternate', label: t('insert_image'), disabled: locked, action: () => pickFile('image') })
                : item({ id: 'Image', icon: 'add_photo_alternate', label: t('design_image_3d'), popup: 'dialog', disabled: locked, action: () => pickFile('image') }),
            kind === '3d' && item({ id: 'Model', icon: 'upload_file', label: t('design_import_model'), disabled: locked, action: () => pickFile('model') }),
            item({ id: 'Templates', icon: 'browse', label: t('templates'), popup: 'dialog', disabled: locked, action: openTemplates }),
            divider(),
            item({ id: 'Arrange', icon: 'align_horizontal_left', label: t('design_arrange_menu'), popup: 'menu', disabled: kind === '3d' ? () => locked() || !ed.page.objects.length : many, action: anchor => openMenu(anchor, arrangeItems()) }),
            item({ id: 'Group', icon: 'group_work', label: t('design_group'), disabled: () => locked() || !stage().canGroup(), action: () => stage().group() }),
            item({ id: 'Ungroup', icon: 'workspaces', label: t('design_ungroup'), disabled: () => locked() || !stage().canUngroup(), action: () => stage().ungroup() }),
            item({ id: 'Duplicate', icon: 'content_copy', label: t('sheets_duplicate_sheet'), disabled: many, action: () => stage().duplicateSelection() }),
            item({ id: 'Delete', icon: 'delete', label: t('delete'), disabled: many, action: () => stage().deleteSelection() }),
            divider(),
            item({ id: 'Undo', icon: 'undo', label: t('Undo'), disabled: () => locked() || !hasSteps(ed.undo), action: undo }),
            item({ id: 'Redo', icon: 'redo', label: t('Redo'), disabled: () => locked() || !hasSteps(ed.redo), action: redo }),
            divider(),
            item({ id: 'Show', icon: 'slideshow', label: t('design_show'), popup: 'dialog', disabled: () => isHidden(ed.design), action: () => openShow(ed.page) }),
            item({ id: 'Export', icon: 'download', label: t('design_export'), popup: 'dialog', disabled: locked, action: openExport }),
            item({ id: 'Panel', icon: 'tune', label: t('design_properties'), active: () => panelOpen, action: () => setPanel(!panelOpen) })
        ];
        toolbar.replaceChildren(...nodes.filter(Boolean));
        updateToolbar();
    }
    function updateToolbar() {
        if (!ed.page || !stage()) return;
        for (const kind of ['2D', '3D']) byId('dsKind' + kind)?.setAttribute('aria-pressed', String(ed.page.kind.toUpperCase() === kind));
        for (const { el, active, disabled } of tools) {
            const off = !!disabled?.(), on = !!active?.();
            el.setAttribute('aria-disabled', String(off));
            el.classList.toggle('active', on);
            if (active) el.setAttribute('aria-pressed', String(on));
        }
    }
    toolbar.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.toolbar-item')) { event.preventDefault(); event.stopPropagation(); event.target.click(); }
    });
    function openInsertMenu(anchor, entries) {
        const items = [];
        let group = null;
        for (const entry of entries) {
            if (entry.group && entry.group !== group) { group = entry.group; items.push({ heading: t(group) }); }
            items.push({ icon: entry.icon, label: t(entry.labelKey), action: () => (entry.id === 'icon' ? pickIcon() : insert(entry.id)) });
        }
        openMenu(anchor, items, { grid: true });
    }
    function arrangeItems() {
        const s = stage(), count = s.getSelection().length, few = count < 3, solid = ed.page.kind === '3d';
        const align = (how, icon, label) => ({ icon, label: t(label), disabled: solid && count < 2, action: () => s.align(how) });
        return [
            align('left', 'align_horizontal_left', 'Align Left'), align('center', 'align_horizontal_center', 'Align Center'), align('right', 'align_horizontal_right', 'Align Right'),
            align('top', 'align_vertical_top', 'sheets_align_top'), align('middle', 'align_vertical_center', 'sheets_align_middle'), align('bottom', 'align_vertical_bottom', 'sheets_align_bottom'),
            { sep: true },
            { icon: 'horizontal_distribute', label: t('design_space_across'), disabled: few, action: () => s.distribute('x') },
            { icon: 'vertical_distribute', label: t('design_space_down'), disabled: few, action: () => s.distribute('y') },
            { sep: true },
            ...(solid ? [{ icon: 'grid_view', label: t('design_arrange'), action: () => s.runAction('arrange') }] : orderItems())
        ];
    }
    const orderItems = () => [['front', 'flip_to_front', 'design_to_front'], ['forward', 'arrow_upward', 'design_forward'], ['backward', 'arrow_downward', 'design_backward'], ['back', 'flip_to_back', 'design_to_back']]
        .map(([how, icon, label]) => ({ icon, label: t(label), action: () => stage().order(how) }));

    /* ---------------------------------------------------------------- object menu, clipboard, files */
    let clip = null; // { kind, objects, assets }
    const CLIP_TYPE = 'application/x-munetios-design';
    function copyObjects() {
        const objects = stage().copySelection();
        if (!objects.length) return null;
        const text = JSON.stringify(objects);
        clip = { kind: ed.page.kind, objects, assets: Object.fromEntries(Object.entries(ed.design.assets).filter(([id]) => text.includes(id))) };
        return clip;
    }
    function pasteObjects(data) {
        if (!data || !Array.isArray(data.objects) || blocked()) return false;
        if (data.kind !== ed.page.kind) return false;
        const safe = engineOf(ed.page).normalizePage({ ...clone(engineOf(ed.page).createPage({})), kind: ed.page.kind, objects: clone(data.objects) });
        if (isRecord(data.assets)) for (const [id, value] of Object.entries(data.assets)) if (/^[A-Za-z0-9_-]{1,64}$/.test(id) && typeof value === 'string') ed.design.assets[id] ??= value;
        if (safe.objects.length) stage().addObjects(safe.objects);
        return true;
    }
    function openObjectMenu(x, y) {
        const s = stage(), any = s.getSelection().length > 0, locked = cannotEdit(ed.design), off = locked || !any;
        openMenu(null, [
            { icon: 'content_cut', label: t('ctx_cut'), hint: 'Ctrl+X', disabled: off, action: () => { copyObjects(); s.deleteSelection(); } },
            { icon: 'content_copy', label: t('ctx_copy'), hint: 'Ctrl+C', disabled: !any, action: copyObjects },
            { icon: 'content_paste', label: t('ctx_paste'), hint: 'Ctrl+V', disabled: locked || clip?.kind !== ed.page.kind, action: () => pasteObjects(clip) },
            { icon: 'control_point_duplicate', label: t('sheets_duplicate_sheet'), hint: 'Ctrl+D', disabled: off, action: () => s.duplicateSelection() },
            ...(any && !locked ? [{ sep: true }, ...s.actions().map(a => ({ icon: a.icon, label: t(a.labelKey), disabled: a.disabled, action: () => s.runAction(a.id) }))] : []),
            ...(any && !locked && ed.page.kind === '2d' ? [{ sep: true }, ...orderItems()] : []),
            { sep: true },
            { icon: 'group_work', label: t('design_group'), hint: 'Ctrl+G', disabled: locked || !s.canGroup(), action: () => s.group() },
            { icon: 'workspaces', label: t('design_ungroup'), disabled: locked || !s.canUngroup(), action: () => s.ungroup() },
            { icon: 'select_all', label: t('ctx_select_all'), hint: 'Ctrl+A', action: () => s.selectAll() },
            any && window.OmniCollab && { icon: 'add_comment', label: t('comment_add'), hint: 'Ctrl+Alt+M', action: () => window.OmniCollab.openComments('design', { compose: true }) },
            { sep: true },
            { icon: 'delete', label: t('delete'), danger: true, disabled: off, action: () => s.deleteSelection() }
        ], { x, y });
    }
    const readDataUrl = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
    const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/, MODEL_NAME = /\.(obj|stl)$/i;
    async function addImage(file) {
        if (blocked()) return;
        const design = ed.design, page = ed.page;
        const src = await readDataUrl(file);
        const image = new Image();
        image.src = src;
        await image.decode();
        if (ed.design !== design || ed.page !== page) return;
        const asset = 'a' + makeId(15);
        design.assets[asset] = src;
        // SVG files without a size report 0.
        stage().insert('image', { asset, naturalWidth: image.naturalWidth || 300, naturalHeight: image.naturalHeight || 300 });
    }
    async function addModel(file) {
        if (blocked()) return;
        const design = ed.design, page = ed.page;
        const model = E3.importModel(file.name, await file.arrayBuffer());
        if (ed.design !== design || ed.page !== page) return;
        const asset = 'a' + makeId(15);
        design.assets[asset] = model.assetString;
        stage().insert('mesh', { asset, name: file.name.replace(/\.[^.]+$/, ''), w: model.size.w, d: model.size.d, h: model.size.h });
    }
    // 3D pages: turns a picture into a solid object, with a live preview. Everything happens on this device.
    async function imageToObject(file) {
        if (blocked()) return;
        const design = ed.design, page = ed.page, source = new Image(), url = URL.createObjectURL(file), pictures = {};
        try { source.src = url; await source.decode(); } finally { URL.revokeObjectURL(url); }
        const picture = style => {
            const side = E3.pictureLongSide(style);
            if (!pictures[side]) {
                const w = source.naturalWidth || 300, h = source.naturalHeight || 300, k = side / Math.max(w, h), canvas = document.createElement('canvas');
                canvas.width = Math.max(2, Math.round(w * k));
                canvas.height = Math.max(2, Math.round(h * k));
                const g = canvas.getContext('2d', { willReadFrequently: true });
                g.imageSmoothingQuality = 'high';
                g.drawImage(source, 0, 0, canvas.width, canvas.height);
                pictures[side] = g.getImageData(0, 0, canvas.width, canvas.height);
            }
            return pictures[side];
        };
        const info = E3.pictureInfo(picture('cutout')), options = { style: info.suggested, size: 80, height: 4, colors: 4, background: 20, invert: false };
        let result = null, timer = 0, run = 0;
        const act = await dialog({
            icon: 'view_in_ar', title: t('design_image_3d'), wide: true,
            html: `<div class="ds-convert"><div class="ds-convert-view" role="status"></div><div class="ds-convert-side"><div class="ds-formats" role="radiogroup" aria-label="${esc(t('design_style'))}">${[['cutout', 'design_cutout'], ['layers', 'design_color_layers'], ['relief', 'design_relief']].map(([id, key]) => `<button type="button" class="mu-chip" role="radio" data-style="${id}">${esc(t(key))}</button>`).join('')}</div><div class="ds-fields"></div></div></div>`
                + actionsHtml(button('cancel', t('cancel'), 'mu-btn-ghost'), button('add', t('design_add_object'), 'mu-btn-primary', 'add')),
            setup(modal, finish) {
                const view = modal.querySelector('.ds-convert-view'), box = modal.querySelector('.ds-fields'), add = modal.querySelector('[data-act="add"]');
                const convert = () => {
                    clearTimeout(timer);
                    const mine = ++run;
                    add.disabled = true;
                    timer = setTimeout(async () => {
                        result = null;
                        try {
                            const made = E3.fromImage(picture(options.style), options);
                            const canvas = await E3.thumbnail(createPage('3d', { objects: clone(made.objects) }), { picture: made.assetString }, 720, 540);
                            if (mine !== run || !modal.isConnected) return;
                            result = made;
                            canvas.setAttribute('aria-hidden', 'true');
                            view.replaceChildren(canvas);
                            add.disabled = false;
                        } catch (error) {
                            if (mine !== run || !modal.isConnected) return;
                            if (!error?.key) console.error('Design: image conversion failed', error);
                            view.textContent = t(error?.key || 'failed_import_file');
                        }
                    }, 150);
                };
                const show = () => {
                    modal.querySelectorAll('[data-style]').forEach(b => { const on = b.dataset.style === options.style; b.setAttribute('aria-checked', String(on)); b.classList.toggle('active', on); b.tabIndex = on ? 0 : -1; });
                    const list = [
                        { key: 'size', labelKey: 'design_size', type: 'number', min: 1, max: 1000, step: 5, unit: 'mm' },
                        { key: 'height', labelKey: 'design_height', type: 'number', min: 0.8, max: 1000, step: 1, unit: 'mm' },
                        ...(options.style === 'layers' ? [{ key: 'colors', labelKey: 'design_colors', type: 'number', min: 2, max: 32, step: 1 }] : []),
                        ...(options.style !== 'relief' && !info.transparent ? [{ key: 'background', labelKey: 'design_remove_background', type: 'range', min: 2, max: 100, step: 1, unit: '%' }] : []),
                        { key: 'invert', labelKey: 'design_invert', type: 'toggle' }
                    ];
                    box.replaceChildren(...list.map(d => {
                        const field = FIELDS[d.type]({ ...d, value: options[d.key], set(key, value) { options[key] = value; if (d.type === 'number') field.update({ ...d, value }); convert(); } });
                        field.update({ ...d, value: options[d.key] });
                        return field.el;
                    }));
                    convert();
                };
                const styles = [...modal.querySelectorAll('[data-style]')], choose = b => { options.style = b.dataset.style; show(); };
                styles.forEach((b, i) => {
                    b.addEventListener('click', () => choose(b));
                    b.addEventListener('keydown', event => { const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]; if (!move) return; event.preventDefault(); const next = styles[(i + move + styles.length) % styles.length]; choose(next); next.focus(); });
                });
                modal.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => finish(b.dataset.act)));
                show();
            }
        });
        clearTimeout(timer);
        run++;
        if (act !== 'add' || !result || ed.design !== design || ed.page !== page || blocked()) return;
        const objects = clone(result.objects), name = file.name.replace(/\.[^.]+$/, '');
        if (result.assetString) { const asset = 'a' + makeId(15); design.assets[asset] = result.assetString; objects[0].asset = asset; }
        objects[0].name = name;
        stage().addObjects(objects);
    }
    async function addFiles(files) {
        for (const file of files) {
            try {
                if (ed.page.kind === '2d' && IMAGE_TYPE.test(file.type)) await addImage(file);
                else if (ed.page.kind === '3d' && IMAGE_TYPE.test(file.type)) await imageToObject(file);
                else if (ed.page.kind === '3d' && MODEL_NAME.test(file.name)) await addModel(file);
                else if (/\.mdesign$/i.test(file.name)) { await importFile(file); return; }
                else toast(t('failed_import_file'), 'error');
            } catch (error) { console.warn('Design: import failed', error); toast(error?.key ? t(error.key) : t('failed_import_file'), 'error'); }
        }
    }
    function pickFile(what) {
        if (blocked()) return;
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = what === 'image' ? 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml' : '.obj,.stl';
        input.addEventListener('change', () => addFiles([...input.files]));
        input.click();
    }
    // Inserts the chosen icon, or passes its name to use(name).
    async function pickIcon(use) {
        if (blocked()) return;
        let icons;
        try { icons = await window.OmniIconPicker.load(); } catch { toast(t('failed_import_file'), 'error'); return; }
        const glyph = await dialog({
            icon: 'interests', title: t('insert_icon'), wide: true,
            html: `<input class="mu-input" type="search" placeholder="${esc(t('icon_search_placeholder'))}" aria-label="${esc(t('icon_search_placeholder'))}" autocomplete="off"><div class="ds-icon-grid mu-scroll" role="group" aria-label="${esc(t('insert_icon'))}"></div>`,
            setup(modal, finish) {
                const grid = modal.querySelector('.ds-icon-grid'), input = modal.querySelector('input');
                let matches = icons, shown = 0;
                const more = () => {
                    const batch = document.createDocumentFragment();
                    for (const entry of matches.slice(shown, shown + 180)) {
                        const b = document.createElement('button'), name = entry.name.replace(/_/g, ' ');
                        b.type = 'button';
                        b.className = 'mu-icon-btn';
                        b.setAttribute('aria-label', name);
                        b.setAttribute('data-tooltip', name);
                        b.innerHTML = `<span class="mu-icon" aria-hidden="true">${esc(entry.name)}</span>`;
                        b.addEventListener('click', () => finish(entry.name));
                        batch.appendChild(b);
                    }
                    shown += 180;
                    grid.appendChild(batch);
                };
                const search = () => {
                    const words = input.value.toLowerCase().trim().split(/[\s_]+/).filter(Boolean);
                    matches = icons.filter(entry => words.every(word => entry.search.includes(word)));
                    shown = 0;
                    grid.replaceChildren();
                    grid.scrollTop = 0;
                    if (matches.length) more();
                    else { const p = document.createElement('p'); p.className = 'mu-muted'; p.textContent = t('icon_no_results', { query: input.value.trim() }); grid.appendChild(p); }
                };
                grid.addEventListener('scroll', () => { if (shown < matches.length && grid.scrollTop + grid.clientHeight > grid.scrollHeight - 300) more(); }, { passive: true });
                input.addEventListener('input', search);
                search();
                setTimeout(() => input.focus(), 40);
            }
        });
        if (glyph && use) use(glyph);
        else if (glyph && ed.page?.kind === '2d') insert('icon', { glyph });
    }

    /* ================================================================ right panel: Properties and Layers */
    const panel = byId('designPanel'), panelBody = byId('designPanelBody');
    let panelTab = 'properties', panelOpen = false, panelSignature = '';
    const narrow = () => byId('designWorkspace').classList.contains('is-narrow');
    function setPanel(open) {
        panelOpen = open;
        panel.hidden = !open;
        if (!narrow()) store.set('omniwrite-design-panel', open ? 'open' : 'closed');
        panelSignature = '';
        updateToolbar();
        if (open) renderPanel();
        layout();
    }
    function setTab(tab) {
        panelTab = tab;
        panelSignature = '';
        for (const [name, id] of [['properties', 'dsTabProperties'], ['layers', 'dsTabLayers']]) {
            const el = byId(id);
            el.setAttribute('aria-selected', String(name === tab));
            el.tabIndex = name === tab ? 0 : -1;
        }
        panelBody.setAttribute('aria-labelledby', tab === 'layers' ? 'dsTabLayers' : 'dsTabProperties');
        renderPanel();
    }
    let refreshFrame = 0;
    function refresh() {
        if (refreshFrame) return;
        refreshFrame = requestAnimationFrame(() => { refreshFrame = 0; if (!ed.page) return; updateToolbar(); renderPanel(); renderQuick(); if (fontPickerOpen()) updateFontPicker(); $('editableTitle').contentEditable = String(!isViewOnly(ed.design)); });
    }
    function renderPanel() {
        if (!panelOpen || !ed.page || !stage()) return;
        if (panelTab === 'layers') renderLayers(); else renderProperties();
    }
    const icon = name => `<span class="mu-icon" aria-hidden="true">${esc(name)}</span>`;
    const roundTo = (value, step) => { const digits = (String(step || 1).split('.')[1] || '').length; return Number(Number(value).toFixed(Math.max(digits, 2))); };
    const shownNumber = value => (value === undefined || value === null || !Number.isFinite(Number(value)) ? '' : String(roundTo(value, 0.01)));
    function setProp(key, value, live = false) {
        const s = stage();
        if (!s) return;
        if (blocked()) { refreshHard(); return; }
        s.setProperty(key, value, { live });
        if (live) refresh();
    }
    const refreshHard = () => { panelSignature = ''; refresh(); };
    const optionText = option => (option.labelKey ? t(option.labelKey) : option.label ?? String(option.value));
    // Each builder returns { el, update(descriptor) }; update never touches a control the person is using.
    const FIELDS = {
        number(d) {
            const el = document.createElement('div');
            el.className = 'mu-field';
            const label = t(d.labelKey) + (d.unit ? ` (${d.unit})` : '');
            el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(label)}</span><div class="mu-stepper ds-stepper"><button type="button" class="mu-icon-btn" data-ds-step="-1" aria-label="${esc(label)} −">${icon('remove')}</button><input type="number" step="any" inputmode="decimal" aria-label="${esc(label)}"><button type="button" class="mu-icon-btn" data-ds-step="1" aria-label="${esc(label)} +">${icon('add')}</button></div>`;
            const input = el.querySelector('input');
            let current = d;
            const apply = value => {
                if (!Number.isFinite(value)) { input.value = shownNumber(current.value); return; }
                const next = roundTo(clamp(value, current.min ?? -Infinity, current.max ?? Infinity), current.step);
                input.value = shownNumber(next);
                if (next !== current.value) (d.set || setProp)(d.key, next);
            };
            input.addEventListener('change', () => apply(input.value.trim() === '' ? NaN : Number(input.value)));
            input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); input.blur(); } });
            el.querySelectorAll('[data-ds-step]').forEach(b => b.addEventListener('click', () => apply((Number(input.value) || 0) + Number(b.dataset.dsStep) * (current.step || 1))));
            return { el, update(next) { current = next; if (document.activeElement !== input) input.value = shownNumber(next.value); } };
        },
        range(d) {
            const el = document.createElement('label');
            el.className = 'mu-slider ds-wide';
            el.innerHTML = `<span class="mu-slider-head"><span class="mu-field-label">${esc(t(d.labelKey))}</span><span class="mu-slider-value"></span></span><input type="range" class="mu-range">`;
            const input = el.querySelector('input'), value = el.querySelector('.mu-slider-value');
            const paint = v => { value.textContent = v === undefined ? '' : num(v) + (d.unit || ''); input.style.setProperty('--mu-fill', ((Number(input.value) - Number(input.min)) / ((Number(input.max) - Number(input.min)) || 1)) * 100 + '%'); };
            let dragging = false;
            input.addEventListener('input', () => { dragging = true; paint(Number(input.value)); (d.set || setProp)(d.key, Number(input.value), true); });
            input.addEventListener('change', () => { dragging = false; (d.set || setProp)(d.key, Number(input.value)); });
            return { el, update(next) { if (dragging) return; input.min = next.min ?? 0; input.max = next.max ?? 100; input.step = next.step ?? 1; input.value = next.value ?? next.min ?? 0; paint(next.value); } };
        },
        color(d) {
            const el = document.createElement('div');
            el.className = 'mu-field ds-wide';
            const label = t(d.labelKey);
            el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(label)}</span><div class="ds-color"><button type="button" class="mu-picker-field" aria-haspopup="dialog"><span class="mu-picker-swatch" aria-hidden="true"></span><span class="mu-picker-value"></span></button>${d.allowNone ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-none aria-label="${esc(label + ': ' + t('design_none'))}" data-tooltip="${esc(t('design_none'))}">${icon('format_color_reset')}</button>` : ''}</div>`;
            const field = el.querySelector('.mu-picker-field');
            let value = d.value;
            field.addEventListener('click', () => {
                if (blocked()) return;
                UI().pickColor({
                    anchor: field, value: /^#/.test(value || '') ? value : '', locale: locale(),
                    labels: { done: t('sheets_done'), cancel: t('cancel'), color: label, hex: t('sheets_hex_color'), hue: t('sheets_hue'), area: t('sheets_color_area'), eyedropper: t('sheets_eyedropper') },
                    onPick: hex => { if (hex) (d.set || setProp)(d.key, hex); }
                });
            });
            el.querySelector('[data-none]')?.addEventListener('click', () => (d.set || setProp)(d.key, 'none'));
            return {
                el, update(next) {
                    value = next.value;
                    const solid = /^#[0-9a-f]{6}$/i.test(value || '');
                    field.querySelector('.mu-picker-swatch').style.background = solid ? value : 'transparent';
                    field.querySelector('.mu-picker-value').textContent = solid ? value.toUpperCase() : value === undefined ? '' : t('design_none');
                    field.setAttribute('aria-label', label + (solid ? ' ' + value : ''));
                }
            };
        },
        select(d) {
            if (d.key === 'font') return FIELDS.font(d);
            const el = document.createElement('div');
            el.className = 'mu-field ds-wide';
            el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(t(d.labelKey))}</span><select class="mu-select" data-native-select aria-label="${esc(t(d.labelKey))}">${d.value === undefined ? '<option value=""></option>' : ''}${d.options.map((o, i) => `<option value="${i}">${esc(optionText(o))}</option>`).join('')}</select>`;
            const select = el.querySelector('select');
            select.addEventListener('change', () => { const option = d.options[Number(select.value)]; if (select.value !== '' && option) (d.set || setProp)(d.key, option.value); });
            return {
                el, update(next) {
                    const index = next.options.findIndex(o => o.value === next.value), value = index < 0 ? '' : String(index);
                    if (select.value !== value) { select.value = value; UI().refreshSelect?.(select); }
                }
            };
        },
        segmented(d) {
            const el = document.createElement('div');
            el.className = 'mu-field ds-wide';
            el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(t(d.labelKey))}</span><div class="ds-segmented" role="group" aria-label="${esc(t(d.labelKey))}">${d.options.map((o, i) => `<button type="button" class="mu-icon-btn" data-i="${i}" aria-label="${esc(optionText(o))}" data-tooltip="${esc(optionText(o))}">${icon(o.icon)}</button>`).join('')}</div>`;
            el.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => (d.set || setProp)(d.key, d.options[b.dataset.i].value)));
            return { el, update(next) { el.querySelectorAll('[data-i]').forEach(b => b.setAttribute('aria-pressed', String(next.options[b.dataset.i].value === next.value))); } };
        },
        toggle(d) {
            const el = document.createElement('label');
            el.className = 'mu-switch ds-switch ds-wide';
            el.innerHTML = `<span>${esc(t(d.labelKey))}</span><input type="checkbox" role="switch"><span class="mu-switch-track" aria-hidden="true"></span>`;
            const input = el.querySelector('input');
            input.addEventListener('change', () => (d.set || setProp)(d.key, input.checked));
            return { el, update(next) { input.checked = !!next.value; } };
        },
        text(d) {
            if (d.key === 'glyph') return FIELDS.glyph(d);
            const el = document.createElement('label');
            el.className = 'mu-field ds-wide';
            el.innerHTML = `<span class="mu-field-label">${esc(t(d.labelKey))}</span>${d.multiline ? '<textarea class="mu-textarea" rows="4"></textarea>' : '<input class="mu-input" type="text" autocomplete="off">'}`;
            const input = el.querySelector('input, textarea');
            input.addEventListener('input', () => (d.set || setProp)(d.key, input.value, true));
            input.addEventListener('change', () => (d.set || setProp)(d.key, input.value));
            return { el, update(next) { if (document.activeElement !== input) input.value = next.value ?? ''; } };
        }
    };
    FIELDS.glyph = d => {
        const el = document.createElement('div');
        el.className = 'mu-field ds-wide';
        el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(t(d.labelKey))}</span><button type="button" class="mu-picker-field" aria-haspopup="dialog"><span class="mu-icon" aria-hidden="true"></span><span class="mu-picker-value"></span></button>`;
        const field = el.querySelector('button');
        field.addEventListener('click', () => { const s = stage(), ids = s.getSelection().join(); pickIcon(name => { if (stage() === s && s.getSelection().join() === ids) (d.set || setProp)(d.key, name); }); });
        return {
            el, update(next) {
                const name = String(next.value || '').replace(/_/g, ' ');
                field.firstChild.textContent = next.value || 'interests';
                field.lastChild.textContent = name;
                field.setAttribute('aria-label', t(d.labelKey) + ' ' + name);
            }
        };
    };
    /* Font: OmniWrite's font picker (search, pins, Add, Upload, and Detect installed fonts). Its right
       pane shows the text settings Design has, for the selected objects. */
    const SYSTEM_FONTS = [['Arial', 'Arial, sans-serif'], ['Comic Sans MS', "'Comic Sans MS', cursive"], ['Courier New', "'Courier New', monospace"], ['Georgia', 'Georgia, serif'], ['Google Sans Code', "'Google Sans Code', monospace"], ['Impact', 'Impact, sans-serif'], ['Times New Roman', "'Times New Roman', serif"], ['Verdana', 'Verdana, sans-serif']];
    const UI_FONT = "'Munetios UI v4 Font', sans-serif";
    const familyOf = value => String(value || '').split(',')[0].replace(/['"]/g, '').trim();
    const PICKER_FIELDS = ['fontSize', 'weight', 'italic', 'align', 'lineHeight', 'letterSpacing'];
    function fontPickerOpen() { return !!fontPicker && fontPicker.style.display === 'block'; }
    const fontProps = () => (stage() && ed.page ? stage().getProperties() : []);
    function closeFontPicker(returnFocus) {
        if (!fontPickerOpen()) return;
        fontPicker.style.display = 'none';
        fontPicker.setAttribute('aria-hidden', 'true');
        const field = panelBody.querySelector('[data-prop="font"] .mu-picker-field');
        field?.setAttribute('aria-expanded', 'false');
        if (returnFocus) field?.focus({ preventScroll: true });
    }
    function placeFontPicker(anchor) {
        const r = anchor.getBoundingClientRect(), w = fontPicker.offsetWidth, h = fontPicker.offsetHeight;
        const top = r.bottom + 8 + h <= innerHeight - 8 ? r.bottom + 8 : r.top - 8 - h >= 8 ? r.top - 8 - h : innerHeight - h - 8;
        fontPicker.style.left = clamp(document.documentElement.dir === 'rtl' ? r.left : r.right - w, 8, Math.max(8, innerWidth - w - 8)) + 'px';
        fontPicker.style.top = Math.max(8, top) + 'px';
    }
    function updateFontPreview(all) {
        const preview = fontPicker.querySelector('.omni-fs-preview'), value = key => all.find(d => d.key === key)?.value;
        if (!preview) return;
        preview.style.fontFamily = value('font') || '';
        preview.style.setProperty('font-weight', String(value('weight') || 400), 'important');
        preview.style.fontStyle = value('italic') ? 'italic' : '';
    }
    function renderFontSettings(host, font, label) {
        const all = fontProps(), shown = PICKER_FIELDS.map(key => all.find(d => d.key === key)).filter(Boolean);
        host.innerHTML = `<div class="omni-fs-head"><div class="omni-fs-heading"><div class="omni-fs-title">${esc(t('font_settings'))}</div><div class="omni-fs-font">${esc(label || familyOf(font))}</div></div>
            <button type="button" class="omni-fs-reset"><icon aria-hidden="true">restart_alt</icon><span>${esc(t('font_settings_reset'))}</span></button></div>
            <div class="omni-fs-preview" data-omni-no-translate>${esc(t('font_preview_text'))} 0123</div><div class="ds-fields"></div>`;
        const grid = host.querySelector('.ds-fields');
        fontPicker._fields = new Map(shown.map(d => {
            // Weight is a row of buttons, because a list would open behind the picker.
            const field = d.key === 'weight' ? FIELDS.weights(d) : FIELDS[d.type](d);
            field.el.dataset.fontProp = d.key;
            grid.appendChild(field.el);
            return [d.key, field];
        }));
        host.querySelector('.omni-fs-reset').addEventListener('click', () => {
            if (blocked()) return;
            for (const [key, value] of [['weight', 400], ['italic', false], ['lineHeight', 1.25], ['letterSpacing', 0]]) if (fontProps().some(d => d.key === key && d.value !== value)) setProp(key, value);
            refresh();
        });
        updateFontPicker(all);
    }
    function updateFontPicker(all = fontProps()) {
        const font = all.find(d => d.key === 'font');
        if (!font || cannotEdit(ed.design)) { closeFontPicker(); return; }
        for (const d of all) fontPicker._fields?.get(d.key)?.update(d);
        updateFontPreview(all);
    }
    function openFontPicker(anchor) {
        if (fontPickerOpen()) { closeFontPicker(); return; }
        if (blocked()) return;
        closeMenu();
        UI().closePicker?.();
        if (!fontPicker) {
            fontPicker = document.createElement('div');
            fontPicker.id = 'designFontPicker';
            fontPicker.className = 'dropdown-wrapper liquid-glass omni-design';
            fontPicker.dataset.fontScope = 'external';
            fontPicker.setAttribute('data-omni-keep-dom', '');
            fontPicker.style.display = 'none';
            fontPicker._extraFonts = SYSTEM_FONTS.map(([name, value]) => ({ name, value }));
            fontPicker._fontContext = () => ({ font: fontProps().find(d => d.key === 'font')?.value || UI_FONT });
            fontPicker._renderSettings = renderFontSettings;
            document.body.appendChild(fontPicker);
            const choose = row => {
                const font = row.getAttribute('data-font');
                setProp('font', familyOf(font) === familyOf(UI_FONT) ? UI_FONT : font);
                refresh();
            };
            fontPicker.addEventListener('mousedown', event => {
                const row = event.target.closest('.omni-font-option[data-font]');
                if (!row) return;
                event.preventDefault();
                choose(row);
                closeFontPicker(true);
            });
            // The search box also drives the list: arrows move, Enter chooses.
            fontPicker.addEventListener('keydown', event => {
                if (!event.target.matches('.omni-font-search input')) return;
                const rows = [...fontPicker.querySelectorAll('.omni-font-option')].filter(row => row.style.display !== 'none'), index = rows.findIndex(row => row.classList.contains('is-active'));
                const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (step && rows.length) {
                    rows[index]?.classList.remove('is-active');
                    const row = rows[index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length];
                    row.classList.add('is-active');
                    row.id ||= 'designFontOption-' + Math.random().toString(36).slice(2);
                    event.target.setAttribute('aria-activedescendant', row.id);
                    row.scrollIntoView({ block: 'nearest' });
                } else if (event.key === 'Enter' && rows.length) { choose(rows[Math.max(0, index)]); closeFontPicker(true); }
                else return;
                event.preventDefault();
                event.stopPropagation();
            });
            fontPicker.addEventListener('input', event => { if (event.target.matches('.omni-font-search input')) fontPicker.querySelectorAll('.is-active').forEach(row => row.classList.remove('is-active')); });
        }
        window.renderFontFamilyPicker?.(fontPicker);
        fontPicker.style.display = 'block';
        fontPicker.setAttribute('aria-hidden', 'false');
        anchor.setAttribute('aria-expanded', 'true');
        window.OmniFontSettings?.refresh(undefined, fontPicker);
        placeFontPicker(anchor);
        const current = fontPicker.querySelector('.omni-font-option.is-current'), scroller = fontPicker.querySelector('.omni-font-scroll');
        if (current && scroller) scroller.scrollTop += current.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 2;
        fontPicker.querySelector('.omni-font-search input')?.focus({ preventScroll: true });
    }
    document.addEventListener('pointerdown', event => {
        if (fontPickerOpen() && !fontPicker.contains(event.target) && !event.target.closest?.('[data-prop="font"] .mu-picker-field')) closeFontPicker();
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !fontPickerOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        closeFontPicker(true);
    }, true);
    addEventListener('resize', () => { const field = fontPickerOpen() && panelBody.querySelector('[data-prop="font"] .mu-picker-field'); if (field) placeFontPicker(field); });
    FIELDS.font = d => {
        const el = document.createElement('div');
        el.className = 'mu-field ds-wide';
        const label = t(d.labelKey);
        el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(label)}</span><button type="button" class="mu-picker-field ds-font-field" aria-haspopup="dialog" aria-expanded="false"><span class="mu-picker-value" data-omni-no-translate></span>${icon('expand_more')}</button>`;
        const field = el.querySelector('button'), value = el.querySelector('.mu-picker-value');
        field.addEventListener('click', () => openFontPicker(field));
        return {
            el, update(next) {
                const name = familyOf(next.value) === 'system-ui' ? 'System' : familyOf(next.value);
                value.textContent = name;
                value.style.fontFamily = next.value || '';
                field.setAttribute('aria-label', label + (name ? ' ' + name : ''));
            }
        };
    };
    FIELDS.weights = d => {
        const el = document.createElement('div');
        el.className = 'mu-field ds-wide';
        el.innerHTML = `<span class="mu-field-label" aria-hidden="true">${esc(t(d.labelKey))}</span><div class="ds-weights" role="group" aria-label="${esc(t(d.labelKey))}">${d.options.map((o, i) => `<button type="button" class="omni-fs-ss" data-i="${i}">${esc(optionText(o))}</button>`).join('')}</div>`;
        const buttons = [...el.querySelectorAll('button')];
        buttons.forEach((b, i) => b.addEventListener('click', () => setProp(d.key, d.options[i].value)));
        return { el, update(next) { buttons.forEach((b, i) => { const on = d.options[i].value === next.value; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }); } };
    };
    let fields = new Map();

    /* ---------------------------------------------------------------- quick bar on the canvas */
    // Empty page: labeled ways to start. With a selection: color, exact size, duplicate, delete, more.
    const quick = document.createElement('div');
    quick.className = 'ds-quick';
    byId('designStage').appendChild(quick);
    const SIZE_LABELS = ['design_width', 'design_depth', 'design_height'];
    let quickSignature = '', quickSize = false, quickUpdate = null;
    // Out of the way while something is being dragged.
    byId('designStage').addEventListener('pointerdown', event => { if (!quick.contains(event.target)) quick.classList.add('is-dragging'); });
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => quick.classList.remove('is-dragging'));
    function renderQuick() {
        const s = stage(), kind = ed.page.kind, selection = s.getSelection(), locked = cannotEdit(ed.design), tool = s.getTool();
        const mode = locked || s.isEditing() ? '' : selection.length ? 'object' : !ed.page.objects.length && ['select', 'move', 'rotate', 'scale'].includes(tool) ? 'start' : '';
        const descriptors = mode === 'object' ? s.getProperties() : [];
        const colors = descriptors.filter(d => d.type === 'color'), color = ['fillColor', 'chartColor'].map(key => colors.find(d => d.key === key)).find(Boolean) || colors[0], sizes = SIZE_LABELS.map(key => descriptors.find(d => d.type === 'number' && d.labelKey === key)).filter(Boolean), keep = descriptors.find(d => d.key === 'keep' && d.type === 'toggle');
        if (mode !== 'object') quickSize = false;
        const tipKey = 'omniwrite-design-tip-' + kind, tip = mode === 'object' && !store.get(tipKey);
        const signature = JSON.stringify([mode, kind, currentLang(), selection, color?.key, sizes.map(d => d.key), !!keep, quickSize, tip]);
        if (signature !== quickSignature) {
            quickSignature = signature;
            quickUpdate = null;
            quick.hidden = !mode;
            const nodes = [];
            const button = (id, name, label, action, text) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = text ? 'mu-btn mu-btn-glass' : 'mu-icon-btn';
                b.dataset.quick = id;
                b.innerHTML = icon(name) + (text ? `<span>${esc(label)}</span>` : '');
                if (!text) { b.setAttribute('aria-label', label); b.setAttribute('data-tooltip', label); }
                b.addEventListener('click', () => { if (!blocked()) action(b); });
                return b;
            };
            const bar = document.createElement('div');
            bar.className = 'ds-quick-bar mu-glass';
            if (mode === 'start') {
                const inserts = new Map(engineOf(ed.page).INSERTS.map(entry => [entry.id, entry]));
                const heading = document.createElement('p');
                heading.textContent = t('design_begin');
                bar.classList.add('ds-quick-start');
                const row = document.createElement('div');
                row.append(...(kind === '3d' ? ['box', 'cylinder', 'text'] : ['heading', 'rect']).map(id => button(id, inserts.get(id).icon, t(inserts.get(id).labelKey), () => insert(id), true)),
                    button('image', 'add_photo_alternate', t(kind === '2d' ? 'insert_image' : 'design_image_3d'), () => pickFile('image'), true),
                    button('templates', 'browse', t('templates'), openTemplates, true));
                bar.append(heading, row);
                nodes.push(bar);
            } else if (mode === 'object') {
                const updates = [];
                if (tip) {
                    const note = document.createElement('div');
                    note.className = 'ds-quick-tip mu-glass';
                    note.setAttribute('role', 'status');
                    note.innerHTML = `${icon('lightbulb')}<span></span>`;
                    note.querySelector('span:last-child').textContent = t(kind === '3d' ? 'design_tip_3d' : 'design_tip_2d');
                    note.appendChild(button('tip', 'close', t('dismiss'), () => { store.set(tipKey, '1'); refresh(); }));
                    nodes.push(note);
                }
                if (quickSize && sizes.length) {
                    const box = document.createElement('div');
                    box.className = 'ds-quick-size mu-glass';
                    box.setAttribute('role', 'group');
                    box.setAttribute('aria-label', t('design_size'));
                    for (const d of [...sizes, ...(keep ? [keep] : [])]) { const field = FIELDS[d.type](d); updates.push([d.key, field]); box.appendChild(field.el); }
                    nodes.push(box);
                }
                bar.setAttribute('role', 'toolbar');
                bar.setAttribute('aria-label', t('design_properties'));
                if (color) {
                    const field = FIELDS.color({ ...color, allowNone: false });
                    updates.push([color.key, field]);
                    field.el.classList.add('ds-quick-color');
                    field.el.querySelector('.mu-picker-field').setAttribute('data-tooltip', t(color.labelKey));
                    bar.appendChild(field.el);
                }
                if (sizes.length) {
                    const chip = button('size', 'straighten', t('design_size'), () => { quickSize = !quickSize; refresh(); }, true);
                    chip.setAttribute('aria-expanded', String(quickSize));
                    chip.setAttribute('data-tooltip', t('design_size'));
                    bar.appendChild(chip);
                    updates.push([null, { update(all) {
                        const values = sizes.map(d => all.find(q => q.key === d.key)?.value), known = values.every(v => Number.isFinite(v));
                        const text = known ? values.map(v => num(Math.round(v * 10) / 10)).join(' × ') + ' ' + (sizes[0].unit || '') : t('design_size');
                        chip.querySelector('span:last-child').textContent = text;
                        chip.setAttribute('aria-label', known ? t('design_size') + ' ' + text : text);
                    } }]);
                }
                bar.append(button('duplicate', 'content_copy', t('sheets_duplicate_sheet'), () => stage().duplicateSelection()),
                    button('delete', 'delete', t('delete'), () => { stage().deleteSelection(); byId('designStage').focus({ preventScroll: true }); }),
                    button('more', 'more_horiz', t('more_options'), b => { const r = b.getBoundingClientRect(); openObjectMenu(r.left, r.top); }));
                nodes.push(bar);
                quickUpdate = all => { for (const [key, field] of updates) { const next = key === null ? all : all.find(d => d.key === key); if (next) field.update(next); } };
            }
            const focused = quick.contains(document.activeElement) ? document.activeElement.dataset.quick : '';
            quick.replaceChildren(...nodes);
            if (focused) quick.querySelector(`[data-quick="${focused}"]`)?.focus({ preventScroll: true });
        }
        quickUpdate?.(descriptors);
    }
    function renderProperties() {
        const s = stage(), selection = s.getSelection(), descriptors = s.getProperties().filter(d => FIELDS[d.type]), actions = selection.length ? s.actions() : [];
        const signature = JSON.stringify([ed.page.id, ed.page.kind, selection, currentLang(), cannotEdit(ed.design),
            descriptors.map(d => [d.key, d.type, d.section, d.labelKey, d.options, d.type === 'select' && d.value === undefined]), actions.map(a => a.id)]);
        if (signature !== panelSignature) {
            const top = panelBody.scrollTop, sameTarget = panelSignature && JSON.stringify(JSON.parse(panelSignature)[2]) === JSON.stringify(selection);
            panelSignature = signature;
            fields = new Map();
            const nodes = [];
            const head = document.createElement('div');
            head.className = 'ds-panel-head';
            const layer = selection.length === 1 ? s.layers().find(l => l.id === selection[0]) : null;
            head.innerHTML = `<span class="mu-icon-circle" aria-hidden="true">${icon(layer?.icon || (selection.length ? 'select_all' : ed.page.kind === '3d' ? 'deployed_code' : 'draft'))}</span><h2></h2>`;
            head.querySelector('h2').textContent = layer ? layer.name : selection.length ? t('design_selected', { count: num(selection.length) }) : pageLabel(ed.page, ed.design.pages.indexOf(ed.page));
            nodes.push(head);
            if (actions.length) {
                const row = document.createElement('div');
                row.className = 'ds-actions';
                row.setAttribute('role', 'group');
                row.setAttribute('aria-label', t('design_arrange_menu'));
                for (const a of actions) {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'mu-icon-btn mu-icon-btn-soft';
                    b.dataset.action = a.id;
                    b.setAttribute('aria-label', t(a.labelKey));
                    b.setAttribute('data-tooltip', t(a.labelKey));
                    // Mirror X, Y, and Z share one icon, so their buttons show the axis letter too.
                    b.innerHTML = icon(a.icon) + (/^mirror-[xyz]$/.test(a.id) ? `<span class="ds-axis" aria-hidden="true">${a.id.slice(-1).toUpperCase()}</span>` : '');
                    b.addEventListener('click', () => { if (!blocked()) stage().runAction(a.id); });
                    row.appendChild(b);
                }
                nodes.push(row);
            }
            const sections = new Map();
            for (const d of descriptors) {
                const field = FIELDS[d.type](d);
                fields.set(d.key, field);
                field.el.dataset.prop = d.key;
                if (!sections.has(d.section)) {
                    const section = document.createElement('section');
                    section.className = 'ds-section';
                    section.innerHTML = '<h3></h3><div class="ds-fields"></div>';
                    section.querySelector('h3').textContent = t(d.section);
                    sections.set(d.section, section);
                    nodes.push(section);
                }
                sections.get(d.section).querySelector('.ds-fields').appendChild(field.el);
            }
            panelBody.replaceChildren(...nodes);
            panelBody.scrollTop = sameTarget ? top : 0;
        }
        for (const d of descriptors) fields.get(d.key)?.update(d);
        for (const a of actions) {
            const b = panelBody.querySelector(`[data-action="${CSS.escape(a.id)}"]`);
            if (!b) continue;
            b.disabled = !!a.disabled;
            if (a.active !== undefined) b.setAttribute('aria-pressed', String(!!a.active));
        }
    }
    function renderLayers() {
        const s = stage(), layers = s.layers(), selection = s.getSelection();
        const signature = JSON.stringify(['layers', ed.page.id, currentLang(), layers, selection]);
        if (signature === panelSignature) return;
        panelSignature = signature;
        const top = panelBody.scrollTop, focused = document.activeElement?.closest?.('.ds-layer')?.dataset.layer, act = document.activeElement?.dataset?.act;
        if (!layers.length) {
            const p = document.createElement('p');
            p.className = 'mu-muted ds-empty';
            p.textContent = t('design_no_objects');
            panelBody.replaceChildren(p);
            return;
        }
        panelBody.replaceChildren(...layers.map((layer, index) => {
            const row = document.createElement('div');
            row.className = 'ds-layer' + (selection.includes(layer.id) ? ' is-selected' : '') + (layer.hidden ? ' is-hidden' : '');
            row.dataset.layer = layer.id;
            row.style.setProperty('--depth', layer.depth || 0);
            row.innerHTML = `<button type="button" class="ds-layer-name" data-act="select" aria-pressed="${selection.includes(layer.id)}">${icon(layer.icon)}<span></span></button>
                <button type="button" class="mu-icon-btn mu-icon-btn-sm" data-act="hidden" aria-pressed="${!!layer.hidden}" aria-label="${esc(t(layer.hidden ? 'show' : 'hide'))}" data-tooltip="${esc(t(layer.hidden ? 'show' : 'hide'))}">${icon(layer.hidden ? 'visibility_off' : 'visibility')}</button>
                <button type="button" class="mu-icon-btn mu-icon-btn-sm" data-act="more" aria-haspopup="menu" aria-label="${esc(t('more_options'))}" data-tooltip="${esc(t('more_options'))}">${icon('more_vert')}</button>`;
            row.querySelector('.ds-layer-name span:last-child').textContent = layer.name;
            const sibling = step => { for (let i = index + step; layers[i] && (layers[i].depth || 0) >= (layer.depth || 0); i += step) if ((layers[i].depth || 0) === (layer.depth || 0)) return layers[i]; return null; };
            const move = step => { const target = sibling(step); if (target) stage().moveLayer(layer.id, target.id, step < 0 ? 'before' : 'after'); };
            const more = (anchor, point) => openMenu(anchor, [
                { icon: 'edit', label: t('sheets_rename_sheet'), action: async () => { const page = ed.page, name = await promptText(t('sheets_rename_sheet'), layer.name); if (name && ed.page === page) stage().setLayer(layer.id, { name }); } },
                { icon: layer.locked ? 'lock_open' : 'lock', label: t(layer.locked ? 'unlock_workspace_btn' : 'design_lock'), action: () => stage().setLayer(layer.id, { locked: !layer.locked }) },
                { icon: 'arrow_upward', label: t('move_up'), disabled: !sibling(-1), action: () => move(-1) },
                { icon: 'arrow_downward', label: t('move_down'), disabled: !sibling(1), action: () => move(1) },
                { sep: true },
                { icon: 'delete', label: t('delete'), danger: true, action: () => { stage().select([layer.id]); stage().deleteSelection(); } }
            ].map(entry => (entry.sep ? entry : { ...entry, disabled: entry.disabled || cannotEdit(ed.design) })), point || { align: 'end' });
            row.addEventListener('click', event => {
                const which = event.target.closest('[data-act]')?.dataset.act;
                if (which === 'select') {
                    const now = stage().getSelection();
                    stage().select(event.shiftKey || event.ctrlKey || event.metaKey ? (now.includes(layer.id) ? now.filter(id => id !== layer.id) : [...now, layer.id]) : [layer.id]);
                    refresh();
                } else if (which === 'hidden') { if (!blocked()) stage().setLayer(layer.id, { hidden: !layer.hidden }); }
                else if (which === 'more') more(event.target.closest('[data-act]'));
            });
            row.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); more(null, { x: event.clientX, y: event.clientY }); });
            return row;
        }));
        panelBody.scrollTop = top;
        if (focused) panelBody.querySelector(`[data-layer="${CSS.escape(focused)}"] [data-act="${act || 'select'}"]`)?.focus({ preventScroll: true });
    }

    /* ================================================================ layout and zoom */
    function layout() {
        if (!isActive()) return;
        const workspace = byId('designWorkspace');
        const wasNarrow = workspace.classList.contains('is-narrow'), isNarrow = workspace.clientWidth < 860;
        if (wasNarrow !== isNarrow || !workspace.dataset.ready) {
            workspace.dataset.ready = 'true';
            workspace.classList.toggle('is-narrow', isNarrow);
            // Small screens start with the whole canvas; the Properties button opens the panel over it.
            panelOpen = !isNarrow && store.get('omniwrite-design-panel') !== 'closed';
            panel.hidden = !panelOpen;
            panelSignature = '';
            updateToolbar();
            renderPanel();
        }
        const top = workspace.getBoundingClientRect().top + (byId('designEditorApp').closest('.main-content')?.scrollTop || 0);
        workspace.style.height = Math.max(380, (window.visualViewport?.height || innerHeight) - top - 14) + 'px';
        stage()?.resize();
    }
    function updateZoom() { const s = stage(); if (s) byId('dsZoomValue').textContent = new Intl.NumberFormat(locale(), { style: 'percent' }).format(s.getZoom()); }
    const zoomBy = factor => { stage().setZoom(stage().getZoom() * factor); updateZoom(); };
    byId('dsZoomOut').addEventListener('click', () => stage() && zoomBy(1 / 1.2));
    byId('dsZoomIn').addEventListener('click', () => stage() && zoomBy(1.2));
    byId('dsZoomValue').addEventListener('click', event => openMenu(event.currentTarget, [
        { icon: 'fit_screen', label: t('design_fit'), action: () => { stage().zoomFit(); updateZoom(); } },
        ...[0.25, 0.5, 1, 2, 4].map(value => ({ icon: 'search', label: new Intl.NumberFormat(locale(), { style: 'percent' }).format(value), action: () => { stage().setZoom(value); updateZoom(); } }))
    ], { align: 'end' }));
    byId('dsAddPage').addEventListener('click', event => {
        if (blocked()) return;
        openMenu(event.currentTarget, [
            { icon: 'draw', label: t('design_new_2d_page'), action: () => addPage(createPage('2d', ed.page.kind === '2d' ? { width: ed.page.width, height: ed.page.height } : {})) },
            { icon: 'deployed_code', label: t('design_new_3d_page'), action: () => addPage(createPage('3d', ed.page.kind === '3d' ? { plate: clone(ed.page.plate) } : {})) },
            { icon: 'browse', label: t('templates'), action: openTemplates }
        ]);
    });
    byId('dsPageMenu').addEventListener('click', event => ed.page && openPageMenu(ed.page, event.currentTarget));
    for (const [id, tab] of [['dsTabProperties', 'properties'], ['dsTabLayers', 'layers']]) {
        byId(id).addEventListener('click', () => setTab(tab));
        byId(id).addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setTab(tab === 'layers' ? 'properties' : 'layers'); byId(panelTab === 'layers' ? 'dsTabLayers' : 'dsTabProperties').focus(); } });
    }
    byId('dsPanelClose').addEventListener('click', () => { setPanel(false); byId('dsToolPanel')?.focus(); });
    {
        let frame = 0;
        const queue = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout(); applyTopbar(); }); };
        const observer = new ResizeObserver(queue);
        observer.observe(toolbar);
        observer.observe(byId('designWorkspace').parentElement);
        addEventListener('resize', queue);
        window.visualViewport?.addEventListener('resize', queue, { passive: true });
    }

    /* ---------------------------------------------------------------- drag and drop, clipboard, keys */
    const stageBox = byId('designStage');
    stageBox.addEventListener('dragover', event => { if ([...event.dataTransfer.types].includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; } });
    stageBox.addEventListener('drop', event => { if (event.dataTransfer.files.length) { event.preventDefault(); event.stopPropagation(); addFiles([...event.dataTransfer.files]); } });
    const typing = target => !!target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
    const overlayOpen = () => !!document.querySelector('.modal, .mu-modal:not([hidden]), dialog[open], .mu-picker, .ds-show') || !!menu;
    const mine = event => ed.page && isActive() && !typing(event.target) && !fontPickerOpen() && !event.target?.closest?.('.sidebar') && !overlayOpen() && !stage().isEditing() && !isHidden(ed.design);
    for (const type of ['copy', 'cut']) document.addEventListener(type, event => {
        if (!mine(event) || !stage().getSelection().length) return;
        const data = copyObjects();
        if (!data) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        try { event.clipboardData.setData(CLIP_TYPE, JSON.stringify(data)); } catch {}
        event.clipboardData.setData('text/plain', data.objects.map(o => (typeof o.text === 'string' ? o.text : '')).filter(Boolean).join('\n') || t('design_objects'));
        if (type === 'cut' && !blocked()) stage().deleteSelection();
    }, true);
    document.addEventListener('paste', event => {
        if (!mine(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const own = event.clipboardData.getData(CLIP_TYPE), files = [...event.clipboardData.files];
        if (own) { try { pasteObjects(JSON.parse(own)); } catch (error) { console.warn(error); } return; }
        if (files.length) { addFiles(files); return; }
        const text = event.clipboardData.getData('text/plain').trim();
        if (text && ed.page.kind === '2d') insert('body', { text });
    }, true);
    const TOOL_KEYS = { v: 'select', h: 'pan', p: 'pen', e: 'eraser' }, INSERT_KEYS = { t: 'body', r: 'rect', o: 'ellipse', l: 'line' };
    window.addEventListener('keydown', event => {
        if (!mine(event) || event.defaultPrevented) return;
        const s = stage(), key = event.key.length === 1 ? event.key.toLowerCase() : event.key, mod = event.ctrlKey || event.metaKey;
        const onButton = event.target.closest?.('button, [role="button"], [role="tab"]');
        let run = null;
        if (mod && !event.altKey) {
            run = { z: () => (event.shiftKey ? redo() : undo()), y: redo, a: () => s.selectAll(), d: () => !blocked() && s.duplicateSelection(), b: s.toggleBold && !event.shiftKey ? () => !blocked() && s.toggleBold() : null, g: () => !blocked() && (event.shiftKey ? s.ungroup() : s.group()), s: () => { flush(); },
                p: () => printDesign(), '=': () => zoomBy(1.2), '+': () => zoomBy(1.2), '-': () => zoomBy(1 / 1.2), 0: () => { s.zoomFit(); updateZoom(); }, ']': () => !blocked() && s.order('forward'), '[': () => !blocked() && s.order('backward') }[key];
        } else if (!event.altKey) {
            const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
            if (arrows && !event.target.closest?.('[role="tablist"]')) { if (s.getSelection().length) run = () => !blocked() && s.nudge(arrows[0], ed.page.kind === '3d' ? -arrows[1] : arrows[1], event.shiftKey); }
            else if ((key === 'Delete' || key === 'Backspace') && s.getSelection().length) run = () => !blocked() && s.deleteSelection();
            else if (key === 'Escape') run = () => { if (s.cancel?.()) return; if (s.getTool() !== 'select') s.setTool('select'); else s.select([]); refresh(); };
            else if (!event.shiftKey && !(onButton && key === ' ')) {
                const list = s.TOOLS.map(tool => tool.id);
                if (TOOL_KEYS[key] && list.includes(TOOL_KEYS[key])) run = () => s.setTool(TOOL_KEYS[key]);
                else if (ed.page.kind === '2d' && INSERT_KEYS[key]) run = () => insert(INSERT_KEYS[key]);
            }
        }
        if (!run) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        run();
    }, true);

    /* ================================================================ templates */
    const templates = () => [['2d', E2], ['3d', E3]].flatMap(([kind, engine]) => engine.TEMPLATES.map(tpl => ({ id: kind + ':' + tpl.id, kind, icon: tpl.icon, name: t(tpl.titleKey), desc: kind.toUpperCase() })));
    function templatePage(id) {
        const [kind, name] = [id.slice(0, 2), id.slice(3)], tpl = engineOf({ kind }).TEMPLATES.find(item => item.id === name);
        return tpl ? createPage(kind, tpl.build(t)) : null;
    }
    async function fillTemplatePreview(box, id) {
        try { const page = templatePage(id); if (page) box.appendChild(await engineOf(page).thumbnail(page, {}, 480, 360)); } catch (error) { console.warn('Design: template preview failed', error); }
    }
    function createFromTemplate(id) {
        if (!canWrite()) return;
        if (id === 'blank' || id === 'blank3d') { addDesign({ pages: [createPage(id === 'blank3d' ? '3d' : '2d')] }); return; }
        const page = templatePage(id), info = templates().find(tpl => tpl.id === id);
        if (page) addDesign({ title: info.name, pages: [page] });
    }
    async function openTemplates() {
        if (blocked()) return;
        let kind = ed.page.kind;
        const id = await dialog({
            icon: 'browse', title: t('templates'), wide: true,
            html: `<div class="mu-segmented ds-kind" role="group" aria-label="${esc(t('templates'))}"><button type="button" data-kind="2d">2D</button><button type="button" data-kind="3d">3D</button></div><div class="ds-templates mu-scroll"></div>`,
            setup(modal, finish) {
                const grid = modal.querySelector('.ds-templates');
                const render = () => {
                    modal.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
                    const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { observer.unobserve(entry.target); fillTemplatePreview(entry.target, entry.target.dataset.template); } }), { root: grid, rootMargin: '300px' });
                    grid.replaceChildren(...templates().filter(tpl => tpl.kind === kind).map(tpl => {
                        const b = document.createElement('button');
                        b.type = 'button';
                        b.className = 'ds-template';
                        b.innerHTML = '<span class="ds-template-preview" aria-hidden="true"></span><span class="ds-template-name"></span>';
                        b.querySelector('.ds-template-name').textContent = tpl.name;
                        b.firstChild.dataset.template = tpl.id;
                        observer.observe(b.firstChild);
                        b.addEventListener('click', () => finish(tpl.id));
                        return b;
                    }));
                    grid.scrollTop = 0;
                };
                modal.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.kind; render(); }));
                render();
            }
        });
        const page = id && ed.design ? templatePage(id) : null;
        if (page) placePage(page, { title: templates().find(tpl => tpl.id === id).name, description: t('design_template_desc') });
    }

    /* ================================================================ export, share, print, preview, import */
    const fileName = name => String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().replace(/\.+$/, '').slice(0, 120) || 'design';
    function download(blob, name) {
        const link = document.createElement('a'), url = URL.createObjectURL(blob);
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    async function zip(files) { // stored (not compressed) zip: [{ name, blob }]
        const parts = [], central = [];
        let offset = 0;
        for (const file of files) {
            const data = new Uint8Array(await file.blob.arrayBuffer()), name = new TextEncoder().encode(file.name);
            let crc = 0xffffffff;
            for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
            const common = new DataView(new ArrayBuffer(26));
            [[0, 20, 2], [2, 0x800, 2], [4, 0, 2], [6, 0, 2], [8, 0x21, 2], [10, (crc ^ 0xffffffff) >>> 0, 4], [14, data.length, 4], [18, data.length, 4], [22, name.length, 2], [24, 0, 2]].forEach(([at, value, size]) => (size === 2 ? common.setUint16(at, value, true) : common.setUint32(at, value, true)));
            parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common.buffer, name, data);
            const tail = new DataView(new ArrayBuffer(14));
            tail.setUint32(10, offset, true);
            central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common.buffer, tail.buffer, name);
            offset += 30 + name.length + data.length;
        }
        const size = central.reduce((sum, part) => sum + part.byteLength, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
        end.setUint32(12, size, true); end.setUint32(16, offset, true);
        return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
    }
    const designFile = design => { const d = PERSISTED(design); return new Blob([JSON.stringify({ format: 'mdesign', version: 1, data: { title: d.title, pages: d.pages, assets: d.assets, activePage: d.activePage } })], { type: 'application/vnd.munetios.mdesign+json' }); };
    async function exportFiles({ format, scope, scale, transparent }) {
        const design = ed.design, current = ed.page, base = fileName(design.title);
        const spec = engineOf(current).EXPORTS.find(entry => entry.id === format);
        const options = { format, scale, transparent, assets: design.assets, title: design.title };
        if (scope === 'selection') { download(await engineOf(current).exportPage(current, { ...options, ids: stage().getSelection() }), base + '.' + spec.ext); return; }
        if (format === 'pdf' && scope === 'all') {
            const pages = [];
            for (const page of design.pages) {
                if (page.kind === '2d') { pages.push(page); continue; }
                const canvas = await E3.thumbnail(page, design.assets, 1600, 1200);
                pages.push({ canvas, width: canvas.width, height: canvas.height });
            }
            download(await E2.exportPdf(pages, options), base + '.pdf');
            return;
        }
        const pages = scope === 'all' ? design.pages.filter(page => engineOf(page).EXPORTS.some(entry => entry.id === format)) : [current];
        const files = [];
        for (const page of pages) files.push({ name: `${base} - ${fileName(pageLabel(page, design.pages.indexOf(page)))} ${design.pages.indexOf(page) + 1}.${spec.ext}`, blob: await engineOf(page).exportPage(page, options) });
        if (files.length === 1) download(files[0].blob, base + '.' + spec.ext); else download(await zip(files), base + '.zip');
    }
    function printCheckHtml() {
        const results = E3.printCheck(ed.page, ed.design.assets), stats = E3.stats(ed.page, ed.design.assets);
        const icons = { ok: 'check_circle', warning: 'warning', error: 'error' };
        return `<div class="mu-group ds-check"><h3>${esc(t('design_print_check'))}</h3><p class="mu-muted">${['w', 'd', 'h'].map(axis => num(stats.size[axis] || 0, 1)).join(' × ')} mm · ${num(stats.volume, 1)} cm³</p><ul>${results.map(r => `<li data-level="${esc(r.level)}">${icon(icons[r.level] || 'info')}<span>${esc(t(r.key, r.vars))}</span></li>`).join('')}</ul></div>`;
    }
    async function openExport() {
        if (!ed.design || lockedNow()) return;
        finishEditing();
        const formats = engineOf(ed.page).EXPORTS, selected = stage().getSelection().length > 0;
        const saved = store.get('omniwrite-design-export-' + ed.page.kind);
        let format = formats.some(f => f.id === saved) ? saved : formats[0].id;
        const choice = await dialog({
            icon: 'download', title: t('design_export'), wide: true,
            html: `<div class="ds-formats" role="radiogroup" aria-label="${esc(t('design_export'))}">${formats.map(f => `<button type="button" class="mu-chip" role="radio" data-format="${esc(f.id)}">${esc(f.label)}</button>`).join('')}<button type="button" class="mu-chip" role="radio" data-format="mdesign">${esc(t('design_file'))}</button></div>
                <div class="ds-export-options" data-options>
                    <div class="mu-field" data-scope-field ${ed.design.pages.length > 1 || selected ? '' : 'hidden'}><span class="mu-field-label">${esc(t('design_pages'))}</span><div class="mu-segmented ds-scope" role="group" aria-label="${esc(t('design_pages'))}"><button type="button" data-scope="page">${esc(t('design_this_page'))}</button>${ed.design.pages.length > 1 ? `<button type="button" data-scope="all">${esc(t('design_all_pages'))}</button>` : ''}${selected ? `<button type="button" data-scope="selection">${esc(t('design_selection'))}</button>` : ''}</div></div>
                    <div class="mu-field" data-raster><span class="mu-field-label">${esc(t('design_quality'))}</span><div class="mu-segmented" role="group" aria-label="${esc(t('design_quality'))}">${[1, 2, 3, 4].map(n => `<button type="button" data-scale="${n}">${n}×</button>`).join('')}</div></div>
                    <label class="mu-check" data-alpha><input type="checkbox" data-transparent>${esc(t('design_transparent'))}</label>
                </div>${ed.page.kind === '3d' ? printCheckHtml() : ''}`
                + actionsHtml(button('cancel', t('cancel'), 'mu-btn-ghost'), button('export', t('download'), 'mu-btn-primary', 'download')),
            setup(modal, finish) {
                const state = { scope: 'page', scale: 2 };
                const render = () => {
                    const spec = formats.find(f => f.id === format);
                    modal.querySelectorAll('[data-format]').forEach(b => { const on = b.dataset.format === format; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
                    modal.querySelectorAll('[data-scope]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scope === state.scope)));
                    modal.querySelectorAll('[data-scale]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.scale) === state.scale)));
                    modal.querySelector('[data-options]').hidden = !spec;
                    modal.querySelector('[data-raster]').hidden = !(spec?.raster || format === 'pdf');
                    modal.querySelector('[data-alpha]').hidden = !['png', 'webp', 'svg'].includes(format);
                };
                modal.addEventListener('click', event => {
                    const b = event.target.closest('[data-format], [data-scope], [data-scale]');
                    if (!b) return;
                    if (b.dataset.format) format = b.dataset.format;
                    if (b.dataset.scope) state.scope = b.dataset.scope;
                    if (b.dataset.scale) state.scale = Number(b.dataset.scale);
                    render();
                });
                modal.querySelector('.ds-formats').addEventListener('keydown', event => {
                    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
                    if (!step) return;
                    event.preventDefault();
                    const list = [...modal.querySelectorAll('[data-format]')], next = list[(list.indexOf(document.activeElement) + step + list.length) % list.length];
                    next.focus();
                    next.click();
                });
                modal.querySelector('[data-act=cancel]').addEventListener('click', () => finish(null));
                modal.querySelector('[data-act=export]').addEventListener('click', () => finish({ format, ...state, transparent: !modal.querySelector('[data-alpha]').hidden && modal.querySelector('[data-transparent]').checked }));
                render();
            }
        });
        if (!choice || !ed.design) return;
        try {
            if (choice.format === 'mdesign') download(designFile(ed.design), fileName(ed.design.title) + '.mdesign');
            else { store.set('omniwrite-design-export-' + ed.page.kind, choice.format); await exportFiles(choice); }
            toast(t('design_exported'), 'success');
        } catch (error) { console.error('Design: export failed', error); toast(error?.key ? t(error.key) : t('design_export_failed'), 'error'); }
    }
    // "Share" is live collaboration (../collab.js). This is its "More ways to share".
    const shareDesign = () => { finishEditing(); if (window.OmniCollab) window.OmniCollab.openShare('design'); else openShare(); };
    async function openShare() {
        if (!ed.design || lockedNow()) return;
        finishEditing();
        const design = ed.design, page = ed.page;
        const file = new File([designFile(design)], fileName(design.title) + '.mdesign', { type: 'application/json' });
        const canShare = !!navigator.canShare?.({ files: [file] });
        const choice = await dialog({
            icon: 'share', title: t('design_share'),
            html: `<div class="ds-share">${canShare ? button('share', t('sheets_share_file'), '', 'ios_share') : ''}${window.ClipboardItem ? button('copy', t('img_copy'), '', 'content_copy') : ''}${button('file', t('design_file'), '', 'draft')}${button('export', t('design_export'), 'mu-btn-primary', 'download')}</div>`,
            setup: wireActs
        });
        if (!choice || ed.design !== design) return;
        if (choice === 'export') { openExport(); return; }
        if (choice === 'file') { download(designFile(design), file.name); return; }
        try {
            if (choice === 'share') await navigator.share({ files: [file], title: design.title });
            else {
                // Safari needs the ClipboardItem before the picture is ready, so it gets the promise.
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': engineOf(page).exportPage(page, { format: 'png', scale: 2, assets: design.assets, title: design.title }) })]);
                toast(t('sheets_copied'), 'success');
            }
        } catch (error) { if (error?.name !== 'AbortError') { console.warn(error); toast(t('design_export_failed'), 'error'); } }
    }
    async function pageImages(scale) {
        const images = [];
        for (const [index, page] of ed.design.pages.entries()) {
            const blob = await engineOf(page).exportPage(page, { format: 'png', scale, assets: ed.design.assets, title: ed.design.title });
            const image = new Image();
            image.alt = pageLabel(page, index);
            image.src = URL.createObjectURL(blob);
            await image.decode();
            images.push(image);
        }
        return images;
    }
    // Preview is a full-screen slideshow of every page, 2D and 3D.
    const openPreview = () => openShow(ed.design?.pages[0]);
    const SHOW_SECONDS = [3, 5, 10, 20, 30];
    let closeShow = null;
    function openShow(from) {
        if (!ed.design || closeShow) return;
        if (isHidden(ed.design)) { blocked(); return; }
        finishEditing();
        const design = ed.design, pages = design.pages.slice(), many = pages.length > 1, returnTo = document.activeElement;
        let index = Math.max(0, pages.indexOf(from)), playing = many, repeat = store.get('omniwrite-design-show-repeat') === '1', seconds = Number(store.get('omniwrite-design-show-seconds'));
        if (!SHOW_SECONDS.includes(seconds)) seconds = 5;
        let timer = 0, idle = 0, shown = null, closed = false, leaving = false, wasFull = false, swipe = null;
        const root = document.createElement('div');
        root.className = 'ds-show omni-design';
        root.tabIndex = -1;
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', t('design_show') + ': ' + design.title);
        root.innerHTML = `<div class="ds-show-page"></div>
            <div class="ds-show-controls mu-glass" role="toolbar" aria-label="${esc(t('design_show'))}">
                ${many ? `<button type="button" class="mu-icon-btn" data-show="previous"></button><button type="button" class="mu-icon-btn" data-show="play"></button><button type="button" class="mu-icon-btn" data-show="next"></button>` : ''}
                <span class="ds-show-count" role="status"></span>
                ${many ? `<button type="button" class="mu-btn mu-btn-ghost" data-show="speed">${icon('timer')}<span></span></button><button type="button" class="mu-icon-btn" data-show="repeat"></button>` : ''}
                ${document.fullscreenEnabled ? '<button type="button" class="mu-icon-btn" data-show="full"></button>' : ''}
                <button type="button" class="mu-icon-btn" data-show="exit"></button>
            </div>`;
        const view = root.querySelector('.ds-show-page'), controls = root.querySelector('.ds-show-controls'), get = name => root.querySelector(`[data-show="${name}"]`);
        const face = (name, glyph, label) => { const b = get(name); if (!b) return; b.innerHTML = icon(glyph); b.setAttribute('aria-label', label); };
        const ratio = Math.min(window.devicePixelRatio || 1, 2), width = Math.max(screen.width, innerWidth) * ratio, height = Math.max(screen.height, innerHeight) * ratio;
        // Only the current page and its neighbors are kept, so long designs stay light.
        const pictures = new Map();
        const picture = i => {
            if (!pictures.has(i)) pictures.set(i, engineOf(pages[i]).thumbnail(pages[i], design.assets, width, height));
            return pictures.get(i);
        };
        const nextOf = i => (i + 1 < pages.length ? i + 1 : repeat ? 0 : -1), previousOf = i => (i > 0 ? i - 1 : repeat ? pages.length - 1 : -1);
        function paint() {
            face('previous', 'skip_previous', t('design_show_previous'));
            face('next', 'skip_next', t('design_show_next'));
            face('play', playing ? 'pause' : 'play_arrow', t(playing ? 'design_show_pause' : 'design_show_play'));
            face('repeat', 'repeat', t('design_show_repeat'));
            const full = document.fullscreenElement === root;
            face('full', full ? 'fullscreen_exit' : 'fullscreen', t('fullscreen'));
            get('full')?.setAttribute('aria-pressed', String(full));
            face('exit', 'close', t('design_show_exit'));
            root.querySelector('.ds-show-count').textContent = num(index + 1) + ' / ' + num(pages.length);
            if (!many) return;
            get('repeat').setAttribute('aria-pressed', String(repeat));
            // aria-disabled keeps keyboard focus on the button at the first and last page.
            get('previous').setAttribute('aria-disabled', String(previousOf(index) < 0));
            get('next').setAttribute('aria-disabled', String(nextOf(index) < 0));
            const time = new Intl.NumberFormat(locale(), { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(seconds);
            get('speed').lastElementChild.textContent = time;
            get('speed').setAttribute('aria-label', t('design_show_speed') + ': ' + time);
        }
        function schedule() {
            clearTimeout(timer);
            if (playing && shown === index) timer = setTimeout(() => { const next = nextOf(index); if (next < 0) { playing = false; paint(); wake(); } else go(next); }, seconds * 1000);
        }
        async function go(to) {
            if (closed || to < 0 || to >= pages.length) return;
            index = to;
            clearTimeout(timer);
            paint();
            let canvas = null;
            try { canvas = await picture(to); } catch (error) { console.error('Design: slideshow page failed', error); pictures.delete(to); }
            if (closed || index !== to) return;
            if (canvas) {
                canvas.setAttribute('role', 'img');
                canvas.setAttribute('aria-label', pageLabel(pages[to], to));
                view.replaceChildren(canvas);
            } else { const p = document.createElement('p'); p.textContent = t('design_export_failed'); view.replaceChildren(p); }
            shown = to;
            const near = [to, nextOf(to), previousOf(to)];
            for (const key of [...pictures.keys()]) if (!near.includes(key)) pictures.delete(key);
            if (near[1] >= 0) picture(near[1]).catch(() => {});
            schedule();
        }
        function togglePlay() {
            if (!many) return;
            playing = !playing;
            if (playing && nextOf(index) < 0) { go(0); return; }
            paint();
            schedule();
        }
        // The controls step aside while the slideshow plays and nobody is using them.
        function wake() {
            clearTimeout(idle);
            root.classList.remove('is-idle');
            idle = setTimeout(() => { if (playing && !controls.matches(':hover') && !controls.querySelector(':focus-visible')) root.classList.add('is-idle'); }, 3000);
        }
        const toggleFull = () => {
            if (document.fullscreenElement === root) { leaving = true; document.exitFullscreen().catch(() => {}); }
            else root.requestFullscreen?.()?.catch?.(() => {});
        };
        const onFull = () => {
            const full = document.fullscreenElement === root;
            // Esc leaves full screen without telling the page about the key: close with it.
            if (wasFull && !full && !leaving) { close(); return; }
            wasFull = full;
            leaving = false;
            paint();
        };
        const actions = {
            previous: () => go(previousOf(index)), next: () => go(nextOf(index)), play: togglePlay, full: toggleFull, exit: () => close(),
            repeat() { repeat = !repeat; store.set('omniwrite-design-show-repeat', repeat ? '1' : '0'); paint(); },
            speed() { seconds = SHOW_SECONDS[(SHOW_SECONDS.indexOf(seconds) + 1) % SHOW_SECONDS.length]; store.set('omniwrite-design-show-seconds', String(seconds)); paint(); schedule(); }
        };
        controls.addEventListener('click', event => { const b = event.target.closest('[data-show]'); if (b) actions[b.dataset.show](); });
        const onKey = event => {
            event.stopImmediatePropagation();
            wake();
            if (event.key === 'Tab') {
                const list = [...controls.querySelectorAll('button')], at = list.indexOf(document.activeElement);
                event.preventDefault();
                list[(at + (event.shiftKey ? (at < 0 ? 0 : -1) : 1) + list.length) % list.length].focus();
                return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const onButton = controls.contains(document.activeElement);
            if (onButton && (event.key === 'Enter' || event.key === ' ')) return;
            const run = { ArrowRight: actions.next, ArrowDown: actions.next, PageDown: actions.next, Enter: actions.next, ArrowLeft: actions.previous, ArrowUp: actions.previous, PageUp: actions.previous,
                Home: () => go(0), End: () => go(pages.length - 1), ' ': togglePlay, f: toggleFull, F: toggleFull, Escape: () => close() }[event.key];
            if (run) { event.preventDefault(); run(); }
        };
        view.addEventListener('pointerdown', event => { if (event.isPrimary && !event.button) swipe = [event.clientX, event.clientY]; });
        view.addEventListener('pointercancel', () => { swipe = null; });
        view.addEventListener('pointerup', event => {
            if (!swipe || !event.isPrimary) return;
            const dx = event.clientX - swipe[0], dy = event.clientY - swipe[1];
            swipe = null;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) (dx < 0 ? actions.next : actions.previous)();
            // A tap brings hidden controls back first; a click on the page moves through it.
            else if (Math.hypot(dx, dy) < 10 && event.pointerType === 'mouse') (event.clientX < innerWidth / 3 ? actions.previous : actions.next)();
        });
        for (const type of ['pointermove', 'pointerdown', 'focusin']) root.addEventListener(type, wake);
        function close() {
            if (closed) return;
            closed = true;
            closeShow = null;
            clearTimeout(timer);
            clearTimeout(idle);
            window.removeEventListener('keydown', onKey, true);
            document.removeEventListener('fullscreenchange', onFull);
            if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
            root.remove();
            pictures.clear();
            if (returnTo?.isConnected) returnTo.focus?.({ preventScroll: true });
        }
        closeShow = close;
        window.addEventListener('keydown', onKey, true);
        document.addEventListener('fullscreenchange', onFull);
        document.body.appendChild(root);
        paint();
        root.focus({ preventScroll: true });
        toggleFull();
        go(index);
        wake();
    }
    async function printDesign() {
        if (!ed.design || lockedNow()) return;
        finishEditing();
        try {
            const area = byId('designPrintArea');
            area.replaceChildren(...await pageImages(3));
            addEventListener('afterprint', () => { area.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src)); area.replaceChildren(); }, { once: true });
            window.print();
        } catch (error) { console.error(error); toast(t('design_export_failed'), 'error'); }
    }
    const canImport = name => /\.(mdesign|obj|stl)$/i.test(name || '');
    async function importFile(file) {
        if (!canWrite()) return;
        await ready;
        try {
            const title = file.name.replace(/\.[^.]+$/, '');
            if (MODEL_NAME.test(file.name)) {
                const model = E3.importModel(file.name, await file.arrayBuffer()), design = addDesign({ title, pages: [createPage('3d')] });
                await show(design.id);
                const asset = 'a' + makeId(15);
                design.assets[asset] = model.assetString;
                stage().insert('mesh', { asset, name: title, w: model.size.w, d: model.size.d, h: model.size.h });
                return design;
            }
            const parsed = JSON.parse(await file.text());
            if (!isRecord(parsed) || parsed.format !== 'mdesign' || parsed.version !== 1 || !isRecord(parsed.data) || !Array.isArray(parsed.data.pages)) throw new Error('Not a design file');
            const { pages, assets, activePage } = parsed.data;
            return addDesign({ title: parsed.data.title || title, pages, assets, activePage });
        } catch (error) { console.warn('Design: import failed', error); toast(error?.key ? t(error.key) : t('failed_import_file'), 'error'); }
    }

    /* ================================================================ design actions (sidebar, topbar) */
    function togglePin(design) { design.pinned = !design.pinned; touch(design); renderLists(); }
    async function rename(design) {
        if (isViewOnly(design)) { toast(t('collab_view_only_toast')); return; }
        const name = await promptText(t('sheets_rename_sheet'), design.title);
        if (!name || !designs.includes(design)) return;
        design.title = name.slice(0, 200);
        touch(design);
        renderLists();
        if (ed.design === design) { $('editableTitle').textContent = design.title; updateTitle(); }
        syncedToast(t('saved'));
    }
    function duplicate(design) {
        const copy = clone(PERSISTED(design));
        // A copy is a new private design, not the shared one.
        for (const key of ['id', 'collab', 'locked', 'lockPassphraseHash', 'lockPreventViewing', 'pinned', 'created', 'updatedAt']) delete copy[key];
        copy.title = t('sheets_copy_of', { name: design.title });
        const fresh = normalizeDesign(copy);
        designs.unshift(fresh);
        touch(fresh);
        flush();
        renderLists();
        syncedToast(t('saved'));
    }
    function trash(design) {
        if (ed.design === design) goHome();
        design.trashed = true;
        design.trashedAt = Date.now();
        touch(design);
        renderLists();
        syncedToast(t('sheets_moved_to_trash'));
    }
    function restore(design, quiet) { design.trashed = false; delete design.trashedAt; touch(design); if (!quiet) { renderLists(); syncedToast(t('design_restored')); } }
    async function deleteForever(design, quiet) {
        if (!quiet && !(await confirmDelete(t('design_delete_forever')))) return;
        window.removeOmniDesignFromFolders?.(design);
        if (ed.design === design) goHome();
        designs = designs.filter(d => d !== design);
        dirty.delete(design.id);
        await removeRecord(design.id).catch(error => console.error(error));
        if (quiet) return;
        renderLists();
        syncSoon();
    }
    function openMoveToWorkspace(design, anchor, point) {
        const current = design.workspaceId || PERSONAL;
        openMenu(anchor, [{ heading: t('move_to_workspace') }, ...workspaces().map(ws => ({
            icon: ws.id === current ? 'radio_button_checked' : 'radio_button_unchecked', label: workspaceLabel(ws), checked: ws.id === current,
            action() {
                if (ws.id === current) return;
                window.removeOmniDesignFromFolders?.(design, ws.id);
                design.workspaceId = ws.id;
                touch(design);
                if (ed.design === design && ws.id !== activeWorkspace().id) goHome();
                renderLists();
                syncedToast(t('sheets_moved_workspace', { name: workspaceLabel(ws) }));
            }
        }))], point);
    }
    const whenOpen = async (design, action) => { if (ed.design !== design || !isActive()) { openRoute(design.id); await show(design.id); } action(); };
    function designMenu(design, anchor, point) {
        openMenu(anchor, [
            { icon: 'open_in_new', label: t('open'), action: () => openRoute(design.id) },
            { icon: 'drive_file_rename_outline', label: t('sheets_rename_sheet'), action: () => rename(design) },
            { icon: design.pinned ? 'keep_off' : 'push_pin', label: t(design.pinned ? 'design_unpin' : 'design_pin'), action: () => togglePin(design) },
            { icon: 'content_copy', label: t('Make a Copy'), action: () => duplicate(design) },
            { icon: 'drive_file_move', label: t('move_to_folder'), action: () => window.moveOmniDesignToFolder?.(design) },
            { icon: 'workspaces', label: t('move_to_workspace'), action: () => openMoveToWorkspace(design, anchor, point) },
            { icon: 'download', label: t('design_export'), action: () => whenOpen(design, openExport) },
            { sep: true },
            { icon: 'delete', label: t('delete'), danger: true, action: () => trash(design) }
        ], point);
    }
    function sidebarItem(design) {
        const el = document.createElement('div');
        el.className = 'sidebarnav__item document-item' + (ed.design === design && isActive() ? ' is-current' : '');
        el.dataset.designId = design.id;
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        const pin = t(design.pinned ? 'design_unpin' : 'design_pin'), more = t('more_options');
        el.innerHTML = `<div class="document-item-main"><icon aria-hidden="true">${design.collab?.id ? 'share' : 'design_services'}</icon><div class="menu-text"></div></div><div class="document-item-actions"><button class="document-action-btn document-pin-action${design.pinned ? ' is-active' : ''}" type="button" data-act="pin" aria-label="${esc(pin)}" data-tooltip="${esc(pin)}"><icon>${design.pinned ? 'keep_off' : 'push_pin'}</icon></button><button class="document-action-btn document-more-action" type="button" data-act="more" aria-haspopup="menu" aria-label="${esc(more)}" data-tooltip="${esc(more)}"><icon>more_horiz</icon></button></div>`;
        el.querySelector('.menu-text').textContent = design.title;
        el.setAttribute('aria-label', design.title + ', ' + t('design_designs'));
        el.addEventListener('click', event => {
            const act = event.target.closest('[data-act]');
            if (act) { event.stopPropagation(); if (act.dataset.act === 'pin') togglePin(design); else designMenu(design, act); return; }
            openRoute(design.id);
            window.hideSidebarIfMobile?.();
        });
        el.addEventListener('keydown', event => { if (event.target === el && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopPropagation(); el.click(); } });
        el.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); designMenu(design, null, { x: event.clientX, y: event.clientY }); });
        return el;
    }
    function trashCard(design) {
        const card = document.createElement('article');
        card.className = 'mu-group omni-workspace-entry';
        card.dataset.designId = design.id;
        card.innerHTML = `<div class="omni-workspace-item"><span class="mu-icon-circle" aria-hidden="true">${icon('design_services')}</span><div class="mu-row-info"><h2 class="mu-h-title"></h2><span class="mu-muted"></span></div></div>
            <div class="omni-workspace-actions"><button type="button" class="mu-btn" data-act="restore">${icon('restore')}${esc(t('design_restore'))}</button><button type="button" class="mu-btn mu-btn-danger-outline" data-act="delete">${icon('delete_forever')}${esc(t('delete_forever'))}</button></div>`;
        card.querySelector('h2').textContent = design.title;
        card.querySelector('.mu-muted').textContent = t('design_designs') + ' · ' + formatDateTime(design.trashedAt || design.updatedAt);
        card.querySelector('[data-act=restore]').addEventListener('click', () => restore(design));
        card.querySelector('[data-act=delete]').addEventListener('click', () => deleteForever(design));
        return card;
    }

    /* ---------------------------------------------------------------- lock, versions, info */
    function updatePin() {
        const b = $('pinDocumentBtn');
        if (!b || !ed.design) return;
        const label = t(ed.design.pinned ? 'design_unpin' : 'design_pin');
        b.classList.toggle('active', ed.design.pinned);
        b.setAttribute('aria-label', label);
        b.setAttribute('data-tooltip', label);
    }
    function updateLock() {
        const b = $('lockDocumentBtn'), locked = isLocked(ed.design), label = t(locked ? 'design_unlock_file' : 'design_lock_file'), hide = isHidden(ed.design), overlay = byId('designLockOverlay');
        b.textContent = locked ? 'lock_open' : 'lock';
        b.classList.toggle('active', locked);
        b.setAttribute('aria-label', label);
        b.setAttribute('data-tooltip', label);
        byId('designWorkspace').classList.toggle('is-lock-hidden', hide);
        overlay.hidden = !hide;
        overlay.querySelector('p').textContent = t('design_locked_toast');
        overlay.querySelector('button span:last-child').textContent = t('design_unlock_file');
        if (locked) finishEditing();
        stage()?.setTool('select');
        stage()?.render();
        refreshHard();
        setStatus();
    }
    function openLock() {
        const design = ed.design;
        if (!design || typeof window.showLockDocumentModal !== 'function') return;
        finishEditing();
        window.showLockDocumentModal(design, { kind: 'design', allowRelock: true, allowRemove: true, save: () => { touch(design); return flush(); }, onChange: () => { if (ed.design === design) updateLock(); renderLists(); } });
    }
    byId('designLockOverlay').querySelector('button').addEventListener('click', openLock);
    const lastVersion = new Map();
    async function saveVersion(design, force) {
        if (!force && Date.now() - (lastVersion.get(design.id) || 0) < 10 * 60 * 1000) return;
        lastVersion.set(design.id, Date.now());
        const connection = await database();
        if (!connection) return;
        const time = Date.now(), record = { id: makeId(), designId: design.id, time, ...(await encrypt({ title: design.title, pages: design.pages, assets: design.assets })) };
        const tx = connection.transaction('versions', 'readwrite');
        tx.objectStore('versions').put(record);
        await finished(tx);
    }
    async function openVersions() {
        const design = ed.design;
        if (!design || isHidden(design)) { blocked(); return; }
        finishEditing();
        await flush();
        const connection = await database();
        const records = connection ? (await request(connection.transaction('versions').objectStore('versions').index('designId').getAll(design.id))).sort((a, b) => b.time - a.time) : [];
        if (ed.design !== design) return;
        const choice = await dialog({
            icon: 'history', title: t('version_history'), wide: true,
            html: `<p class="mu-muted">${esc(t('sheets_version_desc'))}</p><div class="mu-group ds-versions mu-scroll">${records.length ? records.map((record, i) => `<div class="mu-row"><span class="mu-row-title">${esc(formatDateTime(record.time))}</span><button type="button" class="mu-btn" data-act="${i}">${esc(t('restore_this_version'))}</button></div>`).join('') : `<div class="mu-row"><span>${esc(t('no_versions_saved_yet'))}</span></div>`}</div>` + actionsHtml(button('save', t('sheets_save_version'), 'mu-btn-primary', 'bookmark_add')),
            setup: wireActs
        });
        if (choice === null || ed.design !== design) return;
        try {
            await saveVersion(PERSISTED(design), true); // the current state stays restorable
            if (choice === 'save') { toast(t('sheets_version_saved'), 'success'); return; }
            if (blocked()) return;
            const version = normalizeDesign({ ...(await decrypt(records[Number(choice)])), id: design.id });
            Object.assign(design.assets, version.assets);
            design.pages = version.pages;
            showPage(design.pages.some(p => p.id === ed.page.id) ? ed.page.id : design.pages[0].id);
            commit();
            toast(t('version_restored'), 'success');
        } catch (error) { console.error(error); toast(t('design_save_failed'), 'error'); }
    }
    const countObjects = design => { const count = list => list.reduce((sum, o) => sum + (Array.isArray(o.children) && o.type === 'group' ? count(o.children) : 1), 0); return design.pages.reduce((sum, page) => sum + count(page.objects), 0); };
    function openInfo() {
        const d = ed.design;
        if (!d) return;
        const row = (name, title, value) => `<div class="mu-row"><span class="mu-icon-circle">${icon(name)}</span><div class="mu-row-info ds-info"><span class="mu-row-title">${esc(title)}</span><span class="mu-row-subtitle">${esc(value)}</span></div></div>`;
        dialog({ icon: 'info', title: t('design_info'), html: `<div class="mu-group">${row('edit_calendar', t('sheets_updated'), formatDateTime(d.updatedAt))}${row('draft', t('design_pages'), num(d.pages.length))}${row('category', t('design_objects'), num(countObjects(d)))}${row('lock', t('encryption'), protection())}</div>` });
    }

    /* ================================================================ topbar (OmniWrite's own layout rules) */
    let topbarSignature = '', topbarMore = [];
    function applyTopbar() {
        const navbar = byId(PAGE_ID)?.querySelector('.navbar');
        if (!navbar || !isActive() || typeof window.getOmniEditorTopbarConfig !== 'function') return;
        const left = navbar.querySelector('.navbar__left'), right = navbar.querySelector('.navbar__right');
        const node = key => (key === 'toggleSidebar' ? navbar.querySelector('#toggleSidebar') : $(key));
        // Split view and reading aloud have no button here, so they drop out of the shared layout.
        const config = window.getOmniEditorTopbarConfig(navbar.getBoundingClientRect().width || innerWidth).filter(entry => { const el = node(entry.key); return el && navbar.contains(el); });
        const signature = JSON.stringify(config.map(entry => [entry.key, entry.location]));
        if (signature === topbarSignature) return;
        topbarSignature = signature;
        topbarMore = config.filter(entry => entry.location === 'more' && entry.key !== 'moreEditorBtn').map(entry => entry.key);
        for (const entry of config) {
            const el = node(entry.key), place = entry.required && ['hidden', 'more'].includes(entry.location) ? 'right' : entry.location;
            el.style.display = place === 'hidden' || place === 'more' ? 'none' : '';
            if (el.tagName === 'ICON') el.classList.toggle('liquid-glass', place === 'left');
            if (place === 'left') left.appendChild(el); else if (place === 'right') right.appendChild(el);
        }
    }
    const press = (id, action) => {
        const el = $(id);
        el.addEventListener('click', event => { event.stopPropagation(); if (ed.design) action(el); });
        if (el.tagName !== 'BUTTON') el.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); el.click(); } });
    };
    press('previewBtn', openPreview);
    press('pinDocumentBtn', () => togglePin(ed.design));
    press('lockDocumentBtn', openLock);
    press('versionHistoryBtn', openVersions);
    press('documentInfoBtn', openInfo);
    press('downloadDocumentBtn', openExport);
    press('shareDocumentBtn', shareDesign);
    press('savingStatusPill', () => window.showSavingStatusModal?.({ status: $('savingStatus').textContent, protection: protection(), icon: $('savingStatusIcon').textContent, countLabelKey: 'design_objects', count: num(countObjects(ed.design)), queue: saving ? t('saving') : dirty.size ? t('queued') : t('clear') }));
    press('moreEditorBtn', anchor => {
        const d = ed.design, locked = isLocked(d);
        openMenu(anchor, [
            topbarMore.includes('previewBtn') && { icon: 'visibility', label: t('Preview'), action: openPreview },
            { icon: 'info', label: t('design_info'), action: openInfo },
            { icon: 'drive_file_rename_outline', label: t('sheets_rename_sheet'), disabled: cannotEdit(d), action: () => rename(d) },
            { icon: d.pinned ? 'keep_off' : 'push_pin', label: t(d.pinned ? 'design_unpin' : 'design_pin'), action: () => togglePin(d) },
            { icon: 'content_copy', label: t('Make a Copy'), disabled: locked, action: () => duplicate(d) },
            { icon: 'history', label: t('version_history'), action: openVersions },
            { icon: locked ? 'lock_open' : 'lock', label: t(locked ? 'design_unlock_file' : 'design_lock_file'), action: openLock },
            { icon: 'drive_file_move', label: t('move_to_folder'), action: () => window.moveOmniDesignToFolder?.(d) },
            { icon: 'workspaces', label: t('move_to_workspace'), action: () => openMoveToWorkspace(d, anchor, { align: 'end' }) },
            { icon: 'download', label: t('design_export'), disabled: locked, action: openExport },
            { icon: 'share', label: t('Share'), disabled: locked, action: shareDesign },
            window.OmniCollab?.canReport('design', d) && { icon: 'flag', label: t('collab_report'), action: () => window.OmniCollab.openReport('design') },
            { icon: 'print', label: t('print'), hint: 'Ctrl+P', disabled: locked, action: printDesign },
            { sep: true },
            { icon: 'delete', label: t('delete'), danger: true, action: () => trash(d) }
        ], { align: 'end' });
    });
    const titleEl = $('editableTitle');
    titleEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); titleEl.blur(); } else if (event.key === 'Escape') { titleEl.textContent = ed.design?.title || ''; titleEl.blur(); } });
    titleEl.addEventListener('paste', event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); });
    titleEl.addEventListener('blur', () => {
        const d = ed.design;
        if (!d) return;
        const name = titleEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 200);
        if (name && name !== d.title && !blocked()) { d.title = name; updateTitle(); touch(d); renderLists(); }
        titleEl.textContent = d.title;
    });

    /* ================================================================ language, theme, start */
    function retranslate() {
        const page = byId(PAGE_ID);
        page.querySelectorAll('[data-ds-i18n]').forEach(el => { el.textContent = t(el.dataset.dsI18n); });
        page.querySelectorAll('[data-ds-label]').forEach(el => { const label = t(el.dataset.dsLabel); el.setAttribute('aria-label', label); if (el.hasAttribute('data-tooltip')) el.setAttribute('data-tooltip', label); });
        document.querySelectorAll('[data-ds-global]').forEach(el => { el.textContent = t(el.dataset.dsGlobal); });
        if (!ed.page) return;
        buildToolbar();
        renderPages();
        updatePin();
        updateLock();
        updateZoom();
    }
    new MutationObserver(() => { retranslate(); renderLists(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    let light = document.body.classList.contains('omni-light-mode');
    new MutationObserver(() => { const now = document.body.classList.contains('omni-light-mode'); if (now !== light) { light = now; stage()?.render(); } }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    async function start() {
        retranslate();
        // OmniWrite's scroll arrows may finish loading after this script.
        const arrows = () => window.setupOmniToolbarScrollControls?.(toolbar);
        if (document.readyState === 'complete') arrows(); else addEventListener('load', arrows, { once: true });
        window.OmniWriteLanguages?.load(currentLang()).then(retranslate).catch(() => {});
        await initStorage();
        if (window.MunetiosAccount) setupSync(); else addEventListener('load', setupSync, { once: true });
        renderLists();
        // The template gallery may have opened before this script was ready.
        if (window.omniTemplateKind === 'design' && byId('templatesApp')?.classList.contains('active')) window.renderTemplatesList?.('');
        const match = /\/design\/([A-Za-z0-9._-]+)$/.exec(location.hash);
        if (match) show(match[1]);
        addEventListener('storage', event => { if (event.key === 'omniwrite-active-workspace' || event.key === 'omniwrite-workspaces') renderLists(); if (/topbar/i.test(event.key || '')) { topbarSignature = ''; applyTopbar(); } });
    }

    /* ================================================================ live collaboration (../collab.js) */
    const collabLayer = document.createElement('div');
    collabLayer.className = 'ds-collab-layer';
    byId('designStage').insertBefore(collabLayer, quick);
    // Changes from other people wait while a drag, a slider, or typing is in progress.
    let controlHeld = false;
    for (const el of [panel, quick]) el.addEventListener('pointerdown', () => { controlHeld = true; });
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { setTimeout(() => { controlHeld = false; }); }, true);
    addEventListener('blur', () => { controlHeld = false; });
    const isBusy = design => ed.design === design && (controlHeld || !!stage()?.isBusy() || !!stage()?.isEditing());
    const parsedPages = new WeakMap();
    const parsedPage = entry => { if (!parsedPages.has(entry)) parsedPages.set(entry, JSON.parse(entry.text)); return parsedPages.get(entry); };
    // What is shared: the title, the pages as last committed (not a half-finished drag), and the pictures and
    // models they use. Uploaded ones are shared as references. The camera and the open page stay personal.
    function sharedState(design) {
        const texts = ed.design === design ? ed.committed.pages : design.pages.map(page => ({ id: page.id, text: pageText(page) }));
        const refs = design.collab?.assets || {}, used = texts.map(entry => entry.text).join();
        const assets = {};
        for (const id of [...new Set([...Object.keys(refs), ...Object.keys(design.assets)])].sort()) if (used.includes(id)) assets[id] = refs[id] || design.assets[id];
        return { title: design.title, pages: texts.map(parsedPage), assets };
    }
    function applyShared(design, next) {
        if (isBusy(design)) return false;
        for (const [id, value] of Object.entries(isRecord(next.assets) ? next.assets : {})) {
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof value !== 'string') continue;
            if (!window.OmniDesignMerge.isReference(value)) design.assets[id] ??= value;
            else if (design.collab) (design.collab.assets ||= {})[id] = value;
        }
        const open = ed.design === design, before = open ? ed.committed : null, activeId = open ? ed.page.id : design.activePage, index = design.pages.findIndex(page => page.id === activeId);
        const current = new Map(design.pages.map(page => [page.id, page])), wasKind = open && ed.page.kind;
        let changed = false;
        const incoming = clone(Array.isArray(next.pages) ? next.pages : []);
        design.pages = (incoming.length ? safePages(incoming) : design.pages).map(fresh => {
            const page = current.get(fresh.id);
            if (!page) return fresh;
            const camera = page.camera;
            if (pageText(page) === pageText(fresh)) return page;
            // The page stays the same object, so an open dialog or menu keeps working on it.
            for (const key of Object.keys(page)) delete page[key];
            Object.assign(page, fresh);
            delete page.camera;
            if (camera && page.kind === '3d') page.camera = camera;
            if (page.id === activeId) changed = true;
            return page;
        });
        design.title = String(next.title || t('design_untitled')).slice(0, 200);
        if (!design.pages.some(page => page.id === design.activePage)) design.activePage = design.pages[Math.min(Math.max(index, 0), design.pages.length - 1)].id;
        if (open) {
            if (!design.pages.includes(ed.page) || ed.page.kind !== wasKind) showPage(design.activePage);
            else if (changed) stage().setPage(ed.page);
            ed.committed = snapshot(before);
            if (!sameSnapshot(before, ed.committed)) {
                noteShared(ed.undo, before, ed.committed);
                noteShared(ed.redo, before, ed.committed);
                renderPages();
                queueThumbnails();
            }
            const titleEl = $('editableTitle');
            if (document.activeElement !== titleEl && titleEl.textContent !== design.title) titleEl.textContent = design.title;
            updateTitle();
            refresh();
        }
        touch(design);
        renderLists();
        return true;
    }
    const layerOf = (pageId, id) => (ed.page?.id === pageId ? stage().layers().find(layer => layer.id === id) : null);
    const collab = {
        current: () => (isActive() && ed.design ? ed.design : null),
        all: () => designs,
        isLocked, isEditing: isBusy, snapshot: sharedState, apply: applyShared,
        setReadOnly(design, readOnly) {
            if (!design || viewOnly.has(design.id) === !!readOnly) return;
            if (readOnly) viewOnly.add(design.id); else viewOnly.delete(design.id);
            if (ed.design !== design) return;
            if (readOnly) finishEditing();
            stage().setTool('select');
            stage().render();
            refreshHard();
        },
        async create({ title, pages, assets, collab: meta, open = true }) {
            await ready;
            if (!canWrite()) return null;
            const refs = Object.fromEntries(Object.entries(assets || {}).filter(([, value]) => window.OmniDesignMerge.isReference(value)));
            const design = normalizeDesign({ title, pages, assets: Object.fromEntries(Object.entries(assets || {}).filter(([id]) => !refs[id])), workspaceId: activeWorkspace().id });
            design.collab = Object.assign({}, meta, { localId: design.id, assets: refs });
            designs.unshift(design);
            touch(design);
            flush();
            renderLists();
            if (open) openRoute(design.id);
            return design;
        },
        open: openRoute,
        save(design) { touch(design); if (ed.design === design) refresh(); },
        refreshLibrary: renderLists,
        addToLibrary(design) {
            if (!canWrite()) return false;
            if (design.collab.savedToDocuments === false) design.workspaceId = activeWorkspace().id;
            design.collab.savedToDocuments = true;
            return true;
        },
        // Pictures and models that are shared but not on this device yet: [[id, reference]].
        missingAssets: design => { const used = design.pages.map(pageText).join(); return Object.entries(design.collab?.assets || {}).filter(([id]) => design.assets[id] === undefined && used.includes(id)); },
        addAssets(design, entries) {
            for (const [id, value] of entries) if (typeof value === 'string') design.assets[id] ??= value;
            touch(design);
            if (ed.design !== design) return;
            thumbs.clear();
            queueThumbnails();
            const show = () => { if (ed.design !== design) return; if (isBusy(design)) setTimeout(show, 300); else stage().setPage(ed.page); };
            show();
        },
        // Comments and other people's selections
        selection() { const ids = ed.page ? stage().getSelection() : []; return ids.length ? { pageId: ed.page.id, ids } : null; },
        activePageId: () => ed.page?.id || null,
        hasObject: (design, pageId, id) => { const inside = list => list.some(o => o.id === id || (Array.isArray(o.children) && inside(o.children))); return design.pages.some(page => page.id === pageId && inside(page.objects)); },
        layerName: (pageId, id) => layerOf(pageId, id)?.name || '',
        objectName: (object, kind) => engineOf({ kind }).layerName(object, t), // also for objects that aren't open (suggestions)
        pageName(design, pageId) { const index = design.pages.findIndex(page => page.id === pageId); return index < 0 ? '' : pageLabel(design.pages[index], index); },
        pageLabel,
        overlayLayer: () => collabLayer,
        boxOf: (pageId, ids) => (ed.page?.id === pageId ? stage().boxOf(ids) : null),
        select(pageId, id) {
            if (!ed.design?.pages.some(page => page.id === pageId)) return;
            if (ed.page.id !== pageId) showPage(pageId);
            if (id) stage().select([id]);
            refresh();
        }
    };

    /* ================================================================ Munetios Drive (../drive-bridge.js) */
    // Only the owner's unlocked designs are saved to Drive. Returns null for the others.
    function driveTitle(id, accountId) {
        const design = findDesign(id), owner = window.MunetiosAccount.cloudOwner('omniwrite-designs'), meta = design?.collab;
        if (!design || design.trashed || design.locked || (owner && owner !== accountId) ||
            (meta && (meta.role !== 'owner' || meta.inaccessible || (meta.viewerAccountId !== undefined && meta.viewerAccountId !== accountId)))) return null;
        return allWorkspaces().find(ws => ws.id === design.workspaceId)?.locked ? null : design.title;
    }
    function exportDriveDesign(id) {
        const design = findDesign(id);
        if (!design || design.trashed || design.locked) return null;
        const { title, pages } = sharedState(design), used = JSON.stringify(pages);
        if (collab.missingAssets(design).length) return null; // still loading from a shared design
        // Turning a 3D view or switching pages isn't an edit, so neither makes a new version in Drive.
        return window.OmniNativeFiles.encode('mdesign', { title, pages, assets: Object.fromEntries(Object.entries(design.assets).filter(([key]) => used.includes(key))) });
    }

    /* ================================================================ API used by OmniWrite */
    window.OmniDesign = {
        ready, t,
        get designs() { return designs; },
        get editor() { return ed; },
        get stage() { return stage(); },
        list: liveDesigns,
        trashed: trashedDesigns,
        find: findDesign,
        search: query => { const q = String(query || '').toLowerCase().trim(); return liveDesigns().filter(d => !q || d.title.toLowerCase().includes(q)); },
        sidebarItem, trashCard, show, onPageChange, isActive,
        open: openRoute,
        create: kind => { if (canWrite()) return addDesign({ pages: [createPage(kind === '3d' ? '3d' : '2d')] }); },
        templates, fillTemplatePreview, createFromTemplate,
        canImport, importFile, collab, driveTitle, exportDriveDesign,
        legacyShare: openShare,
        applyTopbar: () => { topbarSignature = ''; applyTopbar(); },
        restoreAll() { trashedDesigns().forEach(d => restore(d, true)); renderLists(); },
        async deleteAllTrashed() { for (const d of trashedDesigns()) await deleteForever(d, true); renderLists(); syncSoon(); },
        flush
    };
    start();
})();
