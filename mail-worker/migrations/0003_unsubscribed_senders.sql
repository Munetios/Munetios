-- Addresses the owner unsubscribed from. Mail from them isn't accepted.
CREATE TABLE IF NOT EXISTS unsubscribed_senders (
    mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
    pattern TEXT NOT NULL COLLATE NOCASE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (mailbox_id, pattern)
);
