CREATE TABLE IF NOT EXISTS munetios_svp_records (
  kind VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  owner_id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  parent_id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  document JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (kind, id),
  INDEX svp_owner (kind, owner_id, updated_at),
  INDEX svp_parent (kind, parent_id, created_at)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS munetios_svp_import_rows (
  source_id CHAR(64) CHARACTER SET ascii NOT NULL,
  table_name VARCHAR(100) CHARACTER SET ascii NOT NULL,
  row_id CHAR(64) CHARACTER SET ascii NOT NULL,
  document JSON NOT NULL,
  PRIMARY KEY (source_id, table_name, row_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS munetios_svp_counters (
  name VARCHAR(40) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  value BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS munetios_svp_action_limits (
  account_id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action_name VARCHAR(40) CHARACTER SET ascii NOT NULL,
  window_start DATETIME NOT NULL,
  attempts INT UNSIGNED NOT NULL,
  PRIMARY KEY (account_id, action_name)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS munetios_svp_search_feedback (
  id CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  search_query VARCHAR(200) NOT NULL,
  suggestions JSON NOT NULL,
  reason VARCHAR(20) CHARACTER SET ascii NOT NULL,
  details TEXT NOT NULL,
  locale VARCHAR(20) CHARACTER SET ascii NOT NULL DEFAULT '',
  signed_in TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX svp_search_feedback_reason (reason, created_at)
) ENGINE=InnoDB;
