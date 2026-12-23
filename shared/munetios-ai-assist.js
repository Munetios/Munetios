// Munetios AI Assist client for Munetios Mail, OmniWrite, Tasks, and Calendar.
// Streams replies from /api/ai/assist (GPT-OSS with safety filters: the munetios-ai Worker on Cloudflare Workers AI, or
// the Node ai-server against a self-hosted model) as server-sent events.
// Streamed text is a preview: callers should only let people insert the text passed to the resolved promise, which the
// server sends after its final safety check.
(() => {
    "use strict";
    const BASE = "/api/ai/assist";

    class AssistError extends Error {
        constructor(code, stage = "") { super(code); this.code = code; this.stage = stage; }
    }

    let statusPromise = null;
    function status(force = false) {
        if (!statusPromise || force) {
            statusPromise = fetch(BASE + "/status", { credentials: "same-origin", cache: "no-store" })
                .then(response => response.ok ? response.json() : { available: false })
                .catch(() => ({ available: false, offline: !navigator.onLine }));
        }
        return statusPromise;
    }

    // request: { app, task, prompt, source, context, locale }. Resolves with the approved text.
    async function stream(request, { onDelta, onStatus, signal } = {}) {
        if (!navigator.onLine) throw new AssistError("offline");
        let response;
        try {
            response = await fetch(BASE, {
                method: "POST", credentials: "same-origin", cache: "no-store", signal,
                headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
                body: JSON.stringify(request),
            });
        } catch (error) {
            if (error?.name === "AbortError") throw error;
            throw new AssistError(navigator.onLine ? "aiUnavailable" : "offline");
        }
        if (!response.ok || !(response.headers.get("Content-Type") || "").includes("text/event-stream")) {
            const data = await response.json().catch(() => ({}));
            if (data.error === "contentBlocked") throw new AssistError("blocked", data.stage || "request");
            throw new AssistError(data.error === "invalidRequest" ? "invalidRequest" : "aiUnavailable");
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let preview = "";
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let index;
            while ((index = buffer.indexOf("\n\n")) >= 0) {
                const block = buffer.slice(0, index);
                buffer = buffer.slice(index + 2);
                let event = "message";
                let data = "";
                for (const line of block.split("\n")) {
                    if (line.startsWith("event:")) event = line.slice(6).trim();
                    else if (line.startsWith("data:")) data += line.slice(5).trim();
                }
                let payload = {};
                try { payload = data ? JSON.parse(data) : {}; } catch { continue; }
                if (event === "delta" && typeof payload.text === "string") { preview += payload.text; onDelta?.(preview, payload.text); }
                else if (event === "status") onStatus?.(payload.stage);
                else if (event === "done") { reader.cancel().catch(() => {}); return String(payload.text || preview); }
                else if (event === "blocked") { reader.cancel().catch(() => {}); throw new AssistError("blocked", payload.stage || "reply"); }
                else if (event === "error") { reader.cancel().catch(() => {}); throw new AssistError(payload.error || "aiUnavailable"); }
            }
        }
        throw new AssistError("aiUnavailable");
    }

    const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

    // Plain text from the model → safe HTML paragraphs and lists. Markdown emphasis is dropped (no bold text).
    function toHtml(text) {
        const blocks = String(text || "").replace(/\r\n?/g, "\n").replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").split(/\n{2,}/);
        const out = [];
        for (const block of blocks) {
            const lines = block.split("\n").map(line => line.trimEnd()).filter(line => line.trim());
            if (!lines.length) continue;
            let list = null;
            let paragraph = [];
            const flushParagraph = () => { if (paragraph.length) out.push("<p>" + paragraph.map(escapeHtml).join("<br>") + "</p>"); paragraph = []; };
            const flushList = () => { if (list) out.push(`<${list.tag}>` + list.items.map(item => "<li>" + escapeHtml(item) + "</li>").join("") + `</${list.tag}>`); list = null; };
            for (const line of lines) {
                const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
                const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
                if (bullet || numbered) {
                    flushParagraph();
                    const tag = bullet ? "ul" : "ol";
                    if (list && list.tag !== tag) flushList();
                    if (!list) list = { tag, items: [] };
                    list.items.push((bullet || numbered)[1].replace(/^#+\s*/, ""));
                } else {
                    flushList();
                    paragraph.push(line.replace(/^#+\s*/, ""));
                }
            }
            flushParagraph();
            flushList();
        }
        return out.join("");
    }

    window.MunetiosAIAssist = Object.freeze({ status, stream, toHtml, escapeHtml, AssistError });
})();
