-- Munetios for Business and Munetios for Education (D1 / SQLite). Additive only: creates new tables and indexes and
-- never changes or removes existing account data. Account passwords, keys, and sessions stay in the munetios_* account tables.

CREATE TABLE IF NOT EXISTS munetios_orgs (
    id TEXT PRIMARY KEY NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('business', 'education')),
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    contact_email TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en-US',
    time_zone TEXT NOT NULL DEFAULT 'UTC',
    brand_color TEXT NOT NULL DEFAULT '',
    logo TEXT NULL,
    settings TEXT NOT NULL DEFAULT '{}',
    created_by INTEGER NOT NULL,
    request_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (created_by, request_key)
);

CREATE TABLE IF NOT EXISTS munetios_org_units (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    parent_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (org_id, parent_id, name)
);

CREATE TABLE IF NOT EXISTS munetios_org_departments (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS munetios_org_grade_levels (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS munetios_org_members (
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES munetios_accounts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('managed', 'personal')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'suspended')),
    user_type TEXT NOT NULL,
    ou_id TEXT NOT NULL,
    department_id TEXT NULL,
    grade_level_id TEXT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    employee_id TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    joined_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, account_id)
);
CREATE INDEX IF NOT EXISTS munetios_org_members_account ON munetios_org_members(account_id);
CREATE INDEX IF NOT EXISTS munetios_org_members_ou ON munetios_org_members(org_id, ou_id);

CREATE TABLE IF NOT EXISTS munetios_org_managed_accounts (
    account_id INTEGER PRIMARY KEY NOT NULL REFERENCES munetios_accounts(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'suspended')),
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS munetios_org_managed_org ON munetios_org_managed_accounts(org_id);

CREATE TABLE IF NOT EXISTS munetios_org_roles (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    role_key TEXT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    permissions TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (org_id, role_key),
    UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS munetios_org_role_assignments (
    org_id TEXT NOT NULL,
    account_id INTEGER NOT NULL,
    role_id TEXT NOT NULL REFERENCES munetios_org_roles(id) ON DELETE CASCADE,
    assigned_by INTEGER NULL,
    assigned_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, account_id, role_id),
    FOREIGN KEY (org_id, account_id) REFERENCES munetios_org_members(org_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS munetios_org_role_assignments_role ON munetios_org_role_assignments(role_id);

CREATE TABLE IF NOT EXISTS munetios_org_groups (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    email TEXT NULL COLLATE NOCASE UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS munetios_org_group_members (
    group_id TEXT NOT NULL REFERENCES munetios_org_groups(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL,
    account_id INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'manager')),
    added_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, account_id),
    FOREIGN KEY (org_id, account_id) REFERENCES munetios_org_members(org_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS munetios_org_group_members_account ON munetios_org_group_members(org_id, account_id);

CREATE TABLE IF NOT EXISTS munetios_org_policies (
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('org', 'ou', 'group', 'user')),
    scope_id TEXT NOT NULL DEFAULT '',
    policy_key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_by INTEGER NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, scope_type, scope_id, policy_key)
);

CREATE TABLE IF NOT EXISTS munetios_org_domains (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    domain TEXT NOT NULL COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('primary', 'secondary', 'alias')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'verified')),
    token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    verified_at INTEGER NULL,
    checked_at INTEGER NULL,
    UNIQUE (org_id, domain)
);

-- One organization per verified domain: the primary key refuses a second claim.
CREATE TABLE IF NOT EXISTS munetios_org_verified_domains (
    domain TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    verified_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS munetios_org_invitations (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    email TEXT NOT NULL COLLATE NOCASE,
    token_hash TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('join', 'setup', 'reset')),
    account_id INTEGER NULL,
    user_type TEXT NOT NULL,
    ou_id TEXT NOT NULL,
    invited_by INTEGER NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    accepted_at INTEGER NULL,
    revoked_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS munetios_org_invitations_email ON munetios_org_invitations(org_id, email);

CREATE TABLE IF NOT EXISTS munetios_org_devices (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    serial TEXT NOT NULL DEFAULT '',
    asset_tag TEXT NOT NULL DEFAULT '',
    assigned_account_id INTEGER NULL,
    ou_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'retired')),
    source TEXT NOT NULL CHECK (source IN ('manual', 'webfilter')),
    external_id TEXT NULL,
    notes TEXT NOT NULL DEFAULT '',
    enrolled_by INTEGER NULL,
    enrolled_at INTEGER NOT NULL,
    last_seen_at INTEGER NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (org_id, source, external_id)
);
CREATE INDEX IF NOT EXISTS munetios_org_devices_org ON munetios_org_devices(org_id, status);

CREATE TABLE IF NOT EXISTS munetios_org_audit (
    id TEXT PRIMARY KEY NOT NULL,
    org_id TEXT NOT NULL REFERENCES munetios_orgs(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    actor_id INTEGER NULL,
    actor_email TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    target_label TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS munetios_org_audit_time ON munetios_org_audit(org_id, created_at, id);
