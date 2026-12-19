import { create } from "../vendor/fontkit.js";

self.addEventListener("message", ({ data }) => {
    try {
        const font = create(new Uint8Array(data));
        const axes = Object.entries(font.variationAxes || {})
            .filter(([tag, axis]) => /^[\x20-\x7e]{4}$/.test(tag) && !/["\\]/.test(tag) &&
                [axis.min, axis.max, axis.default].every(Number.isFinite) &&
                axis.min < axis.max && axis.default >= axis.min && axis.default <= axis.max);
        const sets = [...new Set((font.GSUB?.featureList || []).map(feature => feature.tag)
            .filter(tag => /^ss(?:0[1-9]|1[0-9]|20)$/.test(tag)))].sort();
        self.postMessage({ name: font.fullName || font.familyName, axes, sets });
    } catch {
        self.postMessage({ axes: [], sets: [] });
    }
}, { once: true });
