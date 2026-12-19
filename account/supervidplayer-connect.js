(() => {
    "use strict";

    const videoOrigin = "https://video.munetios.com";
    const accountsOrigin = "https://accounts.munetios.com";
    if (location.origin !== accountsOrigin || window.parent === window) return;

    function settings(account) {
        try { return JSON.parse(localStorage.getItem(`munetios-account-settings:${account.id}`)) || {}; }
        catch { return {}; }
    }

    function profile(account, preferences) {
        if (!account?.id) return null;
        const email = account.email || "";
        return {
            id: account.id,
            displayName: account.displayName || "",
            email: preferences.maskEmail === true && email.includes("@") ? `•••@${email.split("@").pop()}` : email,
            picture: preferences.showPictures === false ? null : account.picture || null,
        };
    }

    window.addEventListener("message", async event => {
        if (event.origin !== videoOrigin || event.source !== window.parent) return;
        const { id, action, accountId } = event.data || {};
        if (typeof id !== "string" || id.length !== 36 || !["session", "switch", "signout", "notify-status", "notify-enable"].includes(action)) return;
        const mutation = !["session", "notify-status"].includes(action);
        if (["switch", "signout"].includes(action) && (typeof accountId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(accountId))) return;
        const reply = result => event.source.postMessage({ id, ...result }, videoOrigin);

        try {
            const notify = action.startsWith("notify-");
            const response = await fetch(notify ? "/api/supervidplayer/notify" : `/api/auth/${action}`, {
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                signal: AbortSignal.timeout(8000),
                ...(notify ? { method: action === "notify-enable" ? "POST" : "GET", ...(mutation ? { headers: { "Content-Type": "application/json" }, body: "{}" } : {}) } : mutation ? {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ accountId }),
                } : {}),
            });
            const data = await response.json();
            if (!response.ok) { reply({ error: data.error || "unavailable" }); return; }
            const preferences = data.account ? settings(data.account) : {};
            if (notify) { reply({ notification: { enabled: data.enabled === true } }); return; }
            reply({
                session: {
                    account: profile(data.account, preferences),
                    accounts: (data.accounts || []).map(account => profile(account, preferences)).filter(Boolean),
                },
            });
        } catch {
            reply({ error: "unavailable" });
        }
    });
})();
