/*
 * Munetios Drive bridge for OmniWrite and Sheets.
 *  - /omniwrite/?drive=<file id> opens a Drive file with OmniWrite's own importer (documents, text, Markdown,
 *    DOCX, PDF) or Sheets (MSHEET, XLSX, CSV, TSV). The file is read from Drive with the Munetios session.
 *  - For an editable .mwrite or .msheet, saved editor changes update the Drive file as a new version.
 * The editor remembers the link so reopening a document or workbook can resume sync.
 */
(function () {
    'use strict';
    const params = new URLSearchParams(location.search);
    const requestedId = params.get('drive');
    const idPattern = /^[A-Za-z0-9_-]{22}$/;
    const API = '/api/drive/v1';
    const chunkSize = 8 * 1024 * 1024;
    const editorIdPattern = /^[A-Za-z0-9_.-]{1,191}$/;
    const STRINGS = {
        'en-US': ['Opened from Munetios Drive', 'Save to Drive', 'Saved to Drive as a new version', "Couldn't save to Drive. Try again", "Couldn't open the file from Drive. Try again", 'Try again', "A newer version is on Drive. Your edits are saved in this editor.", "Saved to Drive"],
        'en-GB': ['Opened from Munetios Drive', 'Save to Drive', 'Saved to Drive as a new version', 'Could not save to Drive. Try again', 'Could not open the file from Drive. Try again', 'Try again', "A newer version is on Drive. Your edits are saved in this editor.", "Saved to Drive"],
        'es-419': ['Abierto desde Munetios Drive', 'Guardar en Drive', 'Se guardó en Drive como una versión nueva', 'No se pudo guardar en Drive. Vuelve a intentarlo', 'No se pudo abrir el archivo desde Drive. Vuelve a intentarlo', 'Volver a intentar', "Hay una versi?n m?s reciente en Drive. Tus cambios est?n guardados en este editor.", "Guardado en Drive"],
        'es-ES': ['Abierto desde Munetios Drive', 'Guardar en Drive', 'Se ha guardado en Drive como una versión nueva', 'No se ha podido guardar en Drive. Vuelve a intentarlo', 'No se ha podido abrir el archivo desde Drive. Vuelve a intentarlo', 'Volver a intentarlo', "Hay una versi?n m?s reciente en Drive. Tus cambios est?n guardados en este editor.", "Guardado en Drive"],
        'es-US': ['Abierto desde Munetios Drive', 'Guardar en Drive', 'Se guardó en Drive como una versión nueva', 'No se pudo guardar en Drive. Vuelve a intentarlo', 'No se pudo abrir el archivo desde Drive. Vuelve a intentarlo', 'Volver a intentar', "Hay una versi?n m?s reciente en Drive. Tus cambios est?n guardados en este editor.", "Guardado en Drive"],
        'fr-FR': ['Ouvert depuis Munetios Drive', 'Enregistrer dans Drive', 'Enregistré dans Drive comme nouvelle version', "Impossible d'enregistrer dans Drive. Réessayez", "Impossible d'ouvrir le fichier depuis Drive. Réessayez", 'Réessayer', "Une version plus r?cente est disponible dans Drive. Vos modifications sont enregistr?es dans cet ?diteur.", "Enregistr? dans Drive"],
        'fr-CA': ['Ouvert depuis Munetios Drive', 'Enregistrer dans Drive', 'Enregistré dans Drive comme nouvelle version', "Impossible d'enregistrer dans Drive. Réessayez", "Impossible d'ouvrir le fichier depuis Drive. Réessayez", 'Réessayer', "Une version plus r?cente est disponible dans Drive. Vos modifications sont enregistr?es dans cet ?diteur.", "Enregistr? dans Drive"],
        de: ['Aus Munetios Drive geöffnet', 'In Drive speichern', 'Als neue Version in Drive gespeichert', 'Speichern in Drive fehlgeschlagen. Versuche es noch einmal', 'Die Datei konnte nicht aus Drive geöffnet werden. Versuche es noch einmal', 'Noch einmal versuchen', "In Drive gibt es eine neuere Version. Deine ?nderungen sind in diesem Editor gespeichert.", "In Drive gespeichert"],
        it: ['Aperto da Munetios Drive', 'Salva su Drive', 'Salvato su Drive come nuova versione', 'Impossibile salvare su Drive. Riprova', 'Impossibile aprire il file da Drive. Riprova', 'Riprova', "Su Drive ? disponibile una versione pi? recente. Le modifiche sono salvate in questo editor.", "Salvato su Drive"],
        'pt-BR': ['Aberto pelo Munetios Drive', 'Salvar no Drive', 'Salvo no Drive como uma nova versão', 'Não foi possível salvar no Drive. Tente novamente', 'Não foi possível abrir o arquivo do Drive. Tente novamente', 'Tentar novamente', "H? uma vers?o mais recente no Drive. Suas altera??es foram salvas neste editor.", "Salvo no Drive"],
        'pt-PT': ['Aberto a partir do Munetios Drive', 'Guardar no Drive', 'Guardado no Drive como uma nova versão', 'Não foi possível guardar no Drive. Tente novamente', 'Não foi possível abrir o ficheiro do Drive. Tente novamente', 'Tentar novamente', "H? uma vers?o mais recente no Drive. As suas altera??es est?o guardadas neste editor.", "Guardado no Drive"],
        'zh-CN': ['已从 Munetios Drive 打开', '保存到 Drive', '已作为新版本保存到 Drive', '无法保存到 Drive。请重试', '无法从 Drive 打开文件。请重试', '重试', "Drive ??????????????????????", "???? Drive"],
        'zh-TW': ['已從 Munetios Drive 開啟', '儲存到 Drive', '已儲存為 Drive 中的新版本', '無法儲存到 Drive。請再試一次', '無法從 Drive 開啟檔案。請再試一次', '再試一次', "Drive ??????????????????????", "???? Drive"],
        ko: ['Munetios Drive에서 열었습니다', 'Drive에 저장', 'Drive에 새 버전으로 저장했습니다', 'Drive에 저장하지 못했습니다. 다시 시도하세요', 'Drive에서 파일을 열지 못했습니다. 다시 시도하세요', '다시 시도', "Drive? ?? ??? ????. ????? ? ???? ???????.", "Drive? ???"],
        ar: ['تم الفتح من Munetios Drive', 'الحفظ في Drive', 'تم الحفظ في Drive كإصدار جديد', 'تعذّر الحفظ في Drive. حاول مرة أخرى', 'تعذّر فتح الملف من Drive. حاول مرة أخرى', 'إعادة المحاولة', "???? ????? ???? ??? Drive. ???????? ?????? ?? ??? ??????.", "?? ????? ?? Drive"],
        hi: ['Munetios Drive से खोला गया', 'Drive में सेव करें', 'Drive में नए वर्शन के तौर पर सेव किया गया', 'Drive में सेव नहीं किया जा सका. फिर से कोशिश करें', 'Drive से फ़ाइल नहीं खोली जा सकी. फिर से कोशिश करें', 'फिर से कोशिश करें', "Drive ?? ?? ??? ????? ??? ???? ????? ?? ????? ??? ??? ????", "Drive ??? ??? ???? ???"],
        co: ['Apertu da Munetios Drive', 'Arregistrà in Drive', 'Arregistratu in Drive cum’è una versione nova', 'Impussibule d’arregistrà in Drive. Pruvate torna', 'Impussibule d’apre u schedariu da Drive. Pruvate torna', 'Pruvà torna', "Una versione pi? recente h? nant'? Drive. E vostre mudificazioni s? arregistrate in st'editore.", "Arregistratu in Drive"],
    };
    function strings() {
        const lang = (document.documentElement.lang || navigator.language || 'en-US').toLowerCase();
        const keys = Object.keys(STRINGS);
        const exact = keys.find(key => key.toLowerCase() === lang);
        if (exact) return STRINGS[exact];
        if (lang === 'es-mx' || (lang.startsWith('es-') && lang !== 'es-es')) return STRINGS['es-419'];
        if (lang.startsWith('pt')) return STRINGS['pt-BR'];
        if (lang === 'zh-hk' || lang === 'zh-mo') return STRINGS['zh-TW'];
        if (lang.startsWith('en-') && lang !== 'en-us') return STRINGS['en-GB'];
        const base = keys.find(key => key.split('-')[0] === lang.split('-')[0]);
        return STRINGS[base] || STRINGS['en-US'];
    }
    const toast = (text, type, actions) => (window.MunetiosUI?.toast ? window.MunetiosUI.toast(text, { type, actions }) : window.showToast?.(text, { type }));
    const waitFor = (test, timeout = 20000) => new Promise((resolve, reject) => {
        const started = Date.now();
        (function check() { const value = test(); if (value) return resolve(value); if (Date.now() - started > timeout) return reject(new Error('timeout')); setTimeout(check, 100); })();
    });
    const sha256Hex = async buffer => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
    const compositeHash = hashes => sha256Hex(new TextEncoder().encode(hashes.join('')));
    async function uploadHash(blob) {
        const hashes = [];
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            hashes.push(await sha256Hex(await blob.slice(offset, offset + chunkSize).arrayBuffer()));
        }
        return compositeHash(hashes);
    }
    const links = window.MunetiosDriveEditorLinks;
    if (!links) return;
    const account = () => window.MunetiosAccount?.state;
    const activeAccount = id => id && account()?.account?.id === id && !account().revocation;
    const bindings = new Map();
    const publishing = new Map();
    const importedCopies = new Set();
    let openingDrive = false;
    const refreshStatus = () => window.dispatchEvent(new Event('omni-drive-status'));
    const editable = item => item.role === 'owner' || item.role === 'editor';
    const editorRoute = () => location.hash.match(/\/(sheet|document)\/([^/]+)$/);
    window.OmniDriveSavingStatus = sheet => {
        const route = editorRoute();
        const accountId = account()?.account?.id;
        if (!route || (route[1] === 'sheet') !== sheet || !activeAccount(accountId)) return null;
        const key = accountId + ':' + route[2];
        return bindings.get(key)?.status() || publishing.get(key)?.status;
    };
    const ready = async sheet => {
        if (sheet) await (await waitFor(() => window.OmniSheets)).ready;
        else await window.OmniDriveDocumentsReady;
    };
    function driveFetch(path, accountId, options = {}) {
        return fetch(API + path, {
            ...options, credentials: 'same-origin', cache: 'no-store',
            headers: { ...options.headers, 'x-munetios-drive-account': accountId },
        });
    }
    async function getItem(id, accountId) {
        const meta = await driveFetch('/items/' + id, accountId);
        if (!meta.ok) throw new Error('meta');
        const { item } = await meta.json();
        if (item.locked || item.kind !== 'file') throw new Error('unsupported');
        return item;
    }
    async function snapshot(sheet, editorId, manual = false) {
        if (sheet) return window.OmniSheets.exportDriveWorkbook(editorId, manual);
        const data = await window.OmniExportDriveDocument(editorId);
        return data ? window.OmniNativeFiles.encode('mwrite', data) : null;
    }
    function editorTitle(sheet, editorId, accountId) {
        return sheet ? window.OmniSheets?.driveTitle(editorId, accountId) : window.OmniDriveDocumentTitle?.(editorId, accountId);
    }
    function driveName(title, sheet) {
        const ext = sheet ? '.msheet' : '.mwrite';
        const stem = title.replace(/[\\/\u0000-\u001f\u007f]/g, ' ').trim() || 'Untitled';
        const base = stem.toLowerCase().endsWith(ext) ? stem.slice(0, -ext.length) : stem;
        return [...base].slice(0, 255 - ext.length).join('') + ext;
    }
    function clearRequest() {
        const url = new URL(location.href);
        url.searchParams.delete('drive');
        url.searchParams.delete('driveLatest');
        history.replaceState(null, '', url);
    }

    async function openFromDrive() {
        if (openingDrive) return;
        openingDrive = true;
        const [opened, , , , failed, again] = strings();
        try {
            const id = requestedId;
            const accountId = account().account?.id;
            const item = await getItem(id, accountId);
            if (!activeAccount(accountId)) return;
            const sheet = /\.(msheet|xlsx|csv|tsv)$/i.test(item.name);
            const native = /\.(mwrite|msheet)$/i.test(item.name);
            await ready(sheet);
            if (!activeAccount(accountId)) return;
            const previous = native && editable(item) && Object.entries(links.list(accountId)).find(([, link]) => link?.driveId === id && link.sheet === sheet);
            if (previous && !params.has('driveLatest')) {
                const [editorId, link] = previous;
                const local = await snapshot(sheet, editorId);
                if (local && (link.version === item.currentVersionId || await links.fingerprint(local) !== link.fingerprint)) {
                    clearRequest();
                    if (sheet) window.OmniSheets.open(editorId);
                    else window.OmniOpenDriveDocument(editorId);
                    bind(item, accountId, editorId, link);
                    return;
                }
            }
            const response = await driveFetch(`/items/${id}/content?version=${encodeURIComponent(item.currentVersionId)}`, accountId);
            if (!response.ok) throw new Error('content');
            let blob = await response.blob();
            if (item.encryption) {
                const encryption = await import('/drive/js/encryption.js');
                const info = await encryption.keyInfo(id, { version: item.currentVersionId });
                if (info.encryption?.keyId !== item.encryption.keyId) throw new Error('encryptionAccessChanged');
                blob = await encryption.decryptFile(blob, info.encryption, info.envelope, info.mime);
            }
            const file = new File([blob], item.name, { type: item.mime || '' });
            if (!activeAccount(accountId)) return;
            let imported;
            if (sheet) {
                const sheets = await waitFor(() => window.OmniSheets);
                await sheets.ready;
                imported = await sheets.importFile(file);
                if (!imported) throw new Error('import');
            } else {
                imported = await (await waitFor(() => window.OmniImportFile))(file);
            }
            if (native && !imported?.id) throw new Error('import');
            if (native && editable(item)) {
                const local = await snapshot(sheet, imported.id);
                const link = { driveId: id, sheet, version: item.currentVersionId, fingerprint: await links.fingerprint(local || blob) };
                if (previous) links.set(accountId, previous[0], null);
                links.set(accountId, imported.id, link);
                bind(item, accountId, imported.id, link, false);
            } else if (imported?.id) {
                importedCopies.add(imported.id);
            }
            clearRequest();
            toast(`${opened}: ${item.name}`, 'success');
        } catch (error) {
            toast(failed, 'error', [{ label: again, onClick: openFromDrive }]);
        } finally {
            openingDrive = false;
        }
    }

    async function resumeOpenEditor() {
        if (new URLSearchParams(location.search).has('drive')) return;
        const route = editorRoute();
        const accountId = window.MunetiosAccount?.state.account?.id;
        if (!route || !activeAccount(accountId)) return;
        const editorId = route[2];
        const link = links.list(accountId)[editorId];
        if (!link) {
            void publishEditor(route[1] === 'sheet', editorId, accountId);
            return;
        }
        if (!idPattern.test(link.driveId) || link.sheet !== (route[1] === 'sheet')) return;
        const key = accountId + ':' + editorId;
        const existing = bindings.get(key);
        if (existing?.driveId === link.driveId || existing === null) return;
        existing?.dispose();
        bindings.set(key, null);
        try {
            await ready(link.sheet);
            const item = await getItem(link.driveId, accountId);
            if (activeAccount(accountId) && editable(item) && links.list(accountId)[editorId]?.driveId === link.driveId) bind(item, accountId, editorId, link);
        } catch { /* The next online or navigation event can reconnect the editor. */ }
        finally { if (!bindings.get(key)) bindings.delete(key); }
    }

    async function publishEditor(sheet, editorId, accountId, edited = false) {
        if (!activeAccount(accountId) || openingDrive || !editorIdPattern.test(editorId) ||
            links.list(accountId)[editorId] || importedCopies.has(editorId)) return;
        const key = accountId + ':' + editorId;
        const previous = publishing.get(key);
        if (previous?.status.icon === 'sync') {
            previous.edited ||= edited;
            return;
        }
        const job = { status: { icon: 'sync' }, sheet, editorId, accountId, edited };
        publishing.set(key, job);
        refreshStatus();
        try {
            await ready(sheet);
            const title = editorTitle(sheet, editorId, accountId);
            if (!title || !activeAccount(accountId) || openingDrive || links.list(accountId)[editorId]) return;
            const blob = await snapshot(sheet, editorId);
            if (!blob || !activeAccount(accountId) || !editorTitle(sheet, editorId, accountId)) return;
            const type = sheet ? 'sheet' : 'document';
            const name = driveName(title, sheet);
            const fingerprint = await links.fingerprint(blob);
            const lookup = async () => {
                const response = await driveFetch(`/editor-files/${type}/${encodeURIComponent(editorId)}`, accountId);
                if (response.status === 404) return null;
                if (!response.ok) throw new Error(response.status === 409 ? 'versionChanged' : 'meta');
                return (await response.json()).item;
            };
            let item = await lookup();
            let current = false;
            let competingCreation = false;
            if (!item) {
                try {
                    item = await uploadVersion({ name, mime: blob.type }, blob, accountId, undefined, { type, id: editorId });
                    current = true;
                } catch (error) {
                    if (error.message !== 'versionChanged') throw error;
                    item = await lookup();
                    if (!item) throw error;
                    competingCreation = true;
                }
            }
            if (!current) current = item.contentHash === await uploadHash(blob);
            if (!activeAccount(accountId) || links.list(accountId)[editorId]) return;
            const link = { driveId: item.id, sheet, version: item.currentVersionId, fingerprint: current ? fingerprint : null,
                autoName: item.name === name ? name : null };
            links.set(accountId, editorId, link);
            bind(item, accountId, editorId, link, current || (job.edited && !competingCreation), current ? 'saved' : 'error');
        } catch (error) {
            job.status = { icon: 'error' };
            if (activeAccount(accountId) && editorRoute()?.[2] === editorId && navigator.onLine && previous?.status.icon !== 'error') {
                const labels = strings();
                toast(error.message === 'versionChanged' ? labels[6] : labels[3], 'error', [
                    { label: labels[5], onClick: () => publishEditor(sheet, editorId, accountId, job.edited) },
                ]);
            }
        } finally {
            if (job.status.icon !== 'error' && publishing.get(key) === job) publishing.delete(key);
            refreshStatus();
        }
    }

    function bind(item, accountId, editorId, link, resume = true, initialPhase = 'saved') {
        const key = accountId + ':' + editorId;
        const existing = bindings.get(key);
        if (existing) return;
        const sheet = link.sheet;
        const [, save, saved, failed, , again, conflict] = strings();
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mu-btn mu-btn-primary omni-drive-save';
        button.setAttribute('aria-label', save);
        button.innerHTML = '<span class="mu-icon" aria-hidden="true">cloud_upload</span><span></span>';
        button.lastChild.textContent = save;
        if (!sheet) Object.assign(button.style, { position: 'fixed', insetInlineEnd: '24px', insetBlockEnd: '24px', zIndex: '1050' });
        let lastSave = Promise.resolve(link.fingerprint);
        let confirmedVersion = item.currentVersionId;
        let timer, changedRemotely = false;
        let revision = 0, phase = resume ? 'pending' : initialPhase;
        const setPhase = value => {
            phase = value;
            refreshStatus();
        };
        const run = (manual = false) => {
            clearTimeout(timer);
            if (changedRemotely) return;
            setPhase('pending');
            lastSave = lastSave.then(async previous => {
                if (changedRemotely) return previous;
                const savingRevision = revision;
                button.disabled = true;
                try {
                    if (!activeAccount(accountId) || links.list(accountId)[editorId]?.driveId !== item.id) return previous;
                    const blob = await snapshot(sheet, editorId, manual);
                    if (!blob) return previous;
                    const hash = await links.fingerprint(blob);
                    const title = link.autoName && editorTitle(sheet, editorId, accountId);
                    if (hash !== previous) {
                        const savedItem = await uploadVersion(item, blob, accountId, link.version);
                        item = savedItem;
                        confirmedVersion = savedItem.currentVersionId;
                        link = { ...link, version: savedItem.currentVersionId, fingerprint: hash };
                        if (links.list(accountId)[editorId]?.driveId === item.id) links.set(accountId, editorId, link);
                        if (manual) toast(saved, 'success');
                    }
                    if (title && item.name === link.autoName && driveName(title, sheet) !== item.name) {
                        const response = await driveFetch('/items/' + item.id, accountId, { method: 'PATCH',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ name: driveName(title, sheet), baseVersion: item.version }),
                        }).catch(() => null);
                        if (response?.ok) {
                            item = (await response.json()).item;
                            link = { ...link, autoName: item.name };
                            if (links.list(accountId)[editorId]?.driveId === item.id) links.set(accountId, editorId, link);
                        }
                    }
                    if (savingRevision === revision) {
                        setPhase(link.version === confirmedVersion ? 'saved' : 'error');
                    }
                    return hash;
                } catch (error) {
                    changedRemotely = error.message === 'versionChanged';
                    setPhase('error');
                    toast(changedRemotely ? conflict : failed, 'error', [{
                        label: again,
                        onClick: () => changedRemotely ? window.open('/omniwrite/?drive=' + item.id + '&driveLatest=1', '_blank', 'noopener') : run(true),
                    }]);
                    return previous;
                } finally {
                    button.disabled = changedRemotely;
                }
            });
        };
        button.addEventListener('click', () => run(true));
        const saveEvent = sheet ? 'omni-sheets-saved' : 'omni-documents-saved';
        const schedule = event => {
            if (!activeAccount(accountId) || changedRemotely || !event.detail.includes(editorId)) return;
            revision++;
            setPhase('pending');
            clearTimeout(timer);
            timer = setTimeout(run, 1200);
        };
        if (sheet) {
            document.querySelector('.sheets-tabs-bar').append(button);
        } else document.body.appendChild(button);
        const update = () => {
            const route = editorRoute();
            button.hidden = !activeAccount(accountId) || route?.[2] !== editorId || (route[1] === 'sheet') !== sheet ||
                links.list(accountId)[editorId]?.driveId !== item.id;
        };
        const retryOnline = () => run();
        bindings.set(key, {
            driveId: item.id, update,
            status() {
                if (links.list(accountId)[editorId]?.driveId !== item.id) return null;
                if (phase === 'saved') return { text: strings()[7], icon: 'cloud_done' };
                return { icon: phase === 'pending' ? 'sync' : 'error' };
            },
            dispose() {
                clearTimeout(timer);
                window.removeEventListener(saveEvent, schedule);
                window.removeEventListener('online', retryOnline);
                button.remove();
            },
        });
        window.addEventListener(saveEvent, schedule);
        window.addEventListener('online', retryOnline);
        update();
        refreshStatus();
        if (resume) run();
    }

    // Saves a new version of the Drive file through Drive's upload API (chunked, checksummed).
    async function uploadVersion(item, blob, accountId, baseVersion, editor) {
        if (!activeAccount(accountId)) throw new Error('accountChanged');
        const headers = { 'content-type': 'application/json' };
        const created = await driveFetch('/uploads', accountId, { method: 'POST', headers, body: JSON.stringify({
            ...(item.id ? { itemId: item.id } : { name: item.name }), size: blob.size, chunkSize, mime: item.mime,
        }) });
        if (!created.ok) throw new Error('create');
        const session = await created.json();
        try {
            const hashes = [];
            for (let index = 0; index < session.chunkCount; index++) {
                if (!activeAccount(accountId)) throw new Error('accountChanged');
                const bytes = await blob.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer();
                const hash = await sha256Hex(bytes);
                hashes.push(hash);
                const sent = await driveFetch(`/uploads/${session.id}/chunks/${index}`, accountId, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': hash }, body: bytes });
                if (!sent.ok) throw new Error('chunk');
            }
            const composite = await compositeHash(hashes);
            if (!activeAccount(accountId)) throw new Error('accountChanged');
            const done = await driveFetch(`/uploads/${session.id}/complete`, accountId, { method: 'POST', headers,
                body: JSON.stringify({ sha256: composite, baseVersion, editor }) });
            if (done.status === 409 && (await done.json().catch(() => null))?.error === 'versionChanged') throw new Error('versionChanged');
            if (!done.ok) throw new Error('complete');
            const saved = (await done.json()).item;
            if ('BroadcastChannel' in window) {
                const updates = new BroadcastChannel('munetios-drive-versions');
                updates.postMessage(saved.id);
                updates.close();
            }
            return saved;
        } catch (error) {
            await driveFetch(`/uploads/${session.id}`, accountId, { method: 'DELETE' }).catch(() => {});
            throw error;
        }
    }

    async function start() {
        await waitFor(() => window.MunetiosAccount?.state.ready);
        for (const [eventName, sheet] of [['omni-documents-saved', false], ['omni-sheets-saved', true]]) {
            window.addEventListener(eventName, event => {
                const accountId = account()?.account?.id;
                for (const editorId of event.detail) void publishEditor(sheet, editorId, accountId, true);
            });
        }
        if (idPattern.test(requestedId || '')) await openFromDrive();
        const reconnect = () => {
            for (const binding of bindings.values()) binding?.update();
            void resumeOpenEditor();
            refreshStatus();
        };
        window.addEventListener('hashchange', reconnect);
        window.addEventListener('storage', event => {
            if (event.key === links.key(account().account?.id)) reconnect();
        });
        window.addEventListener('online', () => {
            for (const job of publishing.values()) {
                if (job.status.icon === 'error') void publishEditor(job.sheet, job.editorId, job.accountId, job.edited);
            }
            reconnect();
        });
        window.MunetiosAccount.on(reconnect);
        reconnect();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { void start().catch(() => {}); }, { once: true });
    else void start().catch(() => {});
})();
