import { el } from "./ui.js";

let library;

function loadLibrary() {
    return library ||= fetch("/drive/vendor/preview-runtime.js").then(response => {
        if (!response.ok) throw new Error("Unavailable preview runtime");
        return response.text();
    }).catch(() => { library = null; return ""; });
}

// Serialized into the dedicated worker after the self-contained DOM library. Only the worker's
// virtual document is available to file scripts. The frame sanitizes every rendered update.
function previewWorker() {
    lockdown();
    const network = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "importScripts", "Worker", "SharedWorker", "BroadcastChannel"];
    for (const name of network) Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
    const nodeAttr = "data-drive-preview-node";
    const nodeIds = new WeakMap();
    let nodes = new Map();
    let nextId = 0;
    let document;
    let realm;
    let send;
    let redrawQueued = false;

    function render() {
        nodes = new Map();
        for (const element of document.body.querySelectorAll("*")) {
            if (!nodeIds.has(element)) nodeIds.set(element, String(++nextId));
            const id = nodeIds.get(element);
            if (element.getAttribute(nodeAttr) !== id) element.setAttribute(nodeAttr, id);
            nodes.set(id, element);
        }
        send({ markup: document.body.innerHTML });
    }

    function queueRender() {
        if (redrawQueued) return;
        redrawQueued = true;
        setTimeout(() => { redrawQueued = false; render(); }, 0);
    }

    function dispatch(event) {
        const data = event.data;
        const node = nodes.get(data.node);
        if (!node) return;
        if (typeof data.value === "string") node.value = data.value;
        if (typeof data.checked === "boolean") node.checked = data.checked;
        const forwarded = new realm.Event(data.type, { bubbles: true, cancelable: true });
        for (const key of ["key", "code", "ctrlKey", "shiftKey", "altKey", "metaKey"]) forwarded[key] = data[key];
        node.dispatchEvent(forwarded);
        queueRender();
    }

    globalThis.addEventListener("message", ({ data }) => {
        const { port, markup, scripts } = data;
        send = port.postMessage.bind(port);
        port.onmessage = dispatch;
        ({ document, window: realm } = DrivePreviewDOM.parseHTML("<html><head></head><body>" + markup + "</body></html>"));
        const preview = new Compartment({
            globals: {
                document, HTMLElement: realm.HTMLElement, Node: realm.Node, Event: realm.Event, CustomEvent: realm.CustomEvent,
                MutationObserver: realm.MutationObserver,
                addEventListener: realm.addEventListener, removeEventListener: realm.removeEventListener,
                setTimeout: (callback, delay, ...args) => setTimeout(() => callback(...args), delay),
                clearTimeout: handle => clearTimeout(handle),
                setInterval: (callback, delay, ...args) => setInterval(() => callback(...args), delay),
                clearInterval: handle => clearInterval(handle),
                requestAnimationFrame: callback => setTimeout(() => callback(performance.now()), 16),
                cancelAnimationFrame: handle => clearTimeout(handle),
            },
            __options__: true,
        });
        const scope = preview.globalThis;
        Object.assign(scope, { window: scope, self: scope });
        // LinkeDOM's defaultView normally exposes a proxy over the worker global.
        // Every document produced inside this worker must return the compartment's globals.
        let prototype = Object.getPrototypeOf(document);
        while (!Object.getOwnPropertyDescriptor(prototype, "defaultView")) prototype = Object.getPrototypeOf(prototype);
        Object.defineProperty(prototype, "defaultView", { get: () => scope, configurable: false });
        new realm.MutationObserver(queueRender).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        for (const source of scripts) {
            try { preview.evaluate(source); } catch (error) { console.warn("Drive HTML preview script:", error?.message); }
        }
        document.dispatchEvent(new realm.Event("DOMContentLoaded"));
        realm.dispatchEvent(new realm.Event("load"));
        queueRender();
    }, { once: true });
}

export function htmlPreview(markup, name, note) {
    const frame = el("iframe", {
        class: "drive-preview-frame is-light", referrerpolicy: "no-referrer",
        title: name, src: "/drive/html-preview-frame/",
    });
    frame.addEventListener("load", async () => {
        const workerLibrary = /<script[\s/>]/i.test(markup) ? await loadLibrary() : "";
        // This navigation can be served offline by the service worker. Its response CSP must create an opaque origin.
        if (!frame.isConnected || frame.contentDocument) return;
        frame.contentWindow.postMessage({
            type: "drive-html-preview", markup, note, workerLibrary, workerBootstrap: previewWorker.toString(),
        }, "*");
    }, { once: true });
    return frame;
}
