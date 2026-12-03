ALTER TABLE munetios_cloud_spaces ADD COLUMN object_key TEXT REFERENCES munetios_cloud_objects(object_key);

CREATE INDEX cloud_spaces_inline ON munetios_cloud_spaces(id) WHERE object_key IS NULL;
CREATE INDEX sync_items_inline ON munetios_sync_items(account_id, item_key)
    WHERE object_key IS NULL AND deleted = 0;

CREATE TRIGGER cloud_space_inline_requires_unmigrated_space
BEFORE INSERT ON munetios_cloud_parts
WHEN EXISTS (SELECT 1 FROM munetios_cloud_spaces WHERE id = NEW.space_id AND object_key IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'Cloud space content already uses object storage');
END;

CREATE TRIGGER cloud_space_object_cleanup_after_update
AFTER UPDATE OF object_key ON munetios_cloud_spaces
WHEN OLD.object_key IS NOT NULL AND OLD.object_key IS NOT NEW.object_key
BEGIN
    UPDATE munetios_cloud_objects SET delete_after = (unixepoch() + 600) * 1000 WHERE object_key = OLD.object_key;
END;

CREATE TRIGGER cloud_space_object_cleanup_after_delete
AFTER DELETE ON munetios_cloud_spaces
WHEN OLD.object_key IS NOT NULL
BEGIN
    UPDATE munetios_cloud_objects SET delete_after = (unixepoch() + 600) * 1000 WHERE object_key = OLD.object_key;
END;
