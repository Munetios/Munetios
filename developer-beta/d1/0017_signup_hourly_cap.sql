DROP TRIGGER IF EXISTS munetios_signup_event_limit;

CREATE TRIGGER munetios_signup_event_limit
BEFORE INSERT ON munetios_signup_events
WHEN EXISTS (
    SELECT 1 FROM munetios_signup_events
    WHERE source_key = NEW.source_key AND created_at > NEW.created_at - 3600000
    ORDER BY created_at DESC LIMIT 1 OFFSET 999
)
BEGIN
    SELECT RAISE(ABORT, 'signupRateLimited');
END;
