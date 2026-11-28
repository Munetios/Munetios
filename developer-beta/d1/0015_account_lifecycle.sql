CREATE TABLE IF NOT EXISTS munetios_account_activity (
    account_id INTEGER PRIMARY KEY REFERENCES munetios_accounts(id) ON DELETE CASCADE,
    last_active_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS munetios_account_activity_expiry ON munetios_account_activity(last_active_at);

INSERT OR IGNORE INTO munetios_account_activity (account_id, last_active_at)
SELECT id, unixepoch() * 1000 FROM munetios_accounts;

CREATE TABLE IF NOT EXISTS munetios_signup_events (
    id INTEGER PRIMARY KEY,
    source_key TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS munetios_signup_events_source ON munetios_signup_events(source_key, created_at);
CREATE INDEX IF NOT EXISTS munetios_signup_events_expiry ON munetios_signup_events(created_at);

CREATE TRIGGER IF NOT EXISTS munetios_signup_event_limit
BEFORE INSERT ON munetios_signup_events
WHEN (SELECT COUNT(*) FROM munetios_signup_events
      WHERE source_key = NEW.source_key AND created_at > NEW.created_at - 3600000) >= 20
BEGIN
    SELECT RAISE(ABORT, 'signupRateLimited');
END;
