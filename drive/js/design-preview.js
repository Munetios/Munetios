// Previews of OmniWrite designs (.mdesign) and 3D models (.obj, .stl), drawn on this device with the Design editor's own engines.
import { el } from "./ui.js";
import { t } from "./i18n.js";

const loads = new Map();
function engine(name, src) {
    if (window[name]) return Promise.resolve(window[name]);
    if (!loads.has(src)) loads.set(src, new Promise((resolve, reject) => {
        const script = el("script", { src });
        script.onload = () => resolve(window[name]);
        script.onerror = () => { loads.delete(src); script.remove(); reject(Error("Design engine unavailable")); };
        document.head.append(script);
    }));
    return loads.get(src);
}
const flat = () => engine("OmniDesign2D", "/omniwrite/design/design-2d.js");
const solid = () => engine("OmniDesign3D", "/omniwrite/design/design-3d.js");
const engineFor = page => page.kind === "3d" ? solid() : flat();

export function designData(json) {
    const data = json?.format === "mdesign" && json.version === 1 ? json.data : null;
    if (!Array.isArray(data?.pages) || !data.pages.length) throw Error("Invalid design");
    return { ...data, pages: data.pages.filter(page => page && typeof page === "object"), assets: data.assets && typeof data.assets === "object" ? data.assets : {} };
}
// A model file becomes a design with one 3D page.
async function modelData(blob, name) {
    const model = (await solid()).importModel(name, await blob.arrayBuffer());
    const { w, d, h } = model.size;
    return { pages: [{ kind: "3d", objects: [{ id: "model", type: "mesh", asset: "model", x: 0, y: 0, z: h / 2, w, d, h }] }], assets: { model: model.assetString } };
}
const read = async (blob, kind, name) => kind === "model" ? modelData(blob, name) : designData(JSON.parse(await blob.text()));
const draw = async (page, assets, width, height) => (await engineFor(page)).thumbnail(page, assets, width, height);

export async function designThumbnail(blob, kind, name) {
    const { pages, assets } = await read(blob, kind, name);
    return draw(pages[0], assets, 480, 360);
}
export async function designPreview(blob, kind, name, signal) {
    const { pages, assets } = await read(blob, kind, name);
    const holder = el("div", { class: "drive-preview-design" });
    for (const [index, page] of pages.entries()) {
        const canvas = await draw(page, assets, 1600, 1200);
        signal?.throwIfAborted();
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", page.name || (pages.length > 1 ? t("fileOfFiles", { index: index + 1, count: pages.length }) : name));
        holder.append(canvas);
    }
    return holder;
}
// Words in a design, for Drive's content search.
export function designText(json) {
    const data = designData(json), words = [data.title];
    const visit = list => { for (const object of Array.isArray(list) ? list : []) {
        words.push(object.name, object.text);
        for (const row of Array.isArray(object.cells) ? object.cells : []) words.push(...[row].flat(2).map(cell => typeof cell === "string" ? cell : cell?.text));
        visit(object.children);
    } };
    for (const page of data.pages) { words.push(page.name); visit(page.objects); }
    return words.filter(word => typeof word === "string").join(" ");
}
