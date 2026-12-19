// File format readers for previews. Everything here builds DOM nodes from data; nothing from a file is ever
// inserted as HTML into the app, and no file content runs as script.
import { el, icon, iconButton } from "./ui.js";
import { t, formatBytes, formatDate } from "./i18n.js";
import { dimensions, sheetEngine, sheetGrid } from "./sheet-preview.js";

/* ---------------------------------------------------------------- Markdown (safe subset, DOM only) */
function inline(text) {
    const out = [];
    const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(~~[^~]+~~)|(\[[^\]]+\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\))|(https?:\/\/[^\s<]+)/g;
    let last = 0, match;
    while ((match = pattern.exec(text))) {
        if (match.index > last) out.push(text.slice(last, match.index));
        const [whole] = match;
        if (match[1]) out.push(el("code", { text: whole.slice(1, -1) }));
        else if (match[2]) out.push(el("strong", {}, inline(whole.slice(2, -2))));
        else if (match[3]) out.push(el("em", {}, inline(whole.slice(1, -1))));
        else if (match[4]) out.push(el("del", {}, inline(whole.slice(2, -2))));
        else if (match[5]) { const label = whole.slice(1, whole.indexOf("](")); out.push(el("a", { href: match[6], target: "_blank", rel: "noopener noreferrer nofollow", text: label })); }
        else if (match[7]) out.push(el("a", { href: whole, target: "_blank", rel: "noopener noreferrer nofollow", text: whole }));
        last = match.index + whole.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
}
export function markdown(source) {
    const root = el("article", { class: "drive-markdown" });
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    let i = 0, list = null, listType = null, paragraph = [];
    const flush = () => { if (paragraph.length) { root.append(el("p", {}, inline(paragraph.join(" ")))); paragraph = []; } };
    const endList = () => { list = null; listType = null; };
    while (i < lines.length) {
        const line = lines[i];
        const fence = /^```\s*([\w+-]*)/.exec(line);
        if (fence) {
            flush(); endList();
            const code = [];
            i++;
            while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
            i++;
            root.append(el("pre", {}, el("code", { text: code.join("\n") })));
            continue;
        }
        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) { flush(); endList(); root.append(el("h" + heading[1].length, {}, inline(heading[2]))); i++; continue; }
        if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { flush(); endList(); root.append(el("hr")); i++; continue; }
        if (/^>\s?/.test(line)) {
            flush(); endList();
            const quote = [];
            while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ""));
            root.append(el("blockquote", {}, [...markdown(quote.join("\n")).childNodes]));
            continue;
        }
        if (/^\|.*\|\s*$/.test(line) && /^\|?\s*:?-+/.test(lines[i + 1] || "")) {
            flush(); endList();
            const cells = row => row.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
            const head = cells(line);
            i += 2;
            const body = [];
            while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
            root.append(el("div", { class: "mu-table-wrap" }, el("table", { class: "mu-table" }, el("thead", {}, el("tr", {}, head.map(cell => el("th", {}, inline(cell))))), el("tbody", {}, body.map(row => el("tr", {}, row.map(cell => el("td", {}, inline(cell)))))))));
            continue;
        }
        const item = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(line);
        if (item) {
            flush();
            const type = /\d/.test(item[2]) ? "ol" : "ul";
            if (!list || listType !== type) { list = el(type); listType = type; root.append(list); }
            const li = el("li", {}, item[3] ? el("span", { class: "mu-icon", "aria-hidden": "true", text: /x/i.test(item[3]) ? "check_box" : "check_box_outline_blank" }) : null, inline(item[4]));
            list.append(li);
            i++;
            continue;
        }
        if (!line.trim()) { flush(); endList(); i++; continue; }
        endList();
        paragraph.push(line.trim());
        i++;
    }
    flush();
    return root;
}

/* ---------------------------------------------------------------- CSV and TSV */
export function parseDelimited(text, delimiter) {
    if (!delimiter) {
        const sample = text.slice(0, 4096);
        delimiter = (sample.match(/\t/g) || []).length > (sample.match(/,/g) || []).length ? "\t" : ((sample.match(/;/g) || []).length > (sample.match(/,/g) || []).length ? ";" : ",");
    }
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"' && cell === "") quoted = true;
        else if (c === delimiter) { row.push(cell); cell = ""; }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            row.push(cell); rows.push(row); row = []; cell = "";
        } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
}
// Large tables render 200 rows at a time as the person scrolls (every row stays reachable).
export function table(rows, { header = true, offset = 0 } = {}) {
    const wrap = el("div", { class: "drive-table-preview mu-scroll" });
    const tableNode = el("table", { class: "mu-table" });
    const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
    const colName = n => { let s = ""; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    const head = header && rows.length ? rows[0] : Array.from({ length: columns }, (_, c) => colName(c));
    tableNode.append(el("thead", {}, el("tr", {}, el("th", { class: "drive-row-number", text: "" }), head.map(cell => el("th", { text: cell })))));
    const body = el("tbody");
    tableNode.append(body);
    wrap.append(tableNode);
    const start = header ? 1 : 0;
    let shown = start;
    const more = () => {
        const end = Math.min(rows.length, shown + 200);
        const fragment = document.createDocumentFragment();
        for (let r = shown; r < end; r++) fragment.append(el("tr", {}, el("td", { class: "drive-row-number", text: String(offset + r + (header ? 0 : 1)) }), Array.from({ length: columns }, (_, c) => el("td", { text: rows[r][c] ?? "" }))));
        body.append(fragment);
        shown = end;
    };
    more();
    wrap.addEventListener("scroll", () => { if (shown < rows.length && wrap.scrollTop + wrap.clientHeight > wrap.scrollHeight - 400) more(); }, { passive: true });
    return wrap;
}
export async function msheet(json, signal) {
    const data = json?.data;
    const sheets = Array.isArray(data?.sheets) ? data.sheets.filter(sheet => sheet && typeof sheet === "object").map((sheet, index) => ({
        ...sheet, id: sheet.id ?? index, name: String(sheet.name || index + 1), cells: sheet.cells || {},
        ...dimensions(sheet, sheet.rows > 0 ? 1 : 100, sheet.cols > 0 ? 1 : 26),
    })) : [];
    const engine = await sheetEngine();
    signal?.throwIfAborted();
    const evaluator = engine.createEvaluator(() => ({ sheets }));
    const active = typeof data?.activeSheet === "number" ? data.activeSheet : sheets.findIndex(sheet => sheet.id === data?.activeSheet);
    return sheetTabs(sheets, { active, signal, render: (sheet, tabSignal) => sheetGrid(sheet, engine, evaluator, tabSignal) });
}

export function mwrite(json, name) {
    const source = json?.data;
    if (typeof source?.content !== "string") throw Error("Invalid document");
    const data = window.OmniNativeFiles.documentData({ ...source, title: typeof source.title === "string" ? source.title : name });
    const body = document.createElement("template");
    body.innerHTML = data.content;
    const pages = [...body.content.children];
    const paginated = pages.length > 0 && pages.every(page => page.matches("section.omniwrite-page")) &&
        [...body.content.childNodes].every(node => node.nodeType !== Node.TEXT_NODE || !node.textContent.trim());
    const pageContents = paginated ? pages.map(page => page.innerHTML) : [data.content];
    const output = document.createElement("template");
    for (const content of pageContents) {
        const main = el("main", { class: "document-content" });
        main.innerHTML = content;
        const page = el("article", { class: "document-page" },
            data.watermarkText ? el("span", { class: "document-watermark", text: data.watermarkText }) : null, main);
        if (data.headersFootersEnabled && data.headerHtml) {
            const header = el("header", { class: "document-header" });
            header.innerHTML = data.headerHtml;
            page.prepend(header);
        }
        if (data.headersFootersEnabled && data.footerHtml) {
            const footer = el("footer", { class: "document-footer" });
            footer.innerHTML = data.footerHtml;
            page.append(footer);
        }
        output.content.append(page);
    }
    return el("iframe", { class: "drive-preview-frame drive-preview-native-doc", sandbox: "", referrerpolicy: "no-referrer", title: name,
        srcdoc: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; font-src https://api.munetios.com; form-action 'none'; base-uri 'none'">
<style>
@font-face { font-family: "Munetios UI v4 Font"; src: url("https://api.munetios.com/fonts/google-sans-flex/munetios-ui-v4-font.ttf") format("truetype"); font-style: normal; font-weight: 1 1000; font-display: swap; }
html { color-scheme: light; background: #eeeaf5; }
body { margin: 0; padding: clamp(6px, 2vw, 22px); color: #1d2433; font: 18px/1.6 "Munetios UI v4 Font", system-ui, sans-serif; overflow-wrap: anywhere; }
.document-page { position: relative; box-sizing: border-box; width: min(100%, 816px); min-height: min(1056px, 132vw); margin: 0 auto 16px; padding: clamp(18px, 7vw, 64px); background: #fff; border-radius: 16px; display: flex; flex-direction: column; gap: 18px; }
.document-content { flex: 1; min-width: 0; }
.document-content > :first-child { margin-block-start: 0; }
.document-header { border-bottom: 1px solid #dcd6e6; }
.document-footer { border-top: 1px solid #dcd6e6; }
.document-watermark { position: absolute; inset: 45% 12% auto; transform: rotate(-25deg); color: rgb(32 13 66 / 0.16); font-size: clamp(22px, 6vw, 48px); text-align: center; pointer-events: none; }
img, video, audio, table { max-width: 100%; }
img, video { height: auto; }
table { border-collapse: collapse; }
td, th { border: 1px solid #dcd6e6; padding: 4px 8px; }
pre { white-space: pre-wrap; }
</style>${output.innerHTML}` });
}

/* ---------------------------------------------------------------- ZIP listings (central directory via range reads) */
// read(start, end) returns the bytes [start, end). Works for files on the server (HTTP Range) and Blobs.
export async function zipEntries(read, size, signal) {
    const tailSize = Math.min(size, 65_557 + 20);
    const tail = new DataView(await read(size - tailSize, size));
    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("notZip");
    let count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOffset = tail.getUint32(eocd + 16, true);
    if (cdSize === 0xffffffff || cdOffset === 0xffffffff || count === 0xffff) {
        const locator = eocd - 20;
        if (locator >= 0 && tail.getUint32(locator, true) === 0x07064b50) {
            const recordOffset = Number(tail.getBigUint64(locator + 8, true));
            if (recordOffset + 56 > size) throw new Error("notZip");
            const record = new DataView(await read(recordOffset, recordOffset + 56));
            if (record.getUint32(0, true) !== 0x06064b50) throw new Error("notZip");
            count = Number(record.getBigUint64(32, true)); cdSize = Number(record.getBigUint64(40, true)); cdOffset = Number(record.getBigUint64(48, true));
        }
    }
    const end = cdOffset + cdSize;
    if (end > size || count * 46 > cdSize) throw new Error("notZip");
    const decoder = new TextDecoder();
    const offsets = [cdOffset];
    const pageSize = 100;
    let start = -1, cd;
    async function refill(at) {
        signal?.throwIfAborted();
        const stop = Math.min(at + 512 * 1024, end);
        cd = new DataView(await read(at, stop));
        start = at;
        if (cd.byteLength !== stop - at) throw new Error("notZip");
    }
    let files = 0, total = 0;
    async function walk(at, length, rows) {
        let tick = performance.now();
        for (let n = 0; n < length; n++) {
            if (performance.now() - tick > 10) {
                await new Promise(resolve => setTimeout(resolve, 0));
                signal?.throwIfAborted();
                tick = performance.now();
            }
            if (at + 46 > end) throw new Error("notZip");
            if (!cd || at < start || at + 46 > start + cd.byteLength) await refill(at);
            let i = at - start;
            if (cd.getUint32(i, true) !== 0x02014b50) throw new Error("notZip");
            const names = cd.getUint16(i + 28, true), extra = cd.getUint16(i + 30, true);
            const step = 46 + names + extra + cd.getUint16(i + 32, true);
            if (!names || at + step > end) throw new Error("notZip");
            if (i + step > cd.byteLength) { await refill(at); i = 0; }
            const directory = cd.getUint8(i + 45 + names) === 47;
            let bytes = cd.getUint32(i + 24, true);
            if (bytes === 0xffffffff) {
                const limit = i + 46 + names + extra;
                for (let e = i + 46 + names; e + 4 <= limit;) {
                    const len = cd.getUint16(e + 2, true);
                    if (e + 4 + len > limit) throw new Error("notZip");
                    if (cd.getUint16(e, true) === 1 && len >= 8) { bytes = Number(cd.getBigUint64(e + 4, true)); break; }
                    e += 4 + len;
                }
            }
            if (rows) {
                const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + i + 46, names));
                const time = cd.getUint16(i + 12, true), date = cd.getUint16(i + 14, true);
                const modified = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
                rows.push([name, directory ? "" : formatBytes(bytes), formatDate(modified.getTime(), { withTime: true })]);
            } else {
                if (!directory) { files++; total += bytes; }
                if ((n + 1) % pageSize === 0 && n + 1 < count) offsets.push(at + step);
            }
            at += step;
        }
    }
    await walk(cdOffset, count);
    return { files, total, pages: offsets.length, signal, async page(index) {
        const rows = [[t("name"), t("size"), t("modified")]];
        await walk(offsets[index], Math.min(pageSize, count - index * pageSize), rows);
        return table(rows, { offset: index * pageSize });
    } };
}
export async function zipList(list) {
    const wrap = el("div", { class: "drive-zip" });
    const status = el("span", { role: "status" });
    let current = 0;
    const prev = iconButton("navigate_before", t("previousPage"), () => show(current - 1));
    const next = iconButton("navigate_next", t("nextPage"), () => show(current + 1));
    const summary = el("span", { class: "mu-muted", text: t("zipSummary", { count: list.files, size: formatBytes(list.total) }) });
    const body = el("div");
    wrap.append(el("div", { class: "drive-quick" }, summary, list.pages > 1 ? [prev, status, next] : null), body);
    async function show(index) {
        prev.disabled = next.disabled = true;
        try {
            body.replaceChildren(await list.page(index));
            current = index;
            status.textContent = t("fileOfFiles", { index: index + 1, count: list.pages });
        } catch (error) {
            if (!body.firstChild) throw error;
            if (!list.signal?.aborted) status.textContent = t("errLoad");
        } finally {
            prev.disabled = current === 0;
            next.disabled = current === list.pages - 1;
        }
    }
    await show(0);
    return wrap;
}

/* ---------------------------------------------------------------- Office documents (JSZip from Munetios Photos) */
let jszip = null;
function loadJsZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    jszip ||= new Promise((resolve, reject) => {
        const script = el("script", { src: "/photos/jszip.min.js" });
        script.onload = () => resolve(window.JSZip);
        script.onerror = () => reject(new Error("jszip"));
        document.head.append(script);
    });
    return jszip;
}
export { loadJsZip };
const xml = text => new DOMParser().parseFromString(text, "application/xml");
const byTag = (node, name) => [...node.getElementsByTagName(name)];

export async function office(blob, ext, { signal, createUrl = value => URL.createObjectURL(value) } = {}) {
    const JSZip = await loadJsZip();
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const read = async path => { const file = zip.file(path); return file ? file.async("string") : null; };
    if (ext === "docx") return docx(zip, read, createUrl);
    if (ext === "xlsx") return xlsx(read, signal);
    if (ext === "pptx") return pptx(zip, read);
    if (["odt", "ods", "odp"].includes(ext)) return opendoc(await read("content.xml"), ext);
    throw new Error("unsupported");
}

export async function officeText(blob, ext) {
    const JSZip = await loadJsZip();
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const patterns = {
        docx: /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/,
        xlsx: /^xl\/(?:sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/,
        pptx: /^ppt\/slides\/slide\d+\.xml$/,
    };
    const pattern = patterns[ext] || /^content\.xml$/;
    const parts = [];
    for (const path of Object.keys(zip.files).filter(path => pattern.test(path))) {
        const root = xml(await zip.file(path).async("string"));
        if (root.querySelector("parsererror")) continue;
        const odf = !patterns[ext];
        for (const element of root.getElementsByTagName("*")) {
            if (odf ? ["text:p", "text:h"].includes(element.nodeName)
                : ["t", "v", "f", "sheet"].includes(element.localName)) {
                parts.push(element.localName === "sheet" ? element.getAttribute("name") || "" : element.textContent);
            }
        }
    }
    return parts.join(" ");
}
async function docx(zip, read, createUrl) {
    const doc = xml(await read("word/document.xml") || "<x/>");
    const rels = xml(await read("word/_rels/document.xml.rels") || "<x/>");
    const images = new Map();
    for (const rel of byTag(rels, "Relationship")) {
        const target = rel.getAttribute("Target") || "";
        if (/image/.test(rel.getAttribute("Type") || "") && /\.(png|jpe?g|gif|webp)$/i.test(target)) {
            const file = zip.file("word/" + target.replace(/^\.?\//, ""));
            if (file) images.set(rel.getAttribute("Id"), file);
        }
    }
    const root = el("article", { class: "drive-document" });
    const runs = async p => {
        const out = [];
        for (const r of byTag(p, "w:r")) {
            const text = byTag(r, "w:t").map(node => node.textContent).join("") + (byTag(r, "w:tab").length ? "\t" : "") + (byTag(r, "w:br").length ? "\n" : "");
            const blip = byTag(r, "a:blip")[0];
            if (blip && images.has(blip.getAttribute("r:embed"))) {
                const data = await images.get(blip.getAttribute("r:embed")).async("blob");
                out.push(el("img", { src: createUrl(data), alt: "", class: "drive-document-image" }));
            }
            if (!text) continue;
            const props = byTag(r, "w:rPr")[0];
            let node = document.createTextNode(text);
            if (props && byTag(props, "w:i").length) node = el("em", {}, node);
            if (props && byTag(props, "w:u").length) node = el("u", {}, node);
            if (props && byTag(props, "w:b").length) node = el("strong", {}, node);
            out.push(node);
        }
        return out;
    };
    const body = byTag(doc, "w:body")[0];
    for (const block of body ? [...body.children] : []) {
        if (block.tagName === "w:p") {
            const style = byTag(block, "w:pStyle")[0]?.getAttribute("w:val") || "";
            const level = /Heading(\d)/i.exec(style)?.[1] || (/^Title$/i.test(style) ? 1 : 0);
            const list = byTag(block, "w:numPr").length;
            const content = await runs(block);
            root.append(level ? el("h" + Math.min(6, Number(level) + 1), {}, content) : list ? el("ul", {}, el("li", {}, content)) : el("p", {}, content.length ? content : el("br")));
        } else if (block.tagName === "w:tbl") {
            const rows = [];
            for (const tr of byTag(block, "w:tr")) rows.push(byTag(tr, "w:tc").map(tc => byTag(tc, "w:t").map(node => node.textContent).join("")));
            root.append(el("div", { class: "mu-table-wrap" }, el("table", { class: "mu-table" }, el("tbody", {}, rows.map(row => el("tr", {}, row.map(cell => el("td", { text: cell }))))))));
        }
    }
    return root;
}
async function xlsx(read, signal) {
    const engine = await sheetEngine();
    const shared = byTag(xml(await read("xl/sharedStrings.xml") || "<x/>"), "si").map(si => byTag(si, "t").map(node => node.textContent).join(""));
    const workbook = xml(await read("xl/workbook.xml") || "<x/>");
    const rels = xml(await read("xl/_rels/workbook.xml.rels") || "<x/>");
    const targets = new Map(byTag(rels, "Relationship").map(rel => [rel.getAttribute("Id"), rel.getAttribute("Target")]));
    const sheets = [];
    for (const sheet of byTag(workbook, "sheet")) {
        const target = targets.get(sheet.getAttribute("r:id")) || "";
        const doc = xml(await read("xl/" + target.replace(/^\/?xl\//, "").replace(/^\.?\//, "")) || "<x/>");
        const cells = {};
        for (const c of byTag(doc, "c")) {
            const ref = engine.parseA1(c.getAttribute("r"));
            if (!ref) continue;
            const type = c.getAttribute("t");
            const v = byTag(c, "v")[0]?.textContent ?? byTag(c, "t").map(node => node.textContent).join("");
            cells[`${ref.r}:${ref.c}`] = { v: type === "s" ? shared[Number(v)] ?? "" : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : v };
        }
        const merges = byTag(doc, "mergeCell").map(node => engine.parseRangeA1(node.getAttribute("ref"))).filter(Boolean);
        const bounds = engine.parseRangeA1(byTag(doc, "dimension")[0]?.getAttribute("ref"));
        const minRows = merges.reduce((max, merge) => Math.max(max, merge.r2 + 1), Math.max(100, (bounds?.r2 ?? 0) + 1));
        const minCols = merges.reduce((max, merge) => Math.max(max, merge.c2 + 1), Math.max(26, (bounds?.c2 ?? 0) + 1));
        sheets.push({ name: sheet.getAttribute("name"), cells, merges, ...dimensions({ cells }, minRows, minCols) });
    }
    const active = Number(byTag(workbook, "workbookView")[0]?.getAttribute("activeTab"));
    return sheetTabs(sheets, { active, signal, render: (sheet, tabSignal) => sheetGrid(sheet, engine, null, tabSignal) });
}
let workbookCount = 0;
function sheetTabs(sheets, { active = 0, signal, render = sheet => table(sheet.rows, { header: false }) } = {}) {
    const id = "driveWorkbook" + ++workbookCount;
    const container = el("div", { class: "drive-sheets" });
    const tabs = el("div", { class: "mu-tabs drive-sheet-tabs", role: "tablist", "aria-label": t("category_spreadsheet") });
    const body = el("div", { class: "drive-sheet-body", role: "tabpanel", id: id + "Panel" });
    let current, tab;
    const show = index => {
        if (signal?.aborted || index === current) return;
        current = index;
        tab?.abort();
        tab = new AbortController();
        const buttons = [...tabs.querySelectorAll("button")];
        buttons.forEach((button, i) => {
            button.tabIndex = i === index ? 0 : -1;
            button.setAttribute("aria-selected", String(i === index));
        });
        body.setAttribute("aria-labelledby", buttons[index].id);
        body.replaceChildren(render(sheets[index], tab.signal));
    };
    sheets.forEach((sheet, index) => tabs.append(el("button", {
        type: "button", role: "tab", id: id + "Tab" + index, "aria-controls": body.id, text: sheet.name || String(index + 1), onclick: () => show(index),
    })));
    tabs.addEventListener("keydown", event => {
        const step = document.documentElement.dir === "rtl" ? -1 : 1;
        const moves = { ArrowRight: (current + step + sheets.length) % sheets.length, ArrowLeft: (current - step + sheets.length) % sheets.length, Home: 0, End: sheets.length - 1 };
        const next = moves[event.key];
        if (!Number.isInteger(next) || !sheets[next]) return;
        event.preventDefault();
        event.stopPropagation();
        show(next);
        tabs.children[next].focus();
    });
    signal?.addEventListener("abort", () => tab?.abort(), { once: true });
    container.append(tabs, body);
    if (sheets.length) show(Number.isInteger(active) && sheets[active] ? active : 0);
    else body.append(el("p", { class: "mu-muted", text: t("emptySpreadsheet") }));
    return container;
}
async function pptx(zip, read) {
    const names = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
    const root = el("div", { class: "drive-slides" });
    for (const [index, name] of names.entries()) {
        const doc = xml(await read(name));
        const paragraphs = byTag(doc, "a:p").map(p => byTag(p, "a:t").map(node => node.textContent).join("")).filter(Boolean);
        root.append(el("section", { class: "drive-slide mu-card", "aria-label": t("slideNumber", { count: index + 1 }) },
            el("span", { class: "drive-slide-number mu-muted", text: t("slideNumber", { count: index + 1 }) }),
            paragraphs.length ? paragraphs.map((text, i) => el(i === 0 ? "h3" : "p", { text })) : el("p", { class: "mu-muted", text: t("noText") })));
    }
    return root;
}
function opendoc(content, ext) {
    const doc = xml(content || "<x/>");
    if (ext === "ods") {
        const sheets = byTag(doc, "table:table").map(tableNode => ({
            name: tableNode.getAttribute("table:name"),
            rows: byTag(tableNode, "table:table-row").map(row => byTag(row, "table:table-cell").flatMap(cell => Array(Math.min(50, Number(cell.getAttribute("table:number-columns-repeated")) || 1)).fill(cell.textContent))),
        }));
        return sheetTabs(sheets);
    }
    const root = el("article", { class: ext === "odp" ? "drive-slides" : "drive-document" });
    if (ext === "odp") {
        byTag(doc, "draw:page").forEach((page, index) => root.append(el("section", { class: "drive-slide mu-card" }, el("span", { class: "drive-slide-number mu-muted", text: t("slideNumber", { count: index + 1 }) }),
            byTag(page, "text:p").map(p => el("p", { text: p.textContent })))));
        return root;
    }
    const body = byTag(doc, "office:text")[0];
    for (const node of body ? [...body.children] : []) {
        if (node.tagName === "text:h") root.append(el("h" + Math.min(6, Number(node.getAttribute("text:outline-level") || 1) + 1), { text: node.textContent }));
        else if (node.tagName === "text:p") root.append(el("p", { text: node.textContent }));
        else if (node.tagName === "text:list") root.append(el("ul", {}, byTag(node, "text:p").map(p => el("li", { text: p.textContent }))));
        else if (node.tagName === "table:table") root.append(el("div", { class: "mu-table-wrap" }, el("table", { class: "mu-table" }, el("tbody", {}, byTag(node, "table:table-row").map(row => el("tr", {}, byTag(row, "table:table-cell").map(cell => el("td", { text: cell.textContent }))))))));
    }
    return root;
}

/* ---------------------------------------------------------------- text and code (line-virtualized) */
export function codeView(text, { wrap = false } = {}) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const lineHeight = 30;
    const outer = el("div", { class: "drive-code mu-scroll" + (wrap ? " is-wrapped" : ""), tabindex: "0", role: "document" });
    if (wrap) {
        outer.append(el("pre", {}, el("code", { text })));
        return outer;
    }
    const spacer = el("div", { class: "drive-code-spacer", style: `height:${lines.length * lineHeight}px` });
    const layer = el("div", { class: "drive-code-layer" });
    spacer.append(layer);
    outer.append(spacer);
    const digits = String(lines.length).length;
    const paint = () => {
        const first = Math.max(0, Math.floor(outer.scrollTop / lineHeight) - 20);
        const last = Math.min(lines.length, Math.ceil((outer.scrollTop + outer.clientHeight) / lineHeight) + 20);
        layer.style.transform = `translateY(${first * lineHeight}px)`;
        const fragment = document.createDocumentFragment();
        for (let i = first; i < last; i++) fragment.append(el("div", { class: "drive-code-line" }, el("span", { class: "drive-code-number", "aria-hidden": "true", text: String(i + 1).padStart(digits, " ") }), el("span", { text: lines[i] || " " })));
        layer.replaceChildren(fragment);
    };
    outer.addEventListener("scroll", () => requestAnimationFrame(paint), { passive: true });
    requestAnimationFrame(paint);
    new ResizeObserver(paint).observe(outer);
    return outer;
}
export function unsupported(item, onDownload) {
    return el("div", { class: "mu-empty drive-empty" }, el("span", { class: "mu-icon-circle" }, icon("visibility_off")),
        el("span", { class: "drive-empty-title", text: t("noPreview") }), el("span", { class: "mu-muted", text: t("noPreviewDetail") }),
        onDownload ? el("button", { type: "button", class: "mu-btn mu-btn-primary", onclick: onDownload }, icon("download"), t("download")) : null);
}
