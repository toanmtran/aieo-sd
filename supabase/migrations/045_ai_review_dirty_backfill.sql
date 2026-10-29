-- Migration 045: re-backfill ai_review_dirty (trust-based)
--
-- The updated_at heuristic in 044 was too strict: writing_boxes.updated_at
-- is bumped by several incidental writes that do NOT disturb the AI review
-- surface — most notably the Yjs autosave (every ~250ms after any doc
-- change, including remote ops from an initial collab sync), and also
-- mode toggles, title renames, and box reorders. As a result, boxes the
-- user knows are pristine showed up as "dirty" simply because a Y.Doc
-- update fired at some point after the AI run.
--
-- This migration replaces the time-window heuristic with a simpler
-- assertion-based backfill: any writing_box that carries at least one
-- AI-authored comment is treated as pristine. This trusts the admin's
-- statement that historical AI reviews have not been edited.
--
-- Going forward this is safe because saveBox() (the only writer the UI
-- uses for review-disturbing actions: typing, accept/reject, comment
-- add/delete) sets ai_review_dirty=true explicitly, and so does the
-- comment-text-edit path. Incidental writes (yjs_state, mode, title,
-- box_order) do NOT touch the flag, so a backfilled false stays false
-- until a real user edit occurs.

update public.writing_boxes wb
   set ai_review_dirty = false
 where exists (
   select 1
     from public.comments c
    where c.writing_box_id = wb.id
      and (c.span_data ->> 'ai') = 'true'
 );
