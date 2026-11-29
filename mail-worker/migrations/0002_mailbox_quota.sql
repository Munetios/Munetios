UPDATE mailboxes
SET quota_bytes = 50000000000,
    warned_level = CASE
        WHEN used_bytes >= 50000000000 THEN 100
        WHEN used_bytes >= 47500000000 THEN 95
        WHEN used_bytes >= 45000000000 THEN 90
        WHEN used_bytes >= 40000000000 THEN 80
        ELSE 0
    END
WHERE quota_bytes = 20000000000;
