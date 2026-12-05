CREATE TABLE IF NOT EXISTS munetios_meet_meetings (
    id TEXT NOT NULL PRIMARY KEY,
    code TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    parent_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    description TEXT,
    starts_at INTEGER,
    duration_min INTEGER,
    recurrence TEXT,
    time_zone TEXT,
    settings TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_active_at INTEGER,
    ended_at INTEGER,
    expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS munetios_meet_invitations (
    id TEXT NOT NULL PRIMARY KEY,
    token_hash TEXT NOT NULL,
    meeting_id TEXT NOT NULL,
    inviter_id TEXT NOT NULL,
    invitee_email TEXT,
    invitee_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    responded_at INTEGER
);

CREATE TABLE IF NOT EXISTS munetios_meet_history (
    meeting_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    left_at INTEGER,
    PRIMARY KEY (meeting_id, account_id, joined_at)
);

CREATE TABLE IF NOT EXISTS munetios_meet_saved_links (
    account_id TEXT NOT NULL,
    code TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, code)
);

CREATE TABLE IF NOT EXISTS munetios_meet_preferences (
    account_id TEXT NOT NULL PRIMARY KEY,
    prefs TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS munetios_meet_blocked (
    account_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS munetios_meet_recordings (
    id TEXT NOT NULL PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    mime TEXT NOT NULL DEFAULT '',
    quality TEXT NOT NULL DEFAULT 'standard',
    storage TEXT NOT NULL DEFAULT 'device',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS munetios_meet_chat_logs (
    meeting_id TEXT NOT NULL PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS munetios_meet_code ON munetios_meet_meetings (code);
CREATE INDEX IF NOT EXISTS munetios_meet_owner ON munetios_meet_meetings (owner_id, kind);
CREATE INDEX IF NOT EXISTS munetios_meet_expiry ON munetios_meet_meetings (expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS munetios_meet_invitation_token ON munetios_meet_invitations (token_hash);
CREATE INDEX IF NOT EXISTS munetios_meet_invitation_meeting ON munetios_meet_invitations (meeting_id);
CREATE INDEX IF NOT EXISTS munetios_meet_invitation_invitee ON munetios_meet_invitations (invitee_id, status);
CREATE INDEX IF NOT EXISTS munetios_meet_history_account ON munetios_meet_history (account_id, joined_at);
CREATE INDEX IF NOT EXISTS munetios_meet_recordings_account ON munetios_meet_recordings (account_id, created_at);
CREATE INDEX IF NOT EXISTS munetios_meet_chat_expiry ON munetios_meet_chat_logs (expires_at);
