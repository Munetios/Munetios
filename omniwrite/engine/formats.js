/*
 * OmniWrite Editor Engine: export to text, Markdown, and DOCX (no DOM). Everything happens on this device.
 * Each function takes a document tree. Pictures are read from data: addresses in it.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, M = O.marks;
    const attribute = (html, name) => { const match = new RegExp('\\s' + name + '="([^"]*)"', 'i').exec(html); return match ? match[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&') : ''; };
    const modelOf = tree => new O.DocumentModel(tree);
    // What a player or other object becomes in a file that cannot play it.
    function describeObject(html) {
        const title = attribute(html, 'video-title') || attribute(html, 'title') || attribute(html, 'aria-label'), id = attribute(html, 'video-id');
        if (/<supervidplayer-embed/.test(html)) return { text: title || 'SuperVidPlayer', href: 'https://supervidplayer.net/supervidplayer/watch/?v=' + encodeURIComponent(id) };
        if (/<munetios-youtube-player/.test(html)) return { text: title || 'YouTube', href: 'https://www.youtube.com/watch?v=' + encodeURIComponent(id) };
        const src = attribute(html, 'src');
        if (/<(?:video|audio|iframe)/.test(html)) return { text: title || (/^https?:/.test(src) ? src : ''), href: /^https?:/.test(src) ? src : '' };
        return { text: html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), href: '' };
    }
    const checkText = html => (/\schecked(?=[\s=>])/i.test(html) ? '\u2611 ' : '\u2610 ');

    /* ------------------------------------------------------------ plain text */
    function toText(tree) {
        const model = modelOf(tree), lines = [];
        const inline = node => node.content.map(item => (S.isText(item) ? item.t : item.a === 'br' ? '\n' : item.a === 'input' ? checkText(item.html) : item.a === 'img' ? attribute(item.html, 'alt') : describeObject(item.html).text)).join('').replace(/\u00a0/g, ' ');
        const visit = (id, prefix = '', depth = 0) => {
            const node = model.get(id);
            if (node.kind === 'text') { lines.push(prefix + inline(node)); return; }
            if (node.kind === 'atom') { lines.push(node.tag === 'hr' ? '---' : node.tag === 'page-break' ? '\f' : describeObject(node.html).text); return; }
            if (node.tag === 'tr') { lines.push(node.children.map(cell => model.allLeaves(cell).filter(leaf => leaf.kind === 'text').map(inline).join(' ')).join('\t')); return; }
            if (node.tag === 'ul' || node.tag === 'ol') { node.children.forEach((item, index) => visit(item, '  '.repeat(depth) + (node.tag === 'ol' ? (Number(node.attrs.start) || 1) + index + '. ' : S.isChecklistItem(model.get(model.edgeLeaf(item)?.id) || {}) ? '' : '- '), depth + 1)); return; }
            node.children.forEach((child, index) => visit(child, index ? '' : prefix, depth));
        };
        model.root.children.forEach((id, index) => { if (index) lines.push('\f'); visit(id); });
        return lines.join('\n');
    }

    /* ------------------------------------------------------------ Markdown */
    function toMarkdown(tree) {
        const model = modelOf(tree);
        const escape = text => text.replace(/[\\`*_[\]<>#|~]/g, '\\$&').replace(/\u00a0/g, ' ');
        const wrap = (text, mark) => { const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text); return middle ? before + mark + middle + mark + after : text; };
        const inline = node => node.content.map(item => {
            if (!S.isText(item)) {
                if (item.a === 'br') return '  \n';
                if (item.a === 'input') return (/\schecked/i.test(item.html) ? '[x] ' : '[ ] ');
                if (item.a === 'img') { const src = attribute(item.html, 'src'); return src ? '![' + escape(attribute(item.html, 'alt')) + '](' + src + ')' : escape(attribute(item.html, 'alt')); }
                const { text, href } = describeObject(item.html);
                return href ? '[' + escape(text) + '](' + href + ')' : escape(text);
            }
            const look = M.describe(item.m), code = item.m.some(mark => mark.tag === 'code');
            let text = code ? '`' + item.t.replace(/`/g, "'") + '`' : escape(item.t);
            if (look.strike) text = wrap(text, '~~');
            if (look.italic) text = wrap(text, '*');
            if (look.bold) text = wrap(text, '**');
            return look.link ? '[' + text + '](' + look.link.replace(/[()\s]/g, encodeURIComponent) + ')' : text;
        }).join('');
        const block = (id, indent = '') => {
            const node = model.get(id);
            if (node.kind === 'atom') { if (node.tag === 'hr' || node.tag === 'page-break') return '---'; const { text, href } = describeObject(node.html); return href ? '[' + escape(text) + '](' + href + ')' : escape(text); }
            if (node.tag === 'pre') { const text = node.kind === 'text' ? S.contentText(node.content, '') : model.allLeaves(id).map(leaf => S.contentText(leaf.content || [], '')).join('\n'); const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(match => match[0].length + 1))); return fence + '\n' + text + '\n' + fence; }
            if (node.tag === 'blockquote') return (node.kind === 'text' ? inline(node) : node.children.map(child => block(child)).join('\n\n')).split('\n').map(line => '> ' + line).join('\n');
            if (node.kind === 'text') return (S.HEADINGS.has(node.tag) ? '#'.repeat(Number(node.tag[1])) + ' ' : '') + inline(node);
            if (node.tag === 'ul' || node.tag === 'ol') return node.children.map((item, index) => {
                const marker = node.tag === 'ol' ? (Number(node.attrs.start) || 1) + index + '. ' : '- ', child = model.get(item);
                const text = child.kind === 'text' ? inline(child) : child.children?.map(part => block(part)).join('\n') ?? block(item);
                return marker + text.split('\n').join('\n' + ' '.repeat(marker.length));
            }).join('\n');
            if (node.tag === 'table') {
                const grid = O.tables.read(model, id);
                const rows = grid.grid.map((row, y) => '| ' + Array.from({ length: grid.width }, (_, x) => { const cell = row[x]; return cell && cell.row === y && cell.column === x ? model.allLeaves(cell.id).map(leaf => (leaf.kind === 'text' ? inline(leaf) : '')).join(' ').replace(/\s*\n/g, '<br>') : ''; }).join(' | ') + ' |');
                rows.splice(1, 0, '|' + ' --- |'.repeat(grid.width));
                return rows.join('\n');
            }
            return node.children.map(child => block(child, indent)).filter(Boolean).join('\n\n');
        };
        return model.root.children.map(id => block(id)).join('\n\n---\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    }

    /* ------------------------------------------------------------ values for DOCX */
    const NAMED = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', orange: 'FFA500', purple: '800080', gray: '808080', grey: '808080', pink: 'FFC0CB' };
    function hex(value) {
        const color = String(value || '').trim().toLowerCase();
        let match = /^#([0-9a-f]{3,8})$/.exec(color);
        if (match) return (match[1].length < 6 ? [...match[1].slice(0, 3)].map(digit => digit + digit).join('') : match[1].slice(0, 6)).toUpperCase();
        match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?/.exec(color);
        if (match) {
            // Files have no see-through colors: show the color as it looks on white paper.
            const alpha = match[4] === undefined ? 1 : Number(match[4]) / (match[5] ? 100 : 1);
            return match.slice(1, 4).map(part => Math.round(Math.min(255, Number(part)) * alpha + 255 * (1 - alpha)).toString(16).padStart(2, '0')).join('').toUpperCase();
        }
        return NAMED[color] || '';
    }
    function points(value, base = 13.5) {
        const match = /^([\d.]+)\s*(pt|px|em|rem|%)?$/.exec(String(value || '').trim());
        if (!match) return 0;
        const amount = Number(match[1]);
        return match[2] === 'pt' ? amount : match[2] === 'em' ? amount * base : match[2] === 'rem' ? amount * 12 : match[2] === '%' ? amount * base / 100 : amount * 0.75;
    }
    const family = value => String(value || '').split(',')[0].replace(/['"]/g, '').trim();
    const HEADING_POINTS = { h1: 27, h2: 22, h3: 18, h4: 16, h5: 14, h6: 13 };
    const alignOf = node => S.styleOf(node.attrs, 'text-align') || node.attrs.align || '';
    const pageOf = settings => { const page = O.cleanPageSettings ? O.cleanPageSettings(settings) : null; return page && page.mode === 'paginated' ? { ...page, ...O.pageDimensions(page) } : { width: 816, height: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 }, pageNumbers: false }; };

    /* ------------------------------------------------------------ DOCX */
    const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
    const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    async function toDocx(tree, { title = '', pageSetup, headerHtml = '', footerHtml = '', language = 'en-US' } = {}) {
        const model = modelOf(tree), page = pageOf(pageSetup), twips = px => Math.round(px * 15), files = new Map(), rels = [], lists = [], types = new Set();
        const relate = (type, target, external) => { rels.push('<Relationship Id="rId' + (rels.length + 1) + '" Type="' + REL + type + '" Target="' + xml(target) + '"' + (external ? ' TargetMode="External"' : '') + '/>'); return 'rId' + rels.length; };
        relate('styles', 'styles.xml'); relate('numbering', 'numbering.xml');
        const room = page.width - page.margins.left - page.margins.right;
        let pictures = 0;
        async function picture(html) {
            const match = /^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/i.exec(attribute(html, 'src')), alt = attribute(html, 'alt');
            if (!match) return '<w:r><w:t xml:space="preserve">' + xml(alt) + '</w:t></w:r>';
            const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0)), kind = match[1].toLowerCase().replace('jpg', 'jpeg');
            const natural = imageSize(bytes) || { width: 400, height: 300 }, style = { style: attribute(html, 'style') };
            const read = (name, limit) => { const value = S.styleOf(style, name) || attribute(html, name); return /%$/.test(value) ? limit * parseFloat(value) / 100 : parseFloat(value) || 0; };
            let width = read('width', room) || natural.width, height = read('height', 0) || width * natural.height / natural.width;
            if (width > room) { height *= room / width; width = room; }
            pictures += 1;
            files.set('word/media/image' + pictures + '.' + kind, bytes); types.add(kind);
            const id = relate('image', 'media/image' + pictures + '.' + kind), cx = Math.max(1, Math.round(width * 9525)), cy = Math.max(1, Math.round(height * 9525));
            return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + pictures + '" name="Picture ' + pictures + '" descr="' + xml(alt) + '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + pictures + '" name="Picture ' + pictures + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
        }
        const textRun = (text, look = {}, base = 0) => {
            const font = family(look.fontFamily), size = points(look.fontSize, base || 13.5), color = hex(look.color), fill = hex(look.highlight), spacing = points(look.letterSpacing);
            const rtl = /[\u0590-\u08ff]/.test(text);
            const properties = (font ? '<w:rFonts w:ascii="' + xml(font) + '" w:hAnsi="' + xml(font) + '" w:cs="' + xml(font) + '" w:eastAsia="' + xml(font) + '"/>' : '') + (look.bold ? '<w:b/><w:bCs/>' : '') + (look.italic ? '<w:i/><w:iCs/>' : '') + (look.strike ? '<w:strike/>' : '')
                + (color ? '<w:color w:val="' + color + '"/>' : '') + (spacing ? '<w:spacing w:val="' + Math.round(spacing * 20) + '"/>' : '') + (size ? '<w:sz w:val="' + Math.max(2, Math.round(size * 2)) + '"/><w:szCs w:val="' + Math.max(2, Math.round(size * 2)) + '"/>' : '') + (look.underline ? '<w:u w:val="single"/>' : '') + (fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : '')
                + (look.superscript ? '<w:vertAlign w:val="superscript"/>' : look.subscript ? '<w:vertAlign w:val="subscript"/>' : '') + (rtl ? '<w:rtl/>' : '');
            const parts = text.split(/(\n|\t)/).filter(Boolean).map(part => (part === '\n' ? '<w:br/>' : part === '\t' ? '<w:tab/>' : '<w:t xml:space="preserve">' + xml(part) + '</w:t>')).join('');
            return '<w:r>' + (properties ? '<w:rPr>' + properties + '</w:rPr>' : '') + parts + '</w:r>';
        };
        const linked = (href, run) => (/^(?:https?:|mailto:|tel:)/i.test(href) ? '<w:hyperlink r:id="' + relate('hyperlink', href, true) + '">' + run + '</w:hyperlink>' : run);
        const object = html => { const { text, href } = describeObject(html); return text ? linked(href, textRun(text, href ? { color: '#0563C1', underline: true } : {})) : ''; };
        async function runs(node) {
            let output = '';
            for (const item of node.content) {
                if (S.isText(item)) { const look = M.describe(item.m); output += linked(look.link, textRun(item.t, item.m.some(mark => mark.tag === 'code') || node.tag === 'pre' ? { ...look, fontFamily: look.fontFamily || 'Courier New' } : look, HEADING_POINTS[node.tag])); }
                else if (item.a === 'br') output += '<w:r><w:br/></w:r>';
                else if (item.a === 'input') output += textRun(checkText(item.html));
                else if (item.a === 'img') output += await picture(item.html);
                else output += object(item.html);
            }
            return output;
        }
        const paragraphProperties = (node, { list, quote } = {}) => {
            const styles = S.parseStyle(node.attrs?.style), align = alignOf(node), line = styles.get('line-height'), before = points(styles.get('margin-top')), after = points(styles.get('margin-bottom')), indent = points(styles.get('margin-left')) + (quote ? 24 : 0), first = points(styles.get('text-indent'));
            const spacing = (before ? ' w:before="' + Math.round(before * 20) + '"' : '') + (after ? ' w:after="' + Math.round(after * 20) + '"' : '') + (/^[\d.]+$/.test(line || '') ? ' w:line="' + Math.round(Number(line) * 240) + '" w:lineRule="auto"' : '');
            const properties = (S.HEADINGS.has(node.tag) ? '<w:pStyle w:val="Heading' + node.tag[1] + '"/>' : '') + (/avoid/.test(styles.get('break-after') || '') ? '<w:keepNext/>' : '') + (/avoid/.test(styles.get('break-inside') || '') ? '<w:keepLines/>' : '') + (/page|always/.test(styles.get('break-before') || styles.get('page-break-before') || '') ? '<w:pageBreakBefore/>' : '')
                + (list ? '<w:numPr><w:ilvl w:val="' + Math.min(8, list.level) + '"/><w:numId w:val="' + list.id + '"/></w:numPr>' : '') + (quote ? '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="B9A6E8"/></w:pBdr>' : '') + (node.attrs?.dir === 'rtl' ? '<w:bidi/>' : '') + (spacing ? '<w:spacing' + spacing + '/>' : '')
                + (indent || first ? '<w:ind' + (indent ? ' w:left="' + Math.round(indent * 20) + '"' : '') + (first ? ' w:firstLine="' + Math.round(first * 20) + '"' : '') + '/>' : '') + ({ center: '<w:jc w:val="center"/>', right: '<w:jc w:val="right"/>', justify: '<w:jc w:val="both"/>' }[align] || '');
            return properties ? '<w:pPr>' + properties + '</w:pPr>' : '';
        };
        const paragraph = (properties, content) => '<w:p>' + properties + content + '</w:p>';
        async function block(id, context = {}) {
            const node = model.get(id);
            if (node.kind === 'atom') return node.tag === 'page-break' ? paragraph('', '<w:r><w:br w:type="page"/></w:r>') : node.tag === 'hr' ? paragraph('<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr>', '') : paragraph('', object(node.html));
            if (node.kind === 'text') return paragraph(paragraphProperties(node, { ...context, quote: context.quote || node.tag === 'blockquote' }), await runs(node));
            if (node.tag === 'ul' || node.tag === 'ol') {
                const level = context.list ? context.list.level + 1 : 0;
                lists.push({ ordered: node.tag === 'ol', start: Number(node.attrs.start) || 1, level: Math.min(8, level) });
                const list = { id: lists.length, level };
                let output = '';
                for (const item of node.children) {
                    const child = model.get(item), check = S.isChecklistItem(model.get(model.edgeLeaf(item)?.id) || {});
                    if (child.kind === 'text') { output += await block(item, { ...context, list: check ? undefined : list }); continue; }
                    let first = true;
                    for (const part of child.children || []) { const nested = S.STRUCT_TAGS.has(model.get(part).tag); output += await block(part, nested ? { ...context, list } : { ...context, list: first && !check ? list : undefined }); first = false; }
                }
                return output;
            }
            if (node.tag === 'table') return table(id);
            let output = '';
            for (const child of node.children) output += await block(child, { ...context, quote: context.quote || node.tag === 'blockquote' });
            return output;
        }
        async function table(id) {
            const grid = O.tables.read(model, id), width = Math.floor(twips(room) / Math.max(1, grid.width));
            let output = '<w:tbl><w:tblPr><w:tblW w:w="' + twips(room) + '" w:type="dxa"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="999999"/>').join('') + '</w:tblBorders></w:tblPr><w:tblGrid>' + ('<w:gridCol w:w="' + width + '"/>').repeat(grid.width) + '</w:tblGrid>';
            for (let y = 0; y < grid.height; y += 1) {
                output += '<w:tr>' + (model.parent(grid.rows[y].id).tag === 'thead' ? '<w:trPr><w:tblHeader/></w:trPr>' : '');
                for (const cell of [...new Set(grid.grid[y])].filter(Boolean)) {
                    const node = model.get(cell.id), fill = hex(S.styleOf(node.attrs, 'background-color') || S.styleOf(node.attrs, 'background'));
                    output += '<w:tc><w:tcPr><w:tcW w:w="' + width * cell.colspan + '" w:type="dxa"/>' + (cell.colspan > 1 ? '<w:gridSpan w:val="' + cell.colspan + '"/>' : '') + (cell.rowspan > 1 ? (cell.row === y ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>') : '') + (fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : '') + '</w:tcPr>';
                    let content = '';
                    if (cell.row === y) content = node.kind === 'text' ? paragraph(paragraphProperties({ ...node, tag: '' }), await runs(node)) : (await Promise.all(node.children.map(child => block(child)))).join('');
                    // Word needs every cell to end with a paragraph.
                    output += (/<\/w:p>$/.test(content) ? content : content + '<w:p/>') + '</w:tc>';
                }
                output += '</w:tr>';
            }
            return output + '</w:tbl><w:p/>';
        }
        let body = '';
        for (const [index, section] of model.root.children.entries()) { if (index) body += paragraph('', '<w:r><w:br w:type="page"/></w:r>'); for (const child of model.get(section).children) body += await block(child); }
        const plain = html => html.replace(/<br[^>]*>|<\/(?:p|div|h\d)>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
        let references = '', parts = '';
        const part = (kind, content) => { files.set('word/' + kind + '1.xml', HEAD + '<w:' + (kind === 'header' ? 'hdr' : 'ftr') + ' ' + NS + '>' + content + '</w:' + (kind === 'header' ? 'hdr' : 'ftr') + '>'); references += '<w:' + kind + 'Reference w:type="default" r:id="' + relate(kind, kind + '1.xml') + '"/>'; parts += '<Override PartName="/word/' + kind + '1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' + kind + '+xml"/>'; };
        const lines = html => plain(html).split('\n').filter(Boolean).map(line => paragraph('', textRun(line))).join('');
        if (plain(headerHtml)) part('header', lines(headerHtml));
        if (plain(footerHtml) || page.pageNumbers) part('footer', lines(footerHtml) + (page.pageNumbers ? '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' : ''));
        const size = Object.entries(HEADING_POINTS);
        files.set('word/document.xml', HEAD + '<w:document ' + NS + '><w:body>' + body + '<w:sectPr>' + references + '<w:pgSz w:w="' + twips(page.width) + '" w:h="' + twips(page.height) + '"' + (page.width > page.height ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + twips(page.margins.top) + '" w:right="' + twips(page.margins.right) + '" w:bottom="' + twips(page.margins.bottom) + '" w:left="' + twips(page.margins.left) + '" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>');
        files.set('word/styles.xml', HEAD + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="27"/><w:szCs w:val="27"/><w:lang w:val="' + xml(language) + '"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
            + size.map(([tag, value]) => '<w:style w:type="paragraph" w:styleId="Heading' + tag[1] + '"><w:name w:val="heading ' + tag[1] + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="' + (tag[1] - 1) + '"/></w:pPr><w:rPr><w:sz w:val="' + value * 2 + '"/><w:szCs w:val="' + value * 2 + '"/></w:rPr></w:style>').join('') + '</w:styles>');
        const level = (ordered, index) => '<w:lvl w:ilvl="' + index + '"><w:start w:val="1"/><w:numFmt w:val="' + (ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][index % 3] : 'bullet') + '"/><w:lvlText w:val="' + (ordered ? '%' + (index + 1) + '.' : ['\u2022', '\u25e6', '\u25aa'][index % 3]) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (index + 1) * 720 + '" w:hanging="360"/></w:pPr></w:lvl>';
        files.set('word/numbering.xml', HEAD + '<w:numbering ' + NS + '>' + [false, true].map((ordered, id) => '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="hybridMultilevel"/>' + Array.from({ length: 9 }, (_, index) => level(ordered, index)).join('') + '</w:abstractNum>').join('')
            + lists.map((list, index) => '<w:num w:numId="' + (index + 1) + '"><w:abstractNumId w:val="' + (list.ordered ? 1 : 0) + '"/>' + (list.ordered ? '<w:lvlOverride w:ilvl="' + list.level + '"><w:startOverride w:val="' + list.start + '"/></w:lvlOverride>' : '') + '</w:num>').join('') + '</w:numbering>');
        files.set('word/_rels/document.xml.rels', HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>');
        files.set('_rels/.rels', HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + 'officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>');
        files.set('docProps/core.xml', HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + xml(title) + '</dc:title></cp:coreProperties>');
        files.set('[Content_Types].xml', HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + [...types].map(type => '<Default Extension="' + type + '" ContentType="image/' + type + '"/>').join('')
            + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' + parts + '</Types>');
        return zip(files);
    }
    // Reads the pixel size from a picture's own header.
    function imageSize(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (bytes.length < 26) return null;
        if (bytes[0] === 0x89 && bytes[1] === 0x50) return { width: view.getUint32(16), height: view.getUint32(20) };
        if (bytes[0] === 0x47 && bytes[1] === 0x49) return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
        if (bytes[0] === 0x42 && bytes[1] === 0x4d) return { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
        for (let at = 2; bytes[0] === 0xff && at + 9 < bytes.length && bytes[at] === 0xff;) {
            const marker = bytes[at + 1];
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
            at += 2 + view.getUint16(at + 2);
        }
        return null;
    }
    const CRC = Uint32Array.from({ length: 256 }, (_, index) => { let value = index; for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1; return value >>> 0; });
    const crc32 = bytes => { let value = 0xffffffff; for (const byte of bytes) value = CRC[(value ^ byte) & 255] ^ (value >>> 8); return (value ^ 0xffffffff) >>> 0; };
    async function zip(files) {
        const encoder = new TextEncoder(), chunks = [], directory = [];
        let offset = 0;
        for (const [name, content] of files) {
            const bytes = typeof content === 'string' ? encoder.encode(content) : content, label = encoder.encode(name);
            let packed = bytes, method = 0;
            if (typeof content === 'string' && root.CompressionStream) { try { packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); method = 8; } catch { packed = bytes; } }
            const header = extra => { const view = new DataView(new ArrayBuffer(extra ? 46 : 30)), at = extra ? 2 : 0; view.setUint32(0, extra ? 0x02014b50 : 0x04034b50, true); if (extra) view.setUint16(4, 20, true); view.setUint16(4 + at, 20, true); view.setUint16(6 + at, 0x800, true); view.setUint16(8 + at, method, true); view.setUint16(12 + at, 0x21, true); view.setUint32(14 + at, crc32(bytes), true); view.setUint32(18 + at, packed.length, true); view.setUint32(22 + at, bytes.length, true); view.setUint16(26 + at, label.length, true); if (extra) view.setUint32(42, offset, true); return new Uint8Array(view.buffer); };
            directory.push(header(true), label);
            chunks.push(header(false), label, packed);
            offset += 30 + label.length + packed.length;
        }
        const size = directory.reduce((total, chunk) => total + chunk.length, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.size, true); end.setUint16(10, files.size, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
        const all = [...chunks, ...directory, new Uint8Array(end.buffer)], output = new Uint8Array(all.reduce((total, chunk) => total + chunk.length, 0));
        let at = 0;
        for (const chunk of all) { output.set(chunk, at); at += chunk.length; }
        return output;
    }

    O.formats = { toText, toMarkdown, toDocx, zip };
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
