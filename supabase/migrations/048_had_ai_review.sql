-- Migration 046: writing_boxes.had_ai_review
--
-- Durable "this box has ever received an AI review" flag. Distinct from
-- ai_review_dirty (which tracks freshness of the *current* review) — this
-- one is monotonic: once true, never reset.
--
-- Used to gate the admin-only Replay button. The earlier
-- hasAiAnnotations(content_html) check was too tight: an admin who
-- accepted/rejected every suggestion and cleared every comment would
-- empty the content_html of sg-add/sg-del/cm-hl spans, and the button
-- would disappear from a box that very obviously *was* AI-reviewed.
--
-- Set true by:
--   • the AI worker (src/lib/ai-feedback/worker.ts) on successful
--     completion of a job — alongside the existing content_html write.
--
-- Never reset. There is no user-driven action that should make a box
-- "un-reviewed" — once admin saw an AI run on this box, admin can replay
-- whatever annotations remain forever (the replay animates whatever is
-- in content_html at click time; if everything has been accepted, the
-- replay is a 10s wait followed by no changes, which is the truthful
-- visualization of "AI did review, admin took it all").

alter table public.writing_boxes
  add column if not exists had_ai_review boolean not null default false;

-- ─── Backfill ────────────────────────────────────────────────────────────────
-- A box has had an AI review if either signal applies:
--   1. it carries at least one AI-authored comment (span_data->>'ai' = 'true'),
--      OR
--   2. it was already flipped to ai_review_dirty = false by migration 045
--      (which used the same comment signal but is a useful fallback in
--      case comments were ever deleted before this migration ran).
update public.writing_boxes wb
   set had_ai_review = true
 where wb.ai_review_dirty = false
    or exists (
      select 1 from public.comments c
       where c.writing_box_id = wb.id
         and (c.span_data ->> 'ai') = 'true'
    );
