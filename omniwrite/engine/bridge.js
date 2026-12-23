/*
 * Connects the OmniWrite Editor Engine to OmniWrite's existing toolbar, menus, dialogs, saving, and collaboration.
 *
 * Every function here answers false (or null) when the engine is not managing a surface, and the caller then uses
 * OmniWrite's earlier code. A document whose text the engine cannot read back exactly is never handed to it.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine;
    if (!O?.Editor || root.OmniEngineHost) return;
    const S = O.schema, P = O.parser, M = O.marks, E = O.editing;
    const BARS = '.doc-header-bar, .doc-footer-bar', SURFACES = '.editor-surface, ' + BARS;
    const editors = new Set(), refused = new WeakSet();
    const native = document.execCommand.bind(document);
    const call = (name, ...args) => (typeof root[name] === 'function' ? root[name](...args) : undefined);
    const column = () => document.getElementById('editorPagesColumn');
    const elementOf = node => (node?.nodeType === 1 ? node : node?.parentElement) || null;
    const surfaceOf = node => elementOf(node)?.closest(SURFACES) || null;
    const isBar = host => host.matches(BARS);
    const isPage = host => host.matches('.document-page-editor') && !!column()?.contains(host);
    const hostsOf = editor => [...editor.view.surfaces.values()];

    // Pictures and players are stored the way OmniWrite always stored them: no controls, no temporary addresses.
    P.setObjectCleaner(holder => root.OmniCleanSavedMarkup?.(holder) ?? null);

    /* ------------------------------------------------------------ attaching */
    const squeeze = text => text.replace(/[\s\u200b\u00a0]+/g, '');
    function pageText(host) {
        let text = '';
        const visit = node => { for (const child of node.childNodes) { if (child.nodeType === 3) text += child.data; else if (child.nodeType === 1 && !P.isDecoration(child) && !P.isObject(child)) visit(child); } };
        visit(host);
        return squeeze(text);
    }
    function attach(host) {
        if (refused.has(host) || !host.isConnected || host.closest('.omni-document-print-area')) return null;
        if (!isBar(host) && !host.dataset.docId) return null;
        const hosts = isPage(host) ? [...column().querySelectorAll('.document-page-editor[data-doc-id]')].filter(item => item.dataset.docId === host.dataset.docId) : [host];
        let editor = null;
        try {
            const before = hosts.map(pageText);
            editor = new O.Editor({ hosts, importImage: isBar(host) ? null : importImage });
            const after = editor.model.root.children.map(id => squeeze(editor.model.allLeaves(id).map(leaf => (leaf.kind === 'text' ? leaf.content.filter(S.isText).map(item => item.t).join('') : '')).join('')));
            if (before.some((text, index) => text !== after[index]) || editor.validate().length) throw new Error('The engine reads this document differently');
        } catch (error) {
            console.warn('OmniWrite is using its earlier editor for this document:', error);
            editor?.destroy();
            hosts.forEach(item => refused.add(item));
            return null;
        }
        editors.add(editor);
        editor.on('objectsrendered', () => restoreMedia(hosts[0]));
        editor.on('formatchange', () => reflect(editor));
        return editor;
    }
    function sweep() {
        for (const editor of editors) {
            const hosts = hostsOf(editor);
            if (hosts.every(host => host.isConnected)) continue;
            editor.destroy(); editors.delete(editor);
        }
    }
    function editorFor(node) {
        const host = surfaceOf(node);
        if (!host) return null;
        sweep();
        for (const editor of editors) if (hostsOf(editor).includes(host)) return editor;
        if (isPage(host)) for (const editor of editors) {
            const [first] = hostsOf(editor);
            // "Add page" put another page in the open document.
            if (isPage(first) && first.dataset.docId === host.dataset.docId) { editor.addSurface(host); return editor; }
        }
        return attach(host);
    }
    function current() {
        const focused = surfaceOf(document.activeElement);
        return editorFor(focused || call('getActiveEditorSurface') || null);
    }
    // Text put back by undo or paste may hold pictures and players that still need their stored files.
    function restoreMedia(host) {
        const target = isPage(host) ? column() : host;
        call('resolveStoredDocumentImages', target, false);
        call('resolveStoredDocumentPlayers', target);
    }
    async function importImage(file) {
        const id = await addImageToDB(file), url = URL.createObjectURL(file), image = document.createElement('img');
        image.src = url; image.alt = file.name || '';
        image.dataset.omniwriteImageId = id; image.dataset.omniwriteImageDevice = editorImageDevice(); image.dataset.omniBlobUrl = url;
        call('setLazyImageAttributes', image);
        image.style.cssText = 'max-width: 100%; border-radius: 8px; margin: 8px 0;';
        return image.outerHTML;
    }

    /* ------------------------------------------------------------ commands */
    function run(name, ...args) {
        const editor = current();
        if (!editor) return false;
        editor.exec(name, ...args);
        return true;
    }
    function runIn(node, name, ...args) {
        const editor = editorFor(node);
        if (!editor) return false;
        editor.exec(name, ...args);
        return true;
    }
    // Older OmniWrite code asks for formatting through document.execCommand. For documents, the engine answers.
    document.execCommand = function (command, showDefaultUI, value) {
        const name = String(command || '').toLowerCase(), mapped = O.legacyCommand(command, value);
        const active = document.activeElement;
        if (['copy', 'cut', 'paste'].includes(name) || !mapped || active?.closest?.('#sheetEditorApp') || (active?.isContentEditable && !surfaceOf(active))) return native(command, showDefaultUI, value);
        const editor = current();
        if (!editor) return native(command, showDefaultUI, value);
        if (name === 'inserttext' && /\n/.test(value || '')) { editor.refreshSelection(); return editor.editable && !!editor.clipboard.pasteText(String(value)); }
        return editor.exec(...mapped) !== false;
    };
    // Puts an element that OmniWrite built (a picture, player, chart, callout) into the document as one undoable step.
    function insertNode(node, host, range) {
        const editor = editorFor(host);
        if (!editor || node?.nodeType !== 1) return false;
        if (!editor.editable) return false;
        const live = range && host.contains(range.commonAncestorContainer) ? range : null;
        if (live) {
            const anchor = editor.view.positionFromPage(live.startContainer, live.startOffset), head = editor.view.positionFromPage(live.endContainer, live.endOffset);
            if (anchor && head) editor.select({ anchor, head });
        } else {
            editor.refreshSelection();
            if (editor.host() !== host) {
                const section = [...editor.view.surfaces].find(([, item]) => item === host)?.[0], last = section && editor.model.edgeLeaf(section, true);
                if (last) editor.select(E.caret(E.at(last.id, editor.model.size(last.id))));
            }
        }
        const bound = [], bind = (...entry) => bound.push(entry);
        const inline = !(P.isBlock(node) || S.MEDIA_TAGS.has(node.localName) || node.classList.contains('page-break-block') || node.localName === 'hr');
        editor.transact(change => {
            const from = editor.collapsed ? editor.range().from : editor.deleteSelection(change);
            if (inline) {
                const { content, refs } = P.readInline([node]);
                refs.forEach(ref => { if (!ref.text) editor.view.objects.set(P.objectOf(ref.node).id, ref.node); });
                const place = E.textPosition(change, from);
                change.selection = E.caret(E.replaceInline(change, place.id, place.offset, place.offset, content));
                return;
            }
            const trees = P.parseElement(node, bind);
            change.selection = E.caret(E.insertBlocks(change, from, trees));
            bound.forEach(entry => { if (editor.model.has(entry[0].id)) editor.view.bind(...entry); });
        });
        return node.isConnected || inline;
    }
    const readSettings = editor => (editor.pending ? M.describe(editor.pending) : null);
    // What the cursor will type with, when that is not visible in the page yet.
    function pendingStyle(host) { const editor = [...editors].find(item => hostsOf(item).includes(host)); return editor ? readSettings(editor) : null; }

    const TOGGLES = { boldBtn: 'bold', italicBtn: 'italic', underlineBtn: 'underline', strikethroughBtn: 'strike', superscriptBtn: 'superscript', subscriptBtn: 'subscript' };
    let reflecting = 0;
    // Tells assistive technology which formatting is on at the cursor.
    function reflect(editor) {
        cancelAnimationFrame(reflecting);
        reflecting = requestAnimationFrame(() => {
            if (editor.destroyed || !editor.selection) return;
            const state = editor.state();
            for (const [id, name] of Object.entries(TOGGLES)) document.getElementById(id)?.setAttribute('aria-pressed', state[name] === null ? 'mixed' : String(state[name]));
            if (editor.pending) call('syncFontToolbarState');
        });
    }

    /* ------------------------------------------------------------ saving */
    // The open document in the stored format, or null to use the earlier way of saving.
    function serialize(docId) {
        const pages = [...(column()?.querySelectorAll('.document-page-editor[data-doc-id]') || [])].filter(page => page.dataset.docId === String(docId));
        if (!pages.length) return null;
        const editor = editorFor(pages[0]);
        if (!editor) return null;
        pages.forEach(page => { if (!hostsOf(editor).includes(page)) editorFor(page); });
        const html = editor.html(), errors = editor.validate();
        if (!errors.length) return html;
        console.error('OmniWrite engine: the document did not pass its checks, so the page itself was saved instead.', errors);
        return null;
    }
    function tail(host) { const editor = editorFor(host); return editor ? editor.tailText(host) : null; }
    function surfaceHtml(host) {
        const editor = editorFor(host);
        return editor && !editor.validate().length ? editor.sectionHtml(host) : null;
    }
    // Text as a person reads it, without the headings that repeat on each printed page.
    function text(host) {
        const editor = editorFor(host), section = editor && [...editor.view.surfaces].find(([, item]) => item === host)?.[0];
        if (!section) return null;
        editor.sync();
        return editor.clipboard.textOf([editor.model.tree(section)]);
    }
    // Another person's change, or a stored version: not part of this person's undo history.
    function remote(change) {
        const page = column()?.querySelector('.document-page-editor[data-doc-id]'), editor = page && editorFor(page);
        if (!editor) return change();
        return editor.remote(change);
    }

    const layoutImage = (image, mode) => runIn(image, 'layoutObject', image, mode);
    const removeObject = element => runIn(element, 'deleteObject', element);

    /* ------------------------------------------------------------ files */
    async function exportDocument(doc, format) {
        const data = await exportNativeDocument(doc), tree = P.parseDocument(data.content);
        if (format === 'txt') return O.formats.toText(tree);
        if (format === 'md') return O.formats.toMarkdown(tree);
        const bars = doc.headersFootersEnabled ? doc : {};
        return O.formats.toDocx(tree, { title: doc.title || '', headerHtml: bars.headerHtml || '', footerHtml: bars.footerHtml || '', language: document.documentElement.lang || 'en-US' });
    }

    /* ------------------------------------------------------------ page events */
    document.addEventListener('focusin', event => {
        const host = surfaceOf(event.target);
        if (host && host === event.target) editorFor(host);
    }, true);
    // An emptied header or footer goes back to showing its hint.
    document.addEventListener('focusout', event => {
        const host = event.target;
        if (!host.matches?.(BARS)) return;
        const editor = [...editors].find(item => hostsOf(item).includes(host));
        if (editor && !editor.text().trim() && !host.querySelector('img')) { editor.destroy(); editors.delete(editor); host.innerHTML = ''; call('saveDocumentHeaderFooterFromBar', host); }
    });
    // Leaving the tab or locking the phone can be the last moment to save, so waiting changes are saved right then.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'hidden' || typeof isSaved === 'undefined' || isSaved) return;
        call('scheduleDocumentSave');
    });
    function rendered() { const page = column()?.querySelector('.document-page-editor[data-doc-id]'); if (page) editorFor(page); }

    root.OmniEngineHost = { rendered, editorFor, current, run, runIn, insertNode, pendingStyle, serialize, surfaceHtml, text, tail, remote, layoutImage, removeObject, exportDocument };
    rendered();
})(window);
