import { WorkerEntrypoint } from "cloudflare:workers";
import { findMailboxMessages, readMailboxMessage } from "./src/mcp-read.js";

export { default, MailboxHub } from "./worker.js";

export class MunetiosMailMcp extends WorkerEntrypoint {
    findMessages(accountId, query, limit) {
        return findMailboxMessages(this.env, accountId, query, limit);
    }

    readMessage(accountId, id) {
        return readMailboxMessage(this.env, accountId, id);
    }
}
