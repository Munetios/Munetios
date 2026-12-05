import { el, field, slider, settingRow, switchControl } from "./ui.js";
import { t } from "./i18n.js";

let fontId = 0;

function readMetadata(buffer, signal) {
    return new Promise(resolve => {
        if (signal.aborted) return resolve(null);
        const worker = new Worker(new URL("./font-preview-worker.js", import.meta.url), { type: "module" });
        function finish(data) {
            signal.removeEventListener("abort", cancel);
            worker.terminate();
            resolve(data);
        }
        function cancel() { finish(null); }
        signal.addEventListener("abort", cancel, { once: true });
        worker.addEventListener("message", event => finish(event.data), { once: true });
        worker.addEventListener("error", cancel, { once: true });
        worker.postMessage(buffer, [buffer]);
    });
}

export async function fontPreview(blob, fileName, signal) {
    const raw = await blob.arrayBuffer();
    signal.throwIfAborted();
    const family = "DrivePreviewFont" + ++fontId;
    const font = new FontFace(family, raw);
    const [loaded, meta] = await Promise.all([font.load(), readMetadata(raw.slice(0), signal).catch(() => null)]);
    signal.throwIfAborted();
    document.fonts.add(loaded);
    signal.addEventListener("abort", () => document.fonts.delete(loaded), { once: true });

    const sample = el("textarea", {
        class: "mu-textarea drive-font-sample", rows: "4", spellcheck: "false", dir: "auto",
        "aria-label": t("fontPreviewText"),
    });
    sample.value = t("fontPreviewSample") + "\n0123456789\nABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz";
    sample.style.fontFamily = family + ", sans-serif";
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
    const variations = new Map((meta?.axes || []).map(([tag, axis]) => [tag, axis.default]));
    const enabledSets = new Set();
    const applyVariations = () => {
        sample.style.fontVariationSettings = [...variations].map(([tag, value]) => '"' + tag + '" ' + value).join(", ");
    };
    const axes = (meta?.axes || []).map(([tag, axis]) =>
        slider(axis.name && axis.name !== tag ? axis.name + " (" + tag + ")" : tag,
            { min: axis.min, max: axis.max, step: "any" }, axis.default, value => {
                variations.set(tag, value);
                applyVariations();
            }, value => number.format(value)));
    const styles = (meta?.sets || []).map(tag => {
        const label = tag.toUpperCase();
        return settingRow(label, null, switchControl(label, false, active => {
            if (active) enabledSets.add(tag);
            else enabledSets.delete(tag);
            sample.style.fontFeatureSettings = [...enabledSets].map(feature => '"' + feature + '"').join(", ") || "normal";
        }));
    });
    applyVariations();
    return el("div", { class: "drive-preview-doc drive-font-preview" },
        el("h3", { class: "mu-section-heading", text: meta?.name || fileName }),
        field(t("fontPreviewText"), sample),
        axes.length ? el("fieldset", { class: "drive-font-controls" }, el("legend", { text: t("fontPreviewAxes") }), ...axes) : null,
        styles.length ? el("fieldset", { class: "drive-font-controls" }, el("legend", { text: t("fontPreviewStyles") }), ...styles) : null);
}
