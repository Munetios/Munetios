ALTER TABLE munetios_signup_events ADD COLUMN captcha_passed INTEGER NOT NULL DEFAULT 0 CHECK (captcha_passed IN (0, 1));

CREATE TABLE IF NOT EXISTS munetios_signup_challenges (
    nonce TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS munetios_signup_challenges_expiry ON munetios_signup_challenges(expires_at);

CREATE TRIGGER IF NOT EXISTS munetios_signup_event_captcha
BEFORE INSERT ON munetios_signup_events
WHEN NEW.captcha_passed = 0 AND EXISTS (
    SELECT 1 FROM munetios_signup_events
    WHERE source_key = NEW.source_key AND created_at > NEW.created_at - 86400000
    ORDER BY created_at DESC LIMIT 1 OFFSET 999
)
BEGIN
    SELECT RAISE(ABORT, 'signupCaptchaRequired');
END;
