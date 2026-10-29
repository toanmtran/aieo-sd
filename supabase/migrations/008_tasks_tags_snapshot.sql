-- ═══════════════════════════════════════════════════════════
-- Migration 008: Add tags_snapshot to tasks for reliable filtering
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- Add the column
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS tags_snapshot text[] NOT NULL DEFAULT '{}';

-- Populate from task_tags (most authoritative for tasks that have them)
UPDATE public.tasks t
SET tags_snapshot = (
  SELECT array_agg(g.name ORDER BY g.name)
  FROM public.task_tags tt
  JOIN public.tags g ON g.id = tt.tag_id
  WHERE tt.task_id = t.id
)
WHERE EXISTS (
  SELECT 1 FROM public.task_tags tt WHERE tt.task_id = t.id
);

-- For tasks still empty: fall back to latest task_versions.tags_snapshot
UPDATE public.tasks t
SET tags_snapshot = (
  SELECT tv.tags_snapshot
  FROM public.task_versions tv
  WHERE tv.task_id = t.id
    AND tv.tags_snapshot IS NOT NULL
    AND array_length(tv.tags_snapshot, 1) > 0
  ORDER BY tv.version_number DESC
  LIMIT 1
)
WHERE (t.tags_snapshot = '{}' OR t.tags_snapshot IS NULL)
  AND EXISTS (
    SELECT 1 FROM public.task_versions tv
    WHERE tv.task_id = t.id
      AND tv.tags_snapshot IS NOT NULL
      AND array_length(tv.tags_snapshot, 1) > 0
  );

-- GIN index for fast @> (contains) queries
CREATE INDEX IF NOT EXISTS idx_tasks_tags_snapshot
  ON public.tasks USING GIN (tags_snapshot);
