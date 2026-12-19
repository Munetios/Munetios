-- Munetios Classroom schema. One file for SQLite (local tests, Cloudflare Durable Object storage) and MySQL/MariaDB.
-- Times are milliseconds since the Unix epoch. Account IDs are Munetios Accounts IDs.
-- Private text (submission answers, private comments, feedback) is stored encrypted (AES-256-GCM, see crypto.js).

CREATE TABLE IF NOT EXISTS classroom_profiles (
    account_id VARCHAR(20) NOT NULL PRIMARY KEY,
    role VARCHAR(16) NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_schools (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    teachers_only INTEGER NOT NULL DEFAULT 1,
    created_by VARCHAR(20) NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_school_members (
    school_id VARCHAR(24) NOT NULL,
    account_id VARCHAR(20) NOT NULL,
    role VARCHAR(16) NOT NULL,
    added_at BIGINT NOT NULL,
    PRIMARY KEY (school_id, account_id)
);

CREATE TABLE IF NOT EXISTS classroom_classes (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    owner_id VARCHAR(20) NOT NULL,
    school_id VARCHAR(24) NULL,
    name VARCHAR(200) NOT NULL,
    section VARCHAR(200) NOT NULL DEFAULT '',
    subject VARCHAR(200) NOT NULL DEFAULT '',
    room VARCHAR(200) NOT NULL DEFAULT '',
    description TEXT NULL,
    color VARCHAR(7) NOT NULL DEFAULT '#8f5cff',
    banner VARCHAR(32) NOT NULL DEFAULT 'waves',
    join_code VARCHAR(16) NOT NULL,
    join_enabled INTEGER NOT NULL DEFAULT 1,
    settings TEXT NULL,
    meet_link VARCHAR(500) NOT NULL DEFAULT '',
    webfilter TEXT NULL,
    drive_folder_id VARCHAR(64) NOT NULL DEFAULT '',
    archived_at BIGINT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE (join_code)
);

CREATE TABLE IF NOT EXISTS classroom_members (
    class_id VARCHAR(24) NOT NULL,
    account_id VARCHAR(20) NOT NULL,
    role VARCHAR(16) NOT NULL,
    muted INTEGER NOT NULL DEFAULT 0,
    joined_at BIGINT NOT NULL,
    PRIMARY KEY (class_id, account_id)
);

CREATE TABLE IF NOT EXISTS classroom_invites (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    email VARCHAR(254) NOT NULL,
    role VARCHAR(16) NOT NULL,
    invited_by VARCHAR(20) NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE (class_id, email)
);

CREATE TABLE IF NOT EXISTS classroom_topics (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    name VARCHAR(200) NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS classroom_categories (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    name VARCHAR(200) NOT NULL,
    weight REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS classroom_posts (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    author_id VARCHAR(20) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    title VARCHAR(300) NOT NULL DEFAULT '',
    body TEXT NULL,
    topic_id VARCHAR(24) NULL,
    category_id VARCHAR(24) NULL,
    points REAL NULL,
    due_at BIGINT NULL,
    status VARCHAR(16) NOT NULL,
    scheduled_at BIGINT NULL,
    published_at BIGINT NULL,
    assignees TEXT NULL,
    attachments TEXT NULL,
    rubric TEXT NULL,
    questions TEXT NULL,
    options TEXT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_comments (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    post_id VARCHAR(24) NOT NULL,
    author_id VARCHAR(20) NOT NULL,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_submissions (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    post_id VARCHAR(24) NOT NULL,
    student_id VARCHAR(20) NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'assigned',
    turned_in_at BIGINT NULL,
    returned_at BIGINT NULL,
    grade REAL NULL,
    draft_grade REAL NULL,
    rubric_scores TEXT NULL,
    attachments TEXT NULL,
    answer TEXT NULL,
    feedback TEXT NULL,
    auto_score REAL NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE (post_id, student_id)
);

CREATE TABLE IF NOT EXISTS classroom_private_comments (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    submission_id VARCHAR(24) NOT NULL,
    author_id VARCHAR(20) NOT NULL,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_events (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    class_id VARCHAR(24) NOT NULL,
    title VARCHAR(300) NOT NULL,
    starts_at BIGINT NOT NULL,
    ends_at BIGINT NOT NULL,
    recurrence VARCHAR(16) NOT NULL DEFAULT 'none',
    repeat_until BIGINT NULL,
    location VARCHAR(500) NOT NULL DEFAULT '',
    meet_link VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(20) NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS classroom_notifications (
    id VARCHAR(24) NOT NULL PRIMARY KEY,
    account_id VARCHAR(20) NOT NULL,
    class_id VARCHAR(24) NOT NULL,
    kind VARCHAR(32) NOT NULL,
    post_id VARCHAR(24) NULL,
    data TEXT NULL,
    created_at BIGINT NOT NULL,
    read_at BIGINT NULL
);

CREATE INDEX IF NOT EXISTS classroom_members_account ON classroom_members (account_id);
CREATE INDEX IF NOT EXISTS classroom_invites_email ON classroom_invites (email);
CREATE INDEX IF NOT EXISTS classroom_posts_class ON classroom_posts (class_id, status);
CREATE INDEX IF NOT EXISTS classroom_comments_post ON classroom_comments (post_id);
CREATE INDEX IF NOT EXISTS classroom_submissions_student ON classroom_submissions (student_id);
CREATE INDEX IF NOT EXISTS classroom_submissions_class ON classroom_submissions (class_id);
CREATE INDEX IF NOT EXISTS classroom_private_comments_submission ON classroom_private_comments (submission_id);
CREATE INDEX IF NOT EXISTS classroom_events_class ON classroom_events (class_id);
CREATE INDEX IF NOT EXISTS classroom_notifications_account ON classroom_notifications (account_id, created_at);
CREATE INDEX IF NOT EXISTS classroom_school_members_account ON classroom_school_members (account_id);
