import { accessibleMailboxes } from "./mailbox.js";
import { listMessages, ownedMessages, messageBody, summary } from "./messages.js";
import { htmlToText } from "./util.js";

const identity = accountId => ({ accountIds: new Set([accountId]) });

const describe = message => ({
    id: message.id, subject: message.subject, from: message.from, to: message.to,
    date: message.date, folder: message.folder, snippet: message.snippet,
});

export async function findMailboxMessages(env, accountId, query, limit) {
    if (typeof query !== "string" || !query.trim()) return [];
    const mailboxes = await accessibleMailboxes(env, identity(accountId));
    const { messages } = await listMessages(env, mailboxes, { view: "search", q: query.trim().slice(0, 200), limit });
    return messages.map(describe);
}

export async function readMailboxMessage(env, accountId, id) {
    if (typeof id !== "string" || !/^m_[a-z0-9]{15}$/.test(id)) return null;
    try {
        const [row] = await ownedMessages(env, identity(accountId), [id]);
        if (row.direction === "draft") return describe(summary(row));
        const body = await messageBody(env, row);
        const text = body.text || htmlToText(body.html);
        return { ...describe(summary(row)), text: text.slice(0, 80000), truncated: text.length > 80000 };
    } catch (error) {
        if (error.status === 404 || error.code === "mailNotFound" || error.message === "mailNotFound") return null;
        throw error;
    }
}
