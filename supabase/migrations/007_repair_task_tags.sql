-- ═══════════════════════════════════════════════════════════
-- Migration 007: Repair broken task_tags from version snapshots
-- Run in Supabase SQL Editor
--
-- Fixes tasks that were created/edited while the upsert bug
-- caused tag_id lookups to silently fail and skip task_tags inserts.
-- ═══════════════════════════════════════════════════════════

-- Step 1: For each task with no task_tags rows, pull tags from the
--         most recent task_versions.tags_snapshot and ensure those
--         tags exist in the tags table.
DO $$
DECLARE
  rec RECORD;
  tag_name TEXT;
  tag_id_val UUID;
BEGIN
  FOR rec IN
    SELECT DISTINCT ON (tv.task_id)
      tv.task_id,
      tv.tags_snapshot
    FROM task_versions tv
    LEFT JOIN task_tags tt ON tt.task_id = tv.task_id
    WHERE tt.task_id IS NULL
      AND tv.tags_snapshot IS NOT NULL
      AND array_length(tv.tags_snapshot, 1) > 0
    ORDER BY tv.task_id, tv.version_number DESC
  LOOP
    FOREACH tag_name IN ARRAY rec.tags_snapshot
    LOOP
      -- Ensure tag exists
      INSERT INTO tags (name)
      VALUES (tag_name)
      ON CONFLICT (name) DO NOTHING;

      -- Get tag id
      SELECT id INTO tag_id_val FROM tags WHERE name = tag_name;

      -- Insert task_tag if missing
      INSERT INTO task_tags (task_id, tag_id)
      VALUES (rec.task_id, tag_id_val)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;
END $$;

-- Step 2: Recalculate task_count for all tags to ensure accuracy
UPDATE public.tags t
SET task_count = (
  SELECT count(*) FROM public.task_tags tt WHERE tt.tag_id = t.id
);
