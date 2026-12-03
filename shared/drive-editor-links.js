(function () {
    "use strict";
    const key = id => "munetios-drive-editor-links:" + id;
    const temporary = new Map();
    function list(accountId) {
        if (temporary.has(accountId)) return temporary.get(accountId);
        try { return Object.assign(Object.create(null), JSON.parse(localStorage.getItem(key(accountId)) || "{}")); }
        catch { return Object.create(null); }
    }
    function set(accountId, editorId, link) {
        const links = list(accountId);
        if (link) links[editorId] = link;
        else delete links[editorId];
        try {
            localStorage.setItem(key(accountId), JSON.stringify(links));
            temporary.delete(accountId);
        }
        catch { temporary.set(accountId, links); }
    }
    async function fingerprint(blob) {
        const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
        return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    }
    window.MunetiosDriveEditorLinks = { key, list, set, fingerprint };
})();
