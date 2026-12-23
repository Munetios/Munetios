/*
 * OmniWrite Editor Engine: reads Word (.docx) files on this device.
 * Keeps text formatting, headings, lists, links, tables with merged cells, pictures, page breaks, and footnotes.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine;
    const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const kids = (node, name) => (node ? [...node.children].filter(child => !name || child.localName === name) : []);
    const kid = (node, name) => kids(node, name)[0] || null;
    const attr = (node, name) => { if (node) for (const item of node.attributes) if (item.localName === name) return item.value; return ''; };
    const val = (node, name) => attr(kid(node, name), 'val');
    const on = node => !!node && !/^(?:0|false|none|off)$/i.test(attr(node, 'val') || '1');

    async function unzip(file) {
        const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer), entries = new Map(), names = new TextDecoder();
        let end = bytes.length - 22;
        while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
        if (end < 0) throw new Error('Not a DOCX file');
        for (let index = 0, at = view.getUint32(end + 16, true); index < view.getUint16(end + 10, true) && view.getUint32(at, true) === 0x02014b50; index += 1) {
            const name = names.decode(bytes.subarray(at + 46, at + 46 + view.getUint16(at + 28, true)));
            entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), start: view.getUint32(at + 42, true) });
            at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
        }
        return {
            names: entries,
            async read(name) {
                const entry = entries.get(name);
                if (!entry) return null;
                const from = entry.start + 30 + view.getUint16(entry.start + 26, true) + view.getUint16(entry.start + 28, true), data = bytes.subarray(from, from + entry.size);
                if (entry.method === 0) return data;
                if (entry.method !== 8) throw new Error('Unknown compression');
                return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
            }
        };
    }
    async function importDocx(file) {
        const zip = await unzip(file);
        const parse = async name => {
            const data = await zip.read(name);
            if (!data) return null;
            const tree = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
            if (tree.querySelector('parsererror')) throw new Error('Damaged part: ' + name);
            return tree.documentElement;
        };
        const [main, links, styleTree, numberTree, noteTree] = await Promise.all(['word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml'].map(parse));
        const body = kid(main, 'body');
        if (!body) throw new Error('The document has no text part');
        const targets = new Map(kids(links).map(link => [attr(link, 'Id'), attr(link, 'Target')]));
        const styles = new Map(kids(styleTree, 'style').map(style => [attr(style, 'styleId'), style]));
        const chain = id => { const found = []; for (let style = styles.get(id); style && !found.includes(style); style = styles.get(val(style, 'basedOn'))) found.push(style); return found; };
        const headingOf = id => { for (const style of chain(id)) { const name = val(style, 'name').toLowerCase(), match = /^heading ([1-6])$/.exec(name); if (match) return 'h' + match[1]; if (name === 'title') return 'h1'; } const match = /^heading([1-6])$/i.exec(id); return match ? 'h' + match[1] : ''; };
        const abstracts = new Map(kids(numberTree, 'abstractNum').map(item => [attr(item, 'abstractNumId'), item]));
        const numbers = new Map(kids(numberTree, 'num').map(item => [attr(item, 'numId'), item]));
        const listOf = (id, level) => {
            const number = numbers.get(id), base = abstracts.get(val(number, 'abstractNumId')), row = kids(base, 'lvl').find(item => attr(item, 'ilvl') === String(level));
            const change = kids(number, 'lvlOverride').find(item => attr(item, 'ilvl') === String(level)), format = val(row, 'numFmt') || 'bullet';
            return { tag: format === 'bullet' || format === 'none' ? 'ul' : 'ol', start: Number(val(change, 'startOverride') || val(row, 'start')) || 1 };
        };
        const pictures = new Map(), notes = [];
        for (const [id, target] of targets) {
            const type = /\.(png|jpe?g|gif|bmp|webp)$/i.exec(target)?.[1].toLowerCase();
            if (!type) continue;
            const data = await zip.read(target.startsWith('/') ? target.slice(1) : 'word/' + target);
            if (data) pictures.set(id, await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(new Blob([data], { type: 'image/' + type.replace('jpg', 'jpeg') })); }));
        }
        const drawing = node => {
            const image = [...node.getElementsByTagName('*')].find(item => item.localName === 'blip' || item.localName === 'imagedata'), source = pictures.get(attr(image, 'embed') || attr(image, 'id'));
            if (!source) return '';
            const size = [...node.getElementsByTagName('*')].find(item => item.localName === 'extent'), about = [...node.getElementsByTagName('*')].find(item => item.localName === 'docPr'), width = Math.round(Number(attr(size, 'cx')) / 9525);
            return '<img src="' + source + '" alt="' + escape(attr(about, 'descr')) + '" style="max-width: 100%;' + (width ? ' width: ' + width + 'px;' : '') + '">';
        };
        const look = (properties, inherited) => {
            const find = name => { for (const source of [properties, ...inherited]) { const item = kid(source, name); if (item) return item; } return null; };
            const styles = [], color = attr(find('color'), 'val'), size = Number(attr(find('sz'), 'val')) / 2, font = attr(find('rFonts'), 'ascii') || attr(find('rFonts'), 'hAnsi'), fill = attr(find('shd'), 'fill'), marker = attr(find('highlight'), 'val'), gap = Number(attr(find('spacing'), 'val')) / 20, raise = attr(find('vertAlign'), 'val');
            if (/^[0-9a-f]{6}$/i.test(color)) styles.push('color: #' + color);
            if (size) styles.push('font-size: ' + size + 'pt');
            if (font) styles.push("font-family: '" + font.replace(/['";<>\\]/g, '') + "'");
            if (/^[0-9a-f]{6}$/i.test(fill)) styles.push('background-color: #' + fill); else if (/^[a-z]+$/i.test(marker) && marker !== 'none') styles.push('background-color: ' + marker.toLowerCase());
            if (gap) styles.push('letter-spacing: ' + gap + 'pt');
            return [styles, [on(find('b')) && 'b', on(find('i')) && 'i', on(find('u')) && 'u', (on(find('strike')) || on(find('dstrike'))) && 's', raise === 'superscript' && 'sup', raise === 'subscript' && 'sub'].filter(Boolean)];
        };
        const run = (node, inherited) => {
            const properties = kid(node, 'rPr'), character = chain(val(properties, 'rStyle')).map(style => kid(style, 'rPr'));
            if (on(kid(properties, 'vanish'))) return '';
            let text = '';
            for (const child of node.children) {
                if (child.localName === 't') text += escape(child.textContent);
                else if (child.localName === 'tab') text += '\t';
                else if (child.localName === 'noBreakHyphen') text += '\u2011';
                else if (child.localName === 'br' || child.localName === 'cr') text += attr(child, 'type') === 'page' ? '\f' : '<br>';
                else if (child.localName === 'footnoteReference') { notes.push(attr(child, 'id')); text += '<sup>' + notes.length + '</sup>'; }
                else if (['drawing', 'pict'].includes(child.localName)) text += drawing(child);
                else if (child.localName === 'AlternateContent') { const choice = kid(child, 'Choice') || kid(child, 'Fallback'); for (const part of choice?.children || []) text += drawing(part); }
            }
            if (!text || text === '\f') return text;
            const [styles, tags] = look(properties, [...character, ...inherited]);
            if (styles.length) text = '<span style="' + escape(styles.join('; ')) + '">' + text + '</span>';
            return tags.reduce((inner, tag) => '<' + tag + '>' + inner + '</' + tag + '>', text);
        };
        const inline = (node, inherited) => [...node.children].map(child => {
            if (child.localName === 'r') return run(child, inherited);
            if (child.localName === 'hyperlink') { const target = targets.get(attr(child, 'id')), inner = inline(child, inherited); return target && /^(?:https?:|mailto:|tel:)/i.test(target) ? '<a href="' + escape(target) + '">' + inner + '</a>' : inner; }
            // Text someone suggested adding is kept; text they suggested deleting is not.
            return ['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple', 'customXml'].includes(child.localName) ? inline(child, inherited) : '';
        }).join('');
        const paragraph = node => {
            const properties = kid(node, 'pPr'), id = val(properties, 'pStyle'), family = chain(id), heading = headingOf(id);
            const from = name => { for (const source of [properties, ...family.map(style => kid(style, 'pPr'))]) { const item = kid(source, name); if (item) return item; } return null; };
            const styles = [], align = attr(from('jc'), 'val'), spacing = kid(properties, 'spacing'), indent = kid(properties, 'ind'), numbering = from('numPr');
            if (['center', 'right', 'end', 'both'].includes(align)) styles.push('text-align: ' + (align === 'both' ? 'justify' : align === 'end' ? 'right' : align));
            if (Number(attr(spacing, 'line')) && (attr(spacing, 'lineRule') || 'auto') === 'auto') styles.push('line-height: ' + +(Number(attr(spacing, 'line')) / 240).toFixed(2));
            if (attr(spacing, 'before')) styles.push('margin-top: ' + Number(attr(spacing, 'before')) / 20 + 'pt');
            if (attr(spacing, 'after')) styles.push('margin-bottom: ' + Number(attr(spacing, 'after')) / 20 + 'pt');
            const list = numbering && val(numbering, 'numId') !== '0' && val(numbering, 'numId') ? { id: val(numbering, 'numId'), level: Number(val(numbering, 'ilvl')) || 0 } : null;
            if (!list && Number(attr(indent, 'left') || attr(indent, 'start')) > 0) styles.push('margin-left: ' + Number(attr(indent, 'left') || attr(indent, 'start')) / 20 + 'pt');
            if (!list && Number(attr(indent, 'firstLine')) > 0) styles.push('text-indent: ' + Number(attr(indent, 'firstLine')) / 20 + 'pt');
            if (on(kid(properties, 'keepNext'))) styles.push('break-after: avoid');
            if (on(kid(properties, 'keepLines'))) styles.push('break-inside: avoid');
            const attributes = (styles.length ? ' style="' + escape(styles.join('; ')) + '"' : '') + (on(kid(properties, 'bidi')) ? ' dir="rtl"' : '');
            // A heading's own size and weight come from OmniWrite.
            return { attributes, tag: heading || 'p', list, before: on(kid(properties, 'pageBreakBefore')), html: inline(node, heading ? [] : family.map(style => kid(style, 'rPr'))) };
        };
        const pageBreak = '<div class="page-break-block">' + escape(root._t?.('page_break') || 'Page Break') + '</div>';
        const table = node => {
            const rows = kids(node, 'tr').map(row => ({ head: on(kid(kid(row, 'trPr'), 'tblHeader')), cells: [] })), open = new Map();
            kids(node, 'tr').forEach((row, y) => {
                let column = 0;
                for (const cell of kids(row, 'tc')) {
                    const properties = kid(cell, 'tcPr'), span = Number(val(properties, 'gridSpan')) || 1, merge = kid(properties, 'vMerge'), fill = attr(kid(properties, 'shd'), 'fill');
                    if (merge && attr(merge, 'val') !== 'restart' && open.has(column)) open.get(column).rows += 1;
                    else {
                        const entry = { span, rows: 1, fill: /^[0-9a-f]{6}$/i.test(fill) ? fill : '', html: blocks(cell).replace(/^<p>((?:(?!<\/?p[ >])[\s\S])*)<\/p>$/, '$1') };
                        rows[y].cells.push(entry);
                        if (merge) open.set(column, entry); else open.delete(column);
                    }
                    column += span;
                }
            });
            const heads = rows.findIndex(row => !row.head), split = heads < 0 ? 0 : heads;
            const draw = (list, tag) => list.map(row => '<tr>' + row.cells.map(cell => '<' + tag + (cell.span > 1 ? ' colspan="' + cell.span + '"' : '') + (cell.rows > 1 ? ' rowspan="' + cell.rows + '"' : '') + ' style="border: 1px solid #999999; padding: 8px;' + (cell.fill ? ' background-color: #' + cell.fill + ';' : '') + '">' + (cell.html || '<br>') + '</' + tag + '>').join('') + '</tr>').join('');
            return '<table style="width: 100%; border-collapse: collapse;">' + (split ? '<thead>' + draw(rows.slice(0, split), 'th') + '</thead>' : '') + '<tbody>' + draw(rows.slice(split), 'td') + '</tbody></table>';
        };
        function blocks(container) {
            let output = '';
            const lists = [];
            const close = depth => { while (lists.length > depth) output += '</li></' + lists.pop().tag + '>'; };
            for (const node of container.children) {
                if (node.localName === 'sdt') { close(0); output += blocks(kid(node, 'sdtContent') || node); continue; }
                if (node.localName === 'tbl') { close(0); output += table(node); continue; }
                if (node.localName !== 'p') continue;
                const item = paragraph(node);
                if (item.list) {
                    const depth = item.list.level + 1, kind = listOf(item.list.id, item.list.level);
                    close(depth);
                    if (lists.length === depth && (lists[depth - 1].tag !== kind.tag || lists[depth - 1].id !== item.list.id)) close(depth - 1);
                    if (lists.length === depth) output += '</li><li' + item.attributes + '>';
                    while (lists.length < depth) { const at = listOf(item.list.id, lists.length); lists.push({ tag: at.tag, id: item.list.id }); output += '<' + at.tag + (at.tag === 'ol' && at.start !== 1 ? ' start="' + at.start + '"' : '') + '><li' + (lists.length === depth ? item.attributes : '') + '>'; }
                    output += item.html.replaceAll('\f', '') || '<br>';
                    continue;
                }
                close(0);
                if (item.before) output += pageBreak;
                item.html.split('\f').forEach((part, index, all) => {
                    if (index) output += pageBreak;
                    if (part || all.length === 1) output += '<' + item.tag + item.attributes + '>' + (part || '<br>') + '</' + item.tag + '>';
                });
            }
            close(0);
            return output;
        }
        let html = blocks(body);
        if (notes.length) {
            const texts = new Map(kids(noteTree, 'footnote').map(note => [attr(note, 'id'), note]));
            html += '<hr><ol>' + notes.map(id => '<li>' + (texts.has(id) ? kids(texts.get(id), 'p').map(node => inline(node, [])).join('<br>').trim() : '') + '</li>').join('') + '</ol>';
        }
        return O.parser.sanitizeHtml(html) || '<p><br></p>';
    }
    O.importDocx = importDocx;
})(globalThis);
