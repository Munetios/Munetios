-- Munetios for Business and Munetios for Education (MySQL). Applied after auth/schema.sql by the account server.
-- Every statement is CREATE TABLE IF NOT EXISTS, so applying it again never changes or removes existing data.
-- Account passwords, keys, and sessions stay in the existing munetios_* account tables (no semicolons in comments: the migration splits on them).

CREATE TABLE IF NOT EXISTS munetios_orgs (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  type VARCHAR(16) CHARACTER SET ascii NOT NULL,
  name VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'active',
  contact_email VARCHAR(254) CHARACTER SET ascii NOT NULL DEFAULT '',
  contact_phone VARCHAR(40) CHARACTER SET utf8mb4 NOT NULL DEFAULT '',
  language VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'en-US',
  time_zone VARCHAR(64) CHARACTER SET ascii NOT NULL DEFAULT 'UTC',
  brand_color VARCHAR(7) CHARACTER SET ascii NOT NULL DEFAULT '',
  logo MEDIUMTEXT CHARACTER SET ascii NULL,
  settings TEXT CHARACTER SET utf8mb4 NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  request_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_orgs_request (created_by, request_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_units (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  parent_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_org_units_name (org_id, parent_id, name),
  CONSTRAINT munetios_org_units_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_departments (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_org_departments_name (org_id, name),
  CONSTRAINT munetios_org_departments_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_grade_levels (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(80) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_org_grade_levels_name (org_id, name),
  CONSTRAINT munetios_org_grade_levels_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_members (
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  kind VARCHAR(16) CHARACTER SET ascii NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii NOT NULL,
  user_type VARCHAR(16) CHARACTER SET ascii NOT NULL,
  ou_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  department_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  grade_level_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  first_name VARCHAR(80) NOT NULL DEFAULT '',
  last_name VARCHAR(80) NOT NULL DEFAULT '',
  title VARCHAR(120) NOT NULL DEFAULT '',
  employee_id VARCHAR(64) NOT NULL DEFAULT '',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  joined_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (org_id, account_id),
  KEY munetios_org_members_account (account_id),
  KEY munetios_org_members_ou (org_id, ou_id),
  CONSTRAINT munetios_org_members_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE,
  CONSTRAINT munetios_org_members_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_managed_accounts (
  account_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  KEY munetios_org_managed_org (org_id),
  CONSTRAINT munetios_org_managed_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE,
  CONSTRAINT munetios_org_managed_orgs FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_roles (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role_key VARCHAR(32) CHARACTER SET ascii NULL,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(300) NOT NULL DEFAULT '',
  permissions TEXT CHARACTER SET ascii NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_org_roles_key (org_id, role_key),
  UNIQUE KEY munetios_org_roles_name (org_id, name),
  CONSTRAINT munetios_org_roles_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_role_assignments (
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  role_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  assigned_by BIGINT UNSIGNED NULL,
  assigned_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (org_id, account_id, role_id),
  KEY munetios_org_role_assignments_role (role_id),
  CONSTRAINT munetios_org_role_assignments_role FOREIGN KEY (role_id) REFERENCES munetios_org_roles(id) ON DELETE CASCADE,
  CONSTRAINT munetios_org_role_assignments_member FOREIGN KEY (org_id, account_id) REFERENCES munetios_org_members(org_id, account_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_groups (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254) CHARACTER SET ascii NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY munetios_org_groups_name (org_id, name),
  UNIQUE KEY munetios_org_groups_email (email),
  CONSTRAINT munetios_org_groups_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_group_members (
  group_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii NOT NULL DEFAULT 'member',
  added_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (group_id, account_id),
  KEY munetios_org_group_members_account (org_id, account_id),
  CONSTRAINT munetios_org_group_members_group FOREIGN KEY (group_id) REFERENCES munetios_org_groups(id) ON DELETE CASCADE,
  CONSTRAINT munetios_org_group_members_member FOREIGN KEY (org_id, account_id) REFERENCES munetios_org_members(org_id, account_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_policies (
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  scope_type VARCHAR(8) CHARACTER SET ascii NOT NULL,
  scope_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  policy_key VARCHAR(32) CHARACTER SET ascii NOT NULL,
  value TEXT CHARACTER SET utf8mb4 NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (org_id, scope_type, scope_id, policy_key),
  CONSTRAINT munetios_org_policies_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_domains (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  domain VARCHAR(253) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  kind VARCHAR(16) CHARACTER SET ascii NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii NOT NULL,
  token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  verified_at BIGINT UNSIGNED NULL,
  checked_at BIGINT UNSIGNED NULL,
  UNIQUE KEY munetios_org_domains_name (org_id, domain),
  CONSTRAINT munetios_org_domains_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_verified_domains (
  domain VARCHAR(253) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verified_at BIGINT UNSIGNED NOT NULL,
  CONSTRAINT munetios_org_verified_domains_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_invitations (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind VARCHAR(16) CHARACTER SET ascii NOT NULL,
  account_id BIGINT UNSIGNED NULL,
  user_type VARCHAR(16) CHARACTER SET ascii NOT NULL,
  ou_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invited_by BIGINT UNSIGNED NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  accepted_at BIGINT UNSIGNED NULL,
  revoked_at BIGINT UNSIGNED NULL,
  UNIQUE KEY munetios_org_invitations_token (token_hash),
  KEY munetios_org_invitations_email (org_id, email),
  CONSTRAINT munetios_org_invitations_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS munetios_org_devices (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  platform VARCHAR(32) CHARACTER SET ascii NOT NULL,
  serial VARCHAR(120) NOT NULL DEFAULT '',
  asset_tag VARCHAR(120) NOT NULL DEFAULT '',
  assigned_account_id BIGINT UNSIGNED NULL,
  ou_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii NOT NULL,
  source VARCHAR(16) CHARACTER SET ascii NOT NULL,
  external_id VARCHAR(120) CHARACTER SET ascii NULL,
  notes VARCHAR(500) NOT NULL DEFAULT '',
  enrolled_by BIGINT UNSIGNED NULL,
  enrolled_at BIGINT UNSIGNED NOT NULL,
  last_seen_at BIGINT UNSIGNED NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  KEY munetios_org_devices_org (org_id, status),
  UNIQUE KEY munetios_org_devices_external (org_id, source, external_id),
  CONSTRAINT munetios_org_devices_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS munetios_org_audit (
  id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  org_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NULL,
  actor_email VARCHAR(254) CHARACTER SET ascii NOT NULL DEFAULT '',
  action VARCHAR(64) CHARACTER SET ascii NOT NULL,
  target_type VARCHAR(32) CHARACTER SET ascii NOT NULL DEFAULT '',
  target_id VARCHAR(64) CHARACTER SET ascii NOT NULL DEFAULT '',
  target_label VARCHAR(254) NOT NULL DEFAULT '',
  result VARCHAR(16) CHARACTER SET ascii NOT NULL,
  details TEXT NOT NULL,
  KEY munetios_org_audit_time (org_id, created_at, id),
  CONSTRAINT munetios_org_audit_org FOREIGN KEY (org_id) REFERENCES munetios_orgs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
