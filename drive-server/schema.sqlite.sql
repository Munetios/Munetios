-- Munetios Drive (SQLite and Cloudflare D1). Same tables and columns as schema.mysql.sql.
-- Every statement is CREATE ... IF NOT EXISTS, so applying it again never drops or rewrites data.
-- (Comments here must not contain semicolons: the schema is split on them.)

CREATE TABLE IF NOT EXISTS drive_quotas (
  account_id TEXT NOT NULL PRIMARY KEY,
  quota_bytes INTEGER NOT NULL,
  used_bytes INTEGER NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  root_id TEXT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_items (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  parent_id TEXT NULL,
  space TEXT NOT NULL DEFAULT 'drive' CHECK (space IN ('root', 'drive', 'computer')),
  kind TEXT NOT NULL CHECK (kind IN ('folder', 'file', 'shortcut')),
  name TEXT NOT NULL COLLATE NOCASE,
  ext TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  mime TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  size INTEGER NOT NULL DEFAULT 0,
  current_version_id TEXT NULL,
  content_hash TEXT NULL,
  thumb_id TEXT NULL,
  color TEXT NULL,
  description TEXT NULL,
  path TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0,
  target_id TEXT NULL,
  locked INTEGER NOT NULL DEFAULT 0,
  lock_meta TEXT NULL,
  shared INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  source_modified INTEGER NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  modified_at INTEGER NOT NULL,
  modified_by TEXT NOT NULL,
  trashed_at INTEGER NULL,
  trashed_by TEXT NULL,
  trash_root_id TEXT NULL,
  original_parent_id TEXT NULL,
  purge_after INTEGER NULL
);
CREATE INDEX IF NOT EXISTS drive_items_children ON drive_items (parent_id, trashed_at, name);
CREATE INDEX IF NOT EXISTS drive_items_owner_modified ON drive_items (owner_id, trashed_at, modified_at);
CREATE INDEX IF NOT EXISTS drive_items_owner_category ON drive_items (owner_id, category);
CREATE INDEX IF NOT EXISTS drive_items_owner_hash ON drive_items (owner_id, content_hash);
CREATE INDEX IF NOT EXISTS drive_items_owner_size ON drive_items (owner_id, size);
CREATE INDEX IF NOT EXISTS drive_items_path ON drive_items (path);
CREATE INDEX IF NOT EXISTS drive_items_trash_root ON drive_items (trash_root_id);
CREATE INDEX IF NOT EXISTS drive_items_purge ON drive_items (purge_after);
CREATE INDEX IF NOT EXISTS drive_items_target ON drive_items (target_id);

CREATE TABLE IF NOT EXISTS drive_blobs (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  wrapped_key TEXT NOT NULL,
  content_hash TEXT NULL,
  refs INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_blobs_owner ON drive_blobs (owner_id, status);

CREATE TABLE IF NOT EXISTS drive_versions (
  id TEXT NOT NULL PRIMARY KEY,
  item_id TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  content_hash TEXT NULL,
  mime TEXT NOT NULL DEFAULT '',
  label TEXT NULL,
  keep_forever INTEGER NOT NULL DEFAULT 0,
  lock_meta TEXT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_versions_item ON drive_versions (item_id, created_at);
CREATE INDEX IF NOT EXISTS drive_versions_blob ON drive_versions (blob_id);

CREATE TABLE IF NOT EXISTS drive_uploads (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  parent_id TEXT NULL,
  item_id TEXT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  reserved_bytes INTEGER NOT NULL,
  source_modified INTEGER NULL,
  locked INTEGER NOT NULL DEFAULT 0,
  lock_meta TEXT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_uploads_owner ON drive_uploads (owner_id, status);
CREATE INDEX IF NOT EXISTS drive_uploads_expires ON drive_uploads (status, expires_at);

CREATE TABLE IF NOT EXISTS drive_upload_chunks (
  upload_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (upload_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS drive_permissions (
  item_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'commenter', 'editor')),
  granted_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, account_id)
);
CREATE INDEX IF NOT EXISTS drive_permissions_account ON drive_permissions (account_id, created_at);

CREATE TABLE IF NOT EXISTS drive_links (
  id TEXT NOT NULL PRIMARY KEY,
  item_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_sealed TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'commenter')),
  password_hash TEXT NULL,
  expires_at INTEGER NULL,
  allow_download INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS drive_links_item ON drive_links (item_id, revoked_at);

CREATE TABLE IF NOT EXISTS drive_stars (
  account_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, item_id)
);
CREATE INDEX IF NOT EXISTS drive_stars_recent ON drive_stars (account_id, created_at);

CREATE TABLE IF NOT EXISTS drive_tags (
  item_id TEXT NOT NULL,
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (item_id, tag)
);
CREATE INDEX IF NOT EXISTS drive_tags_tag ON drive_tags (tag);

CREATE TABLE IF NOT EXISTS drive_comments (
  id TEXT NOT NULL PRIMARY KEY,
  item_id TEXT NOT NULL,
  parent_id TEXT NULL,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  edited_at INTEGER NULL,
  deleted_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS drive_comments_item ON drive_comments (item_id, created_at);

CREATE TABLE IF NOT EXISTS drive_activity (
  id TEXT NOT NULL PRIMARY KEY,
  item_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_activity_item ON drive_activity (item_id, created_at);
CREATE INDEX IF NOT EXISTS drive_activity_actor ON drive_activity (actor_id, action, created_at);

CREATE TABLE IF NOT EXISTS drive_views (
  account_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  viewed_at INTEGER NOT NULL,
  open_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (account_id, item_id)
);
CREATE INDEX IF NOT EXISTS drive_views_recent ON drive_views (account_id, viewed_at);

CREATE TABLE IF NOT EXISTS drive_preferences (
  account_id TEXT NOT NULL PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_notifications (
  id TEXT NOT NULL PRIMARY KEY,
  account_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  detail TEXT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS drive_notifications_account ON drive_notifications (account_id, created_at);

CREATE TABLE IF NOT EXISTS drive_audit (
  id TEXT NOT NULL PRIMARY KEY,
  account_id TEXT NULL,
  action TEXT NOT NULL,
  item_id TEXT NULL,
  detail TEXT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_audit_account ON drive_audit (account_id, created_at);
CREATE INDEX IF NOT EXISTS drive_audit_item ON drive_audit (item_id, created_at);

CREATE TABLE IF NOT EXISTS drive_devices (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  root_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_sync_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS drive_devices_owner ON drive_devices (owner_id);

CREATE TABLE IF NOT EXISTS drive_vaults (
  account_id TEXT NOT NULL PRIMARY KEY,
  salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  wrapped_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_encryption_identities (
  account_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  private_box TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drive_encryption_grants (
  key_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  envelope TEXT NOT NULL,
  PRIMARY KEY (key_id, account_id)
);
CREATE TABLE IF NOT EXISTS drive_public_keys (
  link_id TEXT NOT NULL REFERENCES drive_links(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL,
  sealed_key TEXT NOT NULL,
  PRIMARY KEY (link_id, key_id)
);
