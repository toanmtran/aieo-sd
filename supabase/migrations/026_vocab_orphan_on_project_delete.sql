-- ═══════════════════════════════════════════════════════════
-- Migration 026: Allow vocabulary to survive workspace deletion
-- When a writing project is deleted, users may choose to keep
-- their vocabulary items instead of cascade-deleting them. To
-- support that, vocab_items.project_id becomes nullable and its
-- foreign key switches from ON DELETE CASCADE to ON DELETE SET
-- NULL. Orphaned vocab remains visible to its owner via the
-- existing user_id branch of the SELECT policy.
-- ═══════════════════════════════════════════════════════════

ALTER TABLE public.vocab_items
  ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE public.vocab_items
  DROP CONSTRAINT IF EXISTS vocab_items_project_id_fkey;

ALTER TABLE public.vocab_items
  ADD CONSTRAINT vocab_items_project_id_fkey
  FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;
