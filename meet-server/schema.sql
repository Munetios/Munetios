-- Munetios Meet schema (MySQL 8 / MariaDB 10.6+). Applied automatically unless AUTH_AUTO_MIGRATE=false.
-- Live meeting state (participants, signaling, chat during a meeting, activities) stays in memory.
-- Only data that must survive restarts is stored here. No meeting media is ever stored.

CREATE TABLE IF NOT EXISTS munetios_meet_meetings (
    id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    code CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_id BIGINT UNSIGNED NOT NULL,
    kind VARCHAR(16) CHARACTER SET ascii NOT NULL,
    parent_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
    title VARCHAR(400) NOT NULL DEFAULT '',
    description TEXT NULL,
    starts_at BIGINT NULL,
    duration_min INT UNSIGNED NULL,
    recurrence VARCHAR(16) CHARACTER SET ascii NULL,
    time_zone VARCHAR(64) CHARACTER SET ascii NULL,
    settings TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    last_active_at BIGINT NULL,
    ended_at BIGINT NULL,
    expires_at BIGINT NULL,
    UNIQUE KEY munetios_meet_code (code),
    KEY munetios_meet_owner (owner_id, kind),
    KEY munetios_meet_expiry (expires_at)
);

CREATE TABLE IF NOT EXISTS munetios_meet_invitations (
    id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    meeting_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    inviter_id BIGINT UNSIGNED NOT NULL,
    invitee_email VARCHAR(320) NULL,
    invitee_id BIGINT UNSIGNED NULL,
    status VARCHAR(12) CHARACTER SET ascii NOT NULL DEFAULT 'pending',
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    responded_at BIGINT NULL,
    UNIQUE KEY munetios_meet_invitation_token (token_hash),
    KEY munetios_meet_invitation_meeting (meeting_id),
    KEY munetios_meet_invitation_invitee (invitee_id, status)
);

CREATE TABLE IF NOT EXISTS munetios_meet_history (
    meeting_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    joined_at BIGINT NOT NULL,
    left_at BIGINT NULL,
    PRIMARY KEY (meeting_id, account_id, joined_at),
    KEY munetios_meet_history_account (account_id, joined_at)
);

CREATE TABLE IF NOT EXISTS munetios_meet_saved_links (
    account_id BIGINT UNSIGNED NOT NULL,
    code CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    label VARCHAR(400) NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    PRIMARY KEY (account_id, code)
);

CREATE TABLE IF NOT EXISTS munetios_meet_preferences (
    account_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    prefs MEDIUMTEXT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS munetios_meet_blocked (
    account_id BIGINT UNSIGNED NOT NULL,
    blocked_id BIGINT UNSIGNED NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (account_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS munetios_meet_recordings (
    id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    meeting_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    title VARCHAR(400) NOT NULL DEFAULT '',
    started_at BIGINT NOT NULL,
    ended_at BIGINT NOT NULL,
    duration_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
    size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
    mime VARCHAR(80) CHARACTER SET ascii NOT NULL DEFAULT '',
    quality VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'standard',
    storage VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'device',
    created_at BIGINT NOT NULL,
    KEY munetios_meet_recordings_account (account_id, created_at)
);

CREATE TABLE IF NOT EXISTS munetios_meet_chat_logs (
    meeting_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    data MEDIUMTEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    KEY munetios_meet_chat_expiry (expires_at)
);
