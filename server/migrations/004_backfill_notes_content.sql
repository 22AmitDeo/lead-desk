-- 003 meant to copy `body` into `content`, but its WHERE clause matched no rows.
-- Only fill the gaps, so notes written since 003 keep their own content.
UPDATE notes SET content = body WHERE content IS NULL;
