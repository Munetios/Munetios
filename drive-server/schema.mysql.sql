-- Munetios Drive (MySQL and MariaDB).
-- Every statement is CREATE TABLE IF NOT EXISTS, so applying this file again never drops or rewrites data.
-- Times are milliseconds since the Unix epoch (BIGINT). IDs are 22-character random base64url strings.
-- File bytes never live here: encrypted chunks are kept in object storage (DRIVE_DATA_DIR or R2).
-- (Comments here must not contain semicolons: the schema is split on them.)

-- One row per account: the 50 GB quota, bytes in use (every retained version, Trash included), and bytes
-- reserved by uploads in progress. Reservations are taken with one conditional UPDATE, so simultaneous
-- uploads can never exceed the quota together.
CREATE TABLE IF NOT EXISTS drive_quotas (
  account_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  quota_bytes BIGINT UNSIGNED NOT NULL,
  used_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  reserved_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  root_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  updated_at BIGINT NOT NULL,
  CONSTRAINT drive_quotas_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Files, folders, shortcuts, and the per-account roots (space root = My Drive, computer = a backed-up computer).
-- path lists the ancestor IDs and the item itself (/root/folder/item/) for permission inheritance and moves.
-- Trash: trash_root_id is the item the person moved to Trash (descendants share it), purge_after is 30 days later.
CREATE TABLE IF NOT EXISTS drive_items (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner_id BIGINT UNSIGNED NOT NULL,
  parent_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  space ENUM('root', 'drive', 'computer') NOT NULL DEFAULT 'drive',
  kind ENUM('folder', 'file', 'shortcut') NOT NULL,
  name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  ext VARCHAR(32) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL DEFAULT '',
  mime VARCHAR(160) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL DEFAULT '',
  category VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'other',
  size BIGINT UNSIGNED NOT NULL DEFAULT 0,
  current_version_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  content_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  thumb_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  color CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL,
  description TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  path TEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  depth INT UNSIGNED NOT NULL DEFAULT 0,
  target_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  locked TINYINT(1) NOT NULL DEFAULT 0,
  lock_meta TEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
  shared TINYINT(1) NOT NULL DEFAULT 0,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  source_modified BIGINT NULL,
  created_at BIGINT NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  modified_at BIGINT NOT NULL,
  modified_by BIGINT UNSIGNED NOT NULL,
  trashed_at BIGINT NULL,
  trashed_by BIGINT UNSIGNED NULL,
  trash_root_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  original_parent_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  purge_after BIGINT NULL,
  INDEX drive_items_children (parent_id, trashed_at, name),
  INDEX drive_items_owner_modified (owner_id, trashed_at, modified_at),
  INDEX drive_items_owner_category (owner_id, category),
  INDEX drive_items_owner_hash (owner_id, content_hash),
  INDEX drive_items_owner_size (owner_id, size),
  INDEX drive_items_path (path(255)),
  INDEX drive_items_trash_root (trash_root_id),
  INDEX drive_items_purge (purge_after),
  INDEX drive_items_target (target_id),
  CONSTRAINT drive_items_owner FOREIGN KEY (owner_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Encrypted file contents. Each blob has its own AES-256-GCM key, wrapped with the server master key.
-- refs counts versions that point at the blob (copies share bytes). Objects are deleted when refs reaches 0.
CREATE TABLE IF NOT EXISTS drive_blobs (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner_id BIGINT UNSIGNED NOT NULL,
  size BIGINT UNSIGNED NOT NULL,
  chunk_size INT UNSIGNED NOT NULL,
  chunk_count INT UNSIGNED NOT NULL,
  wrapped_key VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  refs INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('uploading', 'ready') NOT NULL DEFAULT 'uploading',
  created_at BIGINT NOT NULL,
  INDEX drive_blobs_owner (owner_id, status)
) ENGINE=InnoDB;

-- Every saved version. The quota counts each row's size, so retained versions use storage until deleted.
CREATE TABLE IF NOT EXISTS drive_versions (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  blob_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  size BIGINT UNSIGNED NOT NULL,
  content_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  mime VARCHAR(160) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL DEFAULT '',
  label VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  keep_forever TINYINT(1) NOT NULL DEFAULT 0,
  lock_meta TEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at BIGINT NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  INDEX drive_versions_item (item_id, created_at),
  INDEX drive_versions_blob (blob_id),
  CONSTRAINT drive_versions_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Resumable multipart uploads. reserved_bytes is held against the quota until the upload completes or expires.
CREATE TABLE IF NOT EXISTS drive_uploads (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner_id BIGINT UNSIGNED NOT NULL,
  blob_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  parent_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  mime VARCHAR(160) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL DEFAULT '',
  size BIGINT UNSIGNED NOT NULL,
  chunk_size INT UNSIGNED NOT NULL,
  chunk_count INT UNSIGNED NOT NULL,
  reserved_bytes BIGINT UNSIGNED NOT NULL,
  source_modified BIGINT NULL,
  locked TINYINT(1) NOT NULL DEFAULT 0,
  lock_meta TEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
  status ENUM('active', 'completed', 'cancelled') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX drive_uploads_owner (owner_id, status),
  INDEX drive_uploads_expires (status, expires_at),
  CONSTRAINT drive_uploads_owner FOREIGN KEY (owner_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Chunks received so far, with each chunk's SHA-256 for integrity checks.
CREATE TABLE IF NOT EXISTS drive_upload_chunks (
  upload_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  chunk_index INT UNSIGNED NOT NULL,
  bytes INT UNSIGNED NOT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (upload_id, chunk_index),
  CONSTRAINT drive_upload_chunks_upload FOREIGN KEY (upload_id) REFERENCES drive_uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- People added to an item. Folder permissions are inherited by everything inside.
CREATE TABLE IF NOT EXISTS drive_permissions (
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  role ENUM('viewer', 'commenter', 'editor') NOT NULL,
  granted_by BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (item_id, account_id),
  INDEX drive_permissions_account (account_id, created_at),
  CONSTRAINT drive_permissions_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE,
  CONSTRAINT drive_permissions_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Public links. Only the SHA-256 of the token is used for lookups. token_sealed lets the owner copy the link again.
CREATE TABLE IF NOT EXISTS drive_links (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_sealed VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role ENUM('viewer', 'commenter') NOT NULL DEFAULT 'viewer',
  password_hash VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NULL,
  expires_at BIGINT NULL,
  allow_download TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  revoked_at BIGINT NULL,
  UNIQUE KEY drive_links_token (token_hash),
  INDEX drive_links_item (item_id, revoked_at),
  CONSTRAINT drive_links_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_stars (
  account_id BIGINT UNSIGNED NOT NULL,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (account_id, item_id),
  INDEX drive_stars_recent (account_id, created_at),
  CONSTRAINT drive_stars_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_tags (
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tag VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  PRIMARY KEY (item_id, tag),
  INDEX drive_tags_tag (tag),
  CONSTRAINT drive_tags_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_comments (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  parent_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  author_id BIGINT UNSIGNED NOT NULL,
  body TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  resolved TINYINT(1) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  edited_at BIGINT NULL,
  deleted_at BIGINT NULL,
  INDEX drive_comments_item (item_id, created_at),
  CONSTRAINT drive_comments_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- File activity. detail holds names and counts only, never file contents.
CREATE TABLE IF NOT EXISTS drive_activity (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  owner_id BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  detail TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  created_at BIGINT NOT NULL,
  INDEX drive_activity_item (item_id, created_at),
  INDEX drive_activity_actor (actor_id, action, created_at)
) ENGINE=InnoDB;

-- When each person last opened an item (Recent, Continue working, and suggestions).
CREATE TABLE IF NOT EXISTS drive_views (
  account_id BIGINT UNSIGNED NOT NULL,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  viewed_at BIGINT NOT NULL,
  open_count INT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (account_id, item_id),
  INDEX drive_views_recent (account_id, viewed_at),
  CONSTRAINT drive_views_item FOREIGN KEY (item_id) REFERENCES drive_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_preferences (
  account_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  data MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  CONSTRAINT drive_preferences_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_notifications (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  kind VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  detail TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  created_at BIGINT NOT NULL,
  read_at BIGINT NULL,
  INDEX drive_notifications_account (account_id, created_at)
) ENGINE=InnoDB;

-- Security audit log (sharing changes, link passwords, permanent deletion). No file contents or credentials.
CREATE TABLE IF NOT EXISTS drive_audit (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  account_id BIGINT UNSIGNED NULL,
  action VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  item_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  detail VARCHAR(400) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  created_at BIGINT NOT NULL,
  INDEX drive_audit_account (account_id, created_at),
  INDEX drive_audit_item (item_id, created_at)
) ENGINE=InnoDB;

-- Computers backed up from the browser (File System Access API). Each has a root folder in drive_items.
CREATE TABLE IF NOT EXISTS drive_devices (
  id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  root_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT NOT NULL,
  last_sync_at BIGINT NULL,
  INDEX drive_devices_owner (owner_id),
  CONSTRAINT drive_devices_owner FOREIGN KEY (owner_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Locked files vault: a random vault key wrapped with a key derived from the person's passphrase in the browser.
-- The server never sees the passphrase or the vault key, so it can't read locked files.
CREATE TABLE IF NOT EXISTS drive_vaults (
  account_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  salt VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  iterations INT UNSIGNED NOT NULL,
  wrapped_key VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  CONSTRAINT drive_vaults_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS drive_encryption_identities (
  account_id BIGINT UNSIGNED PRIMARY KEY,
  public_key TEXT NOT NULL,
  private_box TEXT NOT NULL,
  CONSTRAINT drive_encryption_identity_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS drive_encryption_grants (
  key_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  envelope VARCHAR(512) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (key_id, account_id),
  CONSTRAINT drive_encryption_grant_account FOREIGN KEY (account_id) REFERENCES munetios_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS drive_public_keys (
  link_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  key_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sealed_key VARCHAR(155) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (link_id, key_id),
  CONSTRAINT drive_public_key_link FOREIGN KEY (link_id) REFERENCES drive_links(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
