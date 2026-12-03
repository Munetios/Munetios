import { el } from "./ui.js";
import { currentLocale } from "./i18n.js";

const HEADER = 36;
const GUTTER = 54;
// Keep the scrollbar within the browser's layout range even for very large worksheets.
const MAX_LAYOUT = 16_000_000;
const validIndex = value => Number.isSafeInteger(value) && value >= 0;
const cellKey = /^(\d{1,7}):(\d{1,6})$/;
let engineLoad;

export function sheetEngine() {
    if (window.SheetsEngine) return Promise.resolve(window.SheetsEngine);
    engineLoad ||= new Promise((resolve, reject) => {
        const script = el("script", { src: "/omniwrite/sheets/sheets-engine.js" });
        script.onload = () => resolve(window.SheetsEngine);
        script.onerror = () => { engineLoad = null; script.remove(); reject(Error("Sheets engine unavailable")); };
        document.head.append(script);
    });
    return engineLoad;
}

export function dimensions(sheet, minimumRows = 1, minimumCols = 1) {
    let rows = validIndex(sheet.rows) ? sheet.rows : minimumRows;
    let cols = validIndex(sheet.cols) ? sheet.cols : minimumCols;
    for (const key of Object.keys(sheet.cells || {})) {
        const match = cellKey.exec(key);
        if (!match) continue;
        rows = Math.max(rows, Number(match[1]) + 1);
        cols = Math.max(cols, Number(match[2]) + 1);
    }
    return { rows: Math.max(minimumRows, rows), cols: Math.max(minimumCols, cols) };
}

function axis(count, sizes, standard, minimum) {
    const overrides = Object.entries(sizes || {}).map(([index, size]) => ({ index: Number(index), size }))
        .filter(({ index, size }) => validIndex(index) && index < count && Number.isFinite(size) && size > 0)
        .sort((a, b) => a.index - b.index);
    let delta = 0;
    for (const entry of overrides) {
        delta += Math.min(MAX_LAYOUT, Math.max(minimum, entry.size)) - standard;
        entry.delta = delta;
    }
    const at = index => {
        let left = 0, right = overrides.length;
        while (left < right) {
            const middle = Math.floor((left + right) / 2);
            if (overrides[middle].index < index) left = middle + 1;
            else right = middle;
        }
        return index * standard + (overrides[left - 1]?.delta || 0);
    };
    const indexAt = offset => {
        let left = 0, right = count - 1;
        while (left < right) {
            const middle = Math.floor((left + right + 1) / 2);
            if (at(middle) <= offset) left = middle;
            else right = middle - 1;
        }
        return left;
    };
    return { at, indexAt, total: at(count) };
}

function cellStyle(style) {
    if (!style || typeof style !== "object") return {};
    const color = value => typeof value === "string" && CSS.supports("color", value) ? value : "";
    return {
        backgroundColor: color(style.bg),
        color: color(style.fc),
        fontStyle: style.i ? "italic" : "",
        textDecoration: [style.u ? "underline" : "", style.st ? "line-through" : ""].filter(Boolean).join(" "),
        textAlign: ["left", "right", "center"].includes(style.ha) ? style.ha : "",
        whiteSpace: style.wrap ? "normal" : "",
    };
}

export function sheetGrid(sheet, engine, evaluator, signal) {
    const { rows, cols } = dimensions(sheet);
    const x = axis(cols, sheet.colWidths, 120, 44);
    const y = axis(rows, sheet.rowHeights, 36, 24);
    const width = Math.min(x.total + GUTTER, MAX_LAYOUT);
    const height = Math.min(y.total + HEADER, MAX_LAYOUT);
    const validMerge = merge => merge && [merge.r1, merge.c1, merge.r2, merge.c2].every(validIndex) &&
        merge.r1 <= merge.r2 && merge.c1 <= merge.c2 && merge.r2 < rows && merge.c2 < cols;
    const merges = Array.isArray(sheet.merges) ? sheet.merges.filter(validMerge) : [];
    const surface = el("div", { class: "drive-sheet-surface", style: { width: width + "px", height: height + "px" } });
    const grid = el("div", { class: "drive-sheet-grid mu-scroll", role: "table", "aria-label": sheet.name,
        "aria-rowcount": rows + 1, "aria-colcount": cols + 1, tabindex: "0", dir: "ltr" }, surface);
    const cell = (role, className, index, left, top, width, height, text, custom = {}) =>
        el("div", { role, class: className, "aria-colindex": index, text, dir: "auto",
            style: { left: left + "px", top: top + "px", width: width + "px", height: height + "px", ...custom } });
    const content = (r, c) => {
        const raw = sheet.cells?.[`${r}:${c}`];
        if (!raw || raw.v == null || raw.v === "") return "";
        if (!evaluator) return String(raw.v);
        try {
            const formula = typeof raw.v === "string" && raw.v.startsWith("=");
            const inferred = formula ? evaluator.inferredFormat(sheet, r, c) : engine.parseLiteral(raw.v).fmt;
            const style = raw.s?.fmt;
            const fmt = style?.t && style.t !== "auto" ? style :
                Number.isFinite(style?.d) ? { ...(inferred || { t: "auto" }), d: style.d } : inferred;
            if (!formula && fmt?.t === "text") return String(raw.v);
            return engine.formatValue(evaluator.value(sheet, r, c), fmt, currentLocale());
        } catch { return String(raw.v); }
    };
    const offset = (scroll, available, virtual, physical) =>
        scroll * Math.max(1, virtual - available) / Math.max(1, physical - available);
    let frame = 0;
    function render() {
        frame = 0;
        if (signal?.aborted || !grid.clientWidth || !grid.clientHeight) return;
        const { scrollLeft, scrollTop, clientWidth, clientHeight } = grid;
        const left = offset(scrollLeft, clientWidth, x.total + GUTTER, width);
        const top = offset(scrollTop, clientHeight, y.total + HEADER, height);
        const c1 = x.indexAt(left), c2 = x.indexAt(left + Math.max(0, clientWidth - GUTTER));
        const r1 = y.indexAt(top), r2 = y.indexAt(top + Math.max(0, clientHeight - HEADER));
        const colX = c => x.at(c) + GUTTER + scrollLeft - left;
        const rowY = r => y.at(r) + HEADER + scrollTop - top;
        const head = el("div", { class: "drive-sheet-header", role: "row", "aria-rowindex": 1, style: { top: scrollTop + "px" } },
            cell("columnheader", "drive-sheet-corner", 1, scrollLeft, 0, GUTTER, HEADER, ""));
        for (let c = c1; c <= c2; c++) {
            head.append(cell("columnheader", "drive-sheet-column", c + 2, colX(c), 0, x.at(c + 1) - x.at(c), HEADER, engine.colName(c)));
        }
        const fragment = document.createDocumentFragment();
        fragment.append(head);
        const visibleMerges = merges.filter(m => m.r2 >= r1 && m.r1 <= r2 && m.c2 >= c1 && m.c1 <= c2);
        for (let r = r1; r <= r2; r++) {
            const rowHeight = y.at(r + 1) - y.at(r);
            const row = el("div", { class: "drive-sheet-row", role: "row", "aria-rowindex": r + 2, style: { top: rowY(r) + "px" } },
                cell("rowheader", "drive-sheet-row-label", 1, scrollLeft, 0, GUTTER, rowHeight, String(r + 1)));
            const rowMerges = visibleMerges.filter(m => m.r1 <= r && m.r2 >= r);
            for (let c = c1; c <= c2; c++) {
                const merge = rowMerges.find(m => m.c1 <= c && m.c2 >= c);
                if (merge && (r !== Math.max(merge.r1, r1) || c !== Math.max(merge.c1, c1))) continue;
                const startR = merge?.r1 ?? r, startC = merge?.c1 ?? c;
                const endR = merge?.r2 ?? r, endC = merge?.c2 ?? c;
                const node = cell("cell", "drive-sheet-cell", startC + 2, colX(startC), rowY(startR) - rowY(r),
                    x.at(endC + 1) - x.at(startC), y.at(endR + 1) - y.at(startR),
                    content(startR, startC), cellStyle(sheet.cells?.[`${startR}:${startC}`]?.s));
                if (merge) {
                    node.setAttribute("aria-colspan", String(endC - startC + 1));
                    node.setAttribute("aria-rowspan", String(endR - startR + 1));
                }
                row.append(node);
            }
            fragment.append(row);
        }
        surface.replaceChildren(fragment);
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
    const resize = new ResizeObserver(schedule);
    resize.observe(grid);
    grid.addEventListener("scroll", schedule, { passive: true });
    signal?.addEventListener("abort", () => {
        resize.disconnect();
        cancelAnimationFrame(frame);
        grid.removeEventListener("scroll", schedule);
    }, { once: true });
    schedule();
    return grid;
}
