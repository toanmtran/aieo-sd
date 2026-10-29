-- Migration 044: writing_boxes.ai_review_dirty
--
-- Tracks whether the most recent AI review on a writing box is still in its
-- pristine state (no user accept/reject, comment mutation, or free-typing
-- since the AI worker wrote its result). Used to gate the admin-only
-- "Replay AI review" control: replay is only meaningful when the live
-- content_html still matches what the AI produced.
--
-- Semantics:
--   true  (default) — either the box has never received an AI review, or
--                     the most recent review has been edited since.
--   false           — the most recent AI review is still pristine.
--
-- The flag is flipped to FALSE by the Edge Function (supabase/functions/
-- ai-feedback) at the same moment it writes content_html. It is flipped to
-- TRUE by saveBox() in the workspace page whenever a user mutation touches
-- the box. Existing rows default to TRUE — none of them have a fresh
-- pristine review to replay.

alter table public.writing_boxes
  add column if not exists ai_review_dirty boolean not null default true;

-- ─── Backfill ────────────────────────────────────────────────────────────────
-- Past AI reviews that have not been disturbed should also be replayable.
-- The worker (supabase/functions/ai-feedback/index.ts) writes the
-- writing_boxes row LAST in its completion flow:
--   1. delete prior remarks/suggestions
--   2. insert AI-authored comments (span_data->>'ai' = 'true')
--   3. insert the overall remark (if any)
--   4. update writing_boxes (content_html + yjs_state + this flag)
-- The `writing_boxes_updated_at` trigger bumps updated_at on every UPDATE,
-- so any subsequent user save (typing, accept/reject, comment mutation)
-- pushes updated_at well past the AI-comment timestamps. A box is
-- therefore "pristine post-AI" iff it carries at least one AI-authored
-- comment AND its updated_at is within a small buffer of the latest such
-- comment's created_at. 60s comfortably covers the worker's sequential
-- writes and any clock skew without admitting realistic user-edit windows.
update public.writing_boxes wb
   set ai_review_dirty = false
  from (
    select c.writing_box_id, max(c.created_at) as last_ai_at
      from public.comments c
     where (c.span_data ->> 'ai') = 'true'
     group by c.writing_box_id
  ) ai
 where ai.writing_box_id = wb.id
   and wb.updated_at <= ai.last_ai_at + interval '60 seconds';
