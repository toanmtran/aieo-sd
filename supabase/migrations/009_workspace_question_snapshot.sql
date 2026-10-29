-- ═══════════════════════════════════════════════════════════
-- Migration 009: Workspace question snapshot
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════
--
-- Goals:
--   1. Add question_version_id + question_snapshot to projects so each
--      workspace stores an immutable copy of the question it was started on.
--   2. Change source_task_id FK from ON DELETE CASCADE → SET NULL (and make
--      it nullable) so workspaces survive if the root question is deleted.
--      When the task is deleted source_task_id becomes NULL ("link cut"),
--      but question_snapshot still provides display data.

-- ───────────────────────────────────────
-- Step 1: Make source_task_id nullable and change to SET NULL
-- ───────────────────────────────────────

-- Drop the NOT NULL constraint
ALTER TABLE public.projects
  ALTER COLUMN source_task_id DROP NOT NULL;

-- Drop the old CASCADE FK (Supabase auto-names it)
ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_source_task_id_fkey;

-- Re-add with SET NULL so workspaces survive task deletion
ALTER TABLE public.projects
  ADD CONSTRAINT projects_source_task_id_fkey
  FOREIGN KEY (source_task_id)
  REFERENCES public.tasks(id)
  ON DELETE SET NULL;

-- ───────────────────────────────────────
-- Step 2: Add snapshot columns
-- ───────────────────────────────────────

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS question_version_id UUID
    REFERENCES public.task_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS question_snapshot JSONB;

-- question_snapshot shape (stored as JSONB):
-- {
--   "type":              "task1" | "task2",
--   "prompt":            string,
--   "diagram_code":      string | null,
--   "diagram_image_url": string | null,
--   "tags_snapshot":     string[],
--   "version_number":    number,   -- e.g. 3  → version ID label "kt01_3"
--   "task_short_id":     string    -- e.g. "kt01"
-- }

CREATE INDEX IF NOT EXISTS idx_projects_question_version
  ON public.projects(question_version_id);

COMMENT ON COLUMN public.projects.question_version_id IS
  'References the task_versions row this workspace was snapshotted from. Nulled when that version row is deleted.';

COMMENT ON COLUMN public.projects.question_snapshot IS
  'Immutable copy of the question at workspace creation: {type, prompt, diagram_code, diagram_image_url, tags_snapshot, version_number, task_short_id}';

-- ───────────────────────────────────────
-- GRANTS
-- schema.sql only granted service_role on all tables; anon/authenticated
-- were never explicitly granted on projects. These are additive and safe
-- to re-run — required so the Supabase client (anon key + JWT) can read
-- and update project rows through RLS.
-- ───────────────────────────────────────
GRANT SELECT                    ON public.projects TO anon;
GRANT SELECT, INSERT, UPDATE    ON public.projects TO authenticated;
