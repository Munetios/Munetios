import { state } from "./state.js";
import { t, formatBytes } from "./i18n.js";
import { el, button, check, dialog, pickFiles } from "./ui.js";
import { upload } from "./uploads.js";

const Types = window.MunetiosDriveTypes;

function product(parts) {
    const source = parts[0].toLowerCase().replace(/^google /, "");
    const name = parts.at(-1);
    if (source === "mail" || source === "gmail" || /\.mbox$/i.test(name)) return "Gmail";
    if (source === "photos") return "Google Photos";
    if (source === "meet" || parts.some(segment => /^(meet recordings|google meet)$/i.test(segment))) return "Google Meet";
    if (source === "calendar") return "Google Calendar";
    if (source === "contacts") return "Google Contacts";
    if (source === "keep") return "Google Keep";
    if (source === "docs" || /^(drive|my drive)$/.test(source) && /\.(docx?|odt|gdoc|rtf)$/i.test(name)) return "Google Docs";
    if (source === "sheets" || /^(drive|my drive)$/.test(source) && /\.(xlsx?|ods|gsheet|csv|tsv)$/i.test(name)) return "Google Sheets";
    if (source === "slides" || /^(drive|my drive)$/.test(source) && /\.(pptx?|odp|gslides)$/i.test(name)) return "Google Slides";
    if (source === "drive" || source === "my drive") return "Google Drive";
    return parts.length > 1 ? parts[0] : "Google Takeout";
}

async function unpack(entry, file, signal) {
    const writer = new window.zip.BlobWriter(file.type);
    const blob = await entry.getData(writer, {
        checkSignature: true, signal,
        onprogress(bytes) {
            if (bytes > file.size) throw new Error("Invalid ZIP length");
        },
    });
    if (blob.size !== file.size) throw new Error("Invalid ZIP size");
    return new File([blob], file.name, file);
}

export async function scan(files, signal, directories = null) {
    const groups = new Map();
    const taken = new Set();
    const suffix = new Map();
    let tick = performance.now();
    for (const source of files) {
        signal.throwIfAborted();
        const add = (path, entry) => {
            const parts = path.replaceAll("\\", "/").split("/");
            while (parts[0] === ".") parts.shift();
            if (!directories && /^takeout$/i.test(parts[0])) parts.shift();
            if (!directories && (parts[0] === "__MACOSX" || parts.at(-1) === ".DS_Store" || /^archive_browser\.html$/i.test(parts[0]))) return;
            if (!parts.length || parts.some(part => !Types.cleanName(part) || /[\x00-\x1f\x7f]|^[a-z]:/i.test(part))) throw new Error("Invalid path");
            if (entry?.directory) {
                directories.add(parts.map(Types.cleanName).join("/"));
                return;
            }
            const category = directories ? "zip" : product(parts);
            const name = Types.cleanName(parts.pop());
            const pathName = parts.map(Types.cleanName).join("/");
            let unique = name;
            const key = pathName + "/" + name.toLowerCase();
            for (let n = suffix.get(key) || 2; taken.has(pathName + "/" + unique.toLowerCase()); n++) {
                suffix.set(key, n + 1);
                unique = name.replace(/(\.[^.]+)?$/, " (" + n + ")$1");
                if (!Types.cleanName(unique)) throw new Error("Invalid name");
            }
            taken.add(pathName + "/" + unique.toLowerCase());
            const file = entry ? {
                name: unique, size: entry.uncompressedSize, type: Types.mimeOf(unique),
                lastModified: entry.lastModDate?.getTime() || source.lastModified,
            } : unique === source.name ? source : new File([source], unique, { type: source.type, lastModified: source.lastModified });
            if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error("Invalid size");
            if (!groups.has(category)) groups.set(category, []);
            groups.get(category).push({ path: pathName, file, load: entry ? abort => unpack(entry, file, abort) : null });
        };
        if (!directories && source.webkitRelativePath) {
            add(source.webkitRelativePath);
        } else {
            await import("../vendor/zip-native.min.js");
            const archive = new window.zip.ZipReader(new window.zip.BlobReader(source), { useWebWorkers: false });
            try {
                for await (const entry of archive.getEntriesGenerator({ signal })) {
                    if (performance.now() - tick > 10) {
                        await new Promise(resolve => setTimeout(resolve, 0));
                        signal.throwIfAborted();
                        tick = performance.now();
                    }
                    if (entry.directory && !directories) continue;
                    if (entry.encrypted || entry.symlink || entry.unixMode && (entry.unixMode & 0xf000) === 0xa000) throw new Error("Unsupported ZIP entry");
                    const path = entry.filename.replaceAll("\\", "/");
                    if (entry.directory && path === "./") continue;
                    add(entry.directory ? path.replace(/\/$/, "") : path, entry);
                }
            } finally { await archive.close(); }
        }
    }
    if (!groups.size && !directories?.size) throw new Error("Empty export");
    return groups;
}

export function openTakeout() {
    const accountId = state.account.id;
    const guest = state.guest;
    const controller = new AbortController();
    const status = el("p", { class: "drive-dialog-text", role: "status" });
    const list = el("div", { class: "drive-dialog-body" });
    const zip = button(t("takeoutZip"), () => choose(false), { iconName: "folder_zip" });
    const folder = button(t("folderUpload"), () => choose(true), { iconName: "folder_open" });
    const submit = button(t("importSelected"), start, { primary: true, disabled: true });
    const selected = new Set();
    const modal = dialog({
        title: t("takeout"), iconName: "drive_folder_upload", size: "mu-dialog-md",
        content: [el("p", { class: "drive-dialog-text", text: t("takeoutNote") }),
            guest ? el("p", { class: "drive-dialog-text", text: t("guestLocal") }) : null,
            el("div", { class: "drive-quick" }, zip, folder), list, status],
        actions: [button(t("cancel"), () => modal.close()), submit],
        onClose: () => controller.abort(),
    });
    function update() {
        const entries = [...selected].flat();
        const size = entries.reduce((total, entry) => total + entry.file.size, 0);
        const usage = state.usage;
        const full = usage && size > usage.quota - usage.used - (usage.reserved || 0);
        status.textContent = t("takeoutTotal", { count: entries.length, size: formatBytes(size) }) + (full ? " · " + t("errStorageFull") : "");
        submit.disabled = !entries.length || !!full;
    }
    async function choose(directory) {
        const files = await pickFiles({ directory, accept: directory ? "" : ".zip" });
        if (!files.length || controller.signal.aborted) return;
        zip.disabled = folder.disabled = submit.disabled = true;
        selected.clear();
        list.replaceChildren();
        status.textContent = t("loading");
        try {
            const groups = await scan(files, controller.signal);
            for (const [name, items] of groups) {
                selected.add(items);
                const size = items.reduce((total, entry) => total + entry.file.size, 0);
                list.append(check(name + " · " + t("takeoutTotal", { count: items.length, size: formatBytes(size) }), true, value => {
                    if (value) selected.add(items); else selected.delete(items);
                    update();
                }));
            }
            update();
        } catch {
            status.textContent = t("takeoutInvalid");
        } finally { zip.disabled = folder.disabled = false; }
    }
    async function start() {
        if (state.account?.id !== accountId || state.guest !== guest) return modal.close();
        const root = "Google Takeout " + new Date().toISOString().slice(0, 10) + " " + crypto.randomUUID().slice(0, 8);
        const entries = [...selected].flat().map(item => ({ ...item, path: root + (item.path ? "/" + item.path : "") }));
        if (guest) {
            zip.disabled = folder.disabled = submit.disabled = list.inert = true;
        } else modal.close();
        await upload(entries, { parentId: state.rootId, signal: guest ? controller.signal : null,
            progress: file => { status.textContent = t("loading") + " " + file.name; } });
        if (guest) modal.close();
    }
}
