// AI spam protection (Settings > Spam protection, off until the owner turns it on for a mailbox).
// New mail waits here while Munetios AI looks at it. The AI can only add protection: it never clears a message the
// rules already caught, so text written to trick the AI can't get a message into the inbox. If the AI is slow or
// unavailable, the message is delivered with the rule result, so mail is never lost.
import { header, extractLinks } from "./rules.js";
import { messageText } from "./phishing.js";
import { normalizeEmail, opsLog } from "./util.js";

const WAIT_MS = 20_000; // how long a message can wait for the AI
// How sure the AI has to be at each spam sensitivity.
const NEEDED = { relaxed: ["high"], standard: ["high", "medium"], strict: ["high", "medium", "low"] };

// What the AI sees. The recipient's address and attachment contents are never included.
export function aiInput(parsed, auth, reasons) {
    return {
        fromName: parsed.from?.name || "", from: normalizeEmail(parsed.from?.address), replyTo: normalizeEmail(parsed.replyTo?.[0]?.address), subject: parsed.subject || "",
        auth, mailingList: Boolean(header(parsed, "list-id") || header(parsed, "list-unsubscribe")), signs: reasons, text: messageText(parsed),
        links: extractLinks(parsed.html).map(link => ({ text: link.text, href: link.href })), attachments: (parsed.attachments || []).map(item => item.filename || "").filter(Boolean),
    };
}

// Returns the spam result to use: the rules' own, or one the AI marked as spam or phishing.
export async function checkWithAi(env, parsed, { spam, auth, sensitivity = "standard", waitMs = WAIT_MS }) {
    if (!env.AI_SPAM || spam.spam) return spam;
    let timer;
    try {
        const result = await Promise.race([
            env.AI_SPAM.check(aiInput(parsed, auth, spam.reasons)),
            new Promise((_, stop) => { timer = setTimeout(() => stop(new Error("timeout")), waitMs); }),
        ]);
        if (!["safe", "spam", "phishing"].includes(result?.verdict)) throw new Error("unavailable");
        if (result.verdict === "safe" || !(NEEDED[sensitivity] || NEEDED.standard).includes(result.confidence)) { await opsLog(env.MAIL_DB, "aiSpam", "passed"); return spam; }
        await opsLog(env.MAIL_DB, "aiSpam", result.verdict);
        return { score: Math.max(spam.score, 7), reasons: [...spam.reasons, result.verdict === "phishing" ? "aiPhishing" : "aiSpam"], spam: true };
    } catch {
        await opsLog(env.MAIL_DB, "aiSpam", "unavailable");
        return spam;
    } finally { clearTimeout(timer); }
}
