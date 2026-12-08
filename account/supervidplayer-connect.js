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
        if (typeof id !== "string" || id.length !== 36 || !["session", "switch", "signout"].includes(action)) return;
        const mutation = action !== "session";
        if (mutation && (typeof accountId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(accountId))) return;
        const reply = result => event.source.postMessage({ id, ...result }, videoOrigin);

        try {
            const response = await fetch(`/api/auth/${action}`, {
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                signal: AbortSignal.timeout(8000),
                ...(mutation ? {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ accountId }),
                } : {}),
            });
            const data = await response.json();
            if (!response.ok) { reply({ error: data.error || "unavailable" }); return; }
            const preferences = data.account ? settings(data.account) : {};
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
