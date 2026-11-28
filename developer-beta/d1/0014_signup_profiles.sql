CREATE TABLE IF NOT EXISTS munetios_signup_profiles (
    account_id INTEGER PRIMARY KEY REFERENCES munetios_accounts(id) ON DELETE CASCADE,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    gender TEXT CHECK (gender IN ('woman', 'man', 'nonbinary')),
    terms_accepted_at TEXT NOT NULL
);
