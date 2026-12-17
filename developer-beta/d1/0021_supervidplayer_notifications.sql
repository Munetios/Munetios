-- Account-specific, opt-in launch notification requests for SuperVidPlayer.
-- A single row per account prevents duplicate signups across devices.
CREATE TABLE IF NOT EXISTS munetios_supervidplayer_notifications (
    account_id INTEGER PRIMARY KEY NOT NULL REFERENCES munetios_accounts(id) ON DELETE CASCADE,
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
