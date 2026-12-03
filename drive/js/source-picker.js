import { t, formatBytes, formatRelative } from "./i18n.js";
import { el, icon, check, segmented, fileLayouts, dialog, button, emptyState, toast } from "./ui.js";

export function pickSourceFiles({ title, iconName, label, emptyTitle, emptyDetail, emptyAction, note, url, openLabel, load, toFile, readError, photos = false }) {
    return new Promise(resolve => {
        const controller = new AbortController();
        const { signal } = controller;
        const account = window.MunetiosAccount;
        const accountId = account?.state.account?.id;
        const selected = new Set();
        const summary = el("span", { class: "mu-muted", role: "status" });
        const grid = el("div", { class: "drive-source-items mu-scroll", role: "group", "aria-label": label, dataset: { layout: photos ? "grid" : "list" } });
        const layout = segmented(t("layout"), fileLayouts(), grid.dataset.layout, value => { grid.dataset.layout = value; });
        const controls = el("div", { class: "drive-source-controls", hidden: true }, summary, layout);
        let result = [], unsubscribe, waitingForUnlock = false;
        const submit = button(t("importSelected"), async () => {
            submit.disabled = true;
            grid.inert = true;
            grid.setAttribute("aria-busy", "true");
            const files = [];
            for (const record of selected) {
                if (signal.aborted) return;
                try { files.push(await toFile(record, signal)); }
                catch { if (!signal.aborted) toast(readError(record), "error"); }
            }
            if (signal.aborted) return;
            if (files.length) {
                result = files;
                picker.close();
            } else {
                submit.disabled = false;
                grid.inert = false;
                grid.removeAttribute("aria-busy");
            }
        }, { primary: true, disabled: true });
        const picker = dialog({
            title, iconName, size: "mu-dialog-lg",
            content: [el("p", { class: "mu-muted drive-dialog-text", text: note }), controls, grid],
            actions: [button(t("cancel"), () => picker.close()), submit],
            onClose: () => { unsubscribe?.(); controller.abort(); resolve(result); },
        });
        unsubscribe = account?.on(state => {
            if (state.account?.id !== accountId || state.revocation) picker.close();
            else if (waitingForUnlock && !["locked", "paused", "signed-out"].includes(state.status)) void populate();
        });

        function update() {
            const count = selected.size;
            const size = photos && formatBytes([...selected].reduce((total, record) => total + record.size, 0));
            summary.textContent = count ? (photos ? t("photosSelected", { count, size }) : t("selectedCount", { count })) : t("noneSelected");
            submit.disabled = !count;
        }
        function tile(record) {
            const fallback = icon(record.icon);
            const preview = el("span", { class: "drive-source-preview", "aria-hidden": "true" },
                record.thumb ? el("img", { src: record.thumb, alt: "", loading: "lazy", decoding: "async", onerror: event => event.target.replaceWith(fallback) }) : fallback);
            const subtitle = photos ? formatBytes(record.size) : t(record.icon === "table_chart" ? "category_spreadsheet" : "category_document");
            const control = check(t("selectFile", { name: record.name }), false, checked => {
                if (checked) selected.add(record); else selected.delete(record);
                update();
            }, { iconOnly: true });
            control.classList.add("mu-tile", "drive-source-item");
            control.append(preview, el("span", { class: "drive-source-text" },
                el("span", { class: "drive-source-name", text: record.name }),
                el("span", { class: "mu-muted drive-source-meta", text: record.date ? `${subtitle} · ${formatRelative(record.date)}` : subtitle })));
            return control;
        }
        async function populate() {
            waitingForUnlock = false;
            grid.setAttribute("aria-busy", "true");
            grid.replaceChildren(el("p", { class: "mu-muted drive-source-message", role: "status", text: t("loading") }));
            try {
                const records = await load(signal);
                if (signal.aborted) return;
                controls.hidden = !records.length;
                if (records.length) {
                    const tiles = document.createDocumentFragment();
                    for (const record of records) tiles.append(tile(record));
                    grid.replaceChildren(tiles);
                } else {
                    const action = emptyAction?.();
                    waitingForUnlock = Boolean(action);
                    grid.replaceChildren(emptyState(action ? "lock" : iconName, action?.title || emptyTitle, action?.detail || emptyDetail,
                        action ? button(action.label, action.run, { primary: true }) :
                            el("a", { class: "mu-btn", href: url, target: "_blank", rel: "noopener" }, icon("open_in_new"), openLabel)));
                }
                update();
            } catch {
                if (!signal.aborted) grid.replaceChildren(emptyState("cloud_off", t("errLoad"), null, button(t("tryAgain"), populate, { primary: true })));
            } finally {
                grid.removeAttribute("aria-busy");
            }
        }
        void populate();
    });
}
