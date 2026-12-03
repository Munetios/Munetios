// Shared app state and a tiny event bus for Munetios Drive.
export const state = {
    boot: null,          // /bootstrap response for the active account
    account: null,       // { id, email, name }
    guest: false,
    rootId: null,
    prefsRaw: {},        // saved preferences (sanitized on read)
    prefs: null,         // resolved preferences with defaults
    route: { name: "home", id: null, params: {} },
    items: [],           // items in the current view
    cursor: null,        // next page cursor for the current view
    loading: false,
    selection: new Set(),
    anchor: null,        // last clicked item id for Shift selection
    focusId: null,
    folder: null,        // the open folder (item json) with role
    breadcrumbs: [],
    view: "grid",
    sort: "name",
    sortDir: "asc",
    usage: null,
    offline: !navigator.onLine,
    clipboard: null,     // { mode: "copy" | "cut", ids: [] }
    vaultKey: null,      // unlocked Locked files key (memory only)
    detailsOpen: false,
};

const listeners = new Map();
export function on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => listeners.get(event)?.delete(handler);
}
export function emit(event, detail) {
    for (const handler of listeners.get(event) || []) {
        try { handler(detail); } catch (error) { console.error(error); }
    }
}
export const byId = id => state.items.find(item => item.id === id) || null;
export const selectedItems = () => state.items.filter(item => state.selection.has(item.id));
