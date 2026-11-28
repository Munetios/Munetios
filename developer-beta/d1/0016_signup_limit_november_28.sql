DROP TRIGGER IF EXISTS munetios_signup_event_limit;

CREATE TRIGGER munetios_signup_event_limit
BEFORE INSERT ON munetios_signup_events
WHEN CASE
    -- November 28, 2026 in America/New_York. Match auth/account-lifecycle.js.
    WHEN NEW.created_at >= 1795842000000 AND NEW.created_at < 1795928400000 THEN EXISTS (
        SELECT 1 FROM munetios_signup_events
        WHERE source_key = NEW.source_key AND created_at > NEW.created_at - 3600000
        ORDER BY created_at DESC LIMIT 1 OFFSET 2147241
    )
    ELSE EXISTS (
        SELECT 1 FROM munetios_signup_events
        WHERE source_key = NEW.source_key AND created_at > NEW.created_at - 3600000
        ORDER BY created_at DESC LIMIT 1 OFFSET 19
    )
END
BEGIN
    SELECT RAISE(ABORT, 'signupRateLimited');
END;
