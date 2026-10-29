-- Migration 056: drop the leftovers of real-time co-editing
--
-- Migration 001 was built for several members editing a workspace at the
-- same time. Since the workspace lock (020/021) only one member edits at a
-- time, and the Yjs/OT sync that went with it is archived in
-- archive/realtime-co-editing/. This drops what 001 added that nothing
-- uses any more:
--   - writing_boxes.yjs_state   Yjs document snapshot
--   - writing_boxes.version     never read or written
--   - profiles.cursor_color     never read or written (presence colours
--                               are computed from the user id)
--   - comments.parent_id, resolved, resolved_by, resolved_at
--                               threaded / resolvable comments; the comment
--                               UI never used them (their indexes go too)
--   - public.suggestions        tracked changes are stored inline in
--                               writing_boxes.content_html (sg-add / sg-del
--                               spans); nothing inserts into this table
--
-- Run this only after the app build that archived the co-editing engine
-- is deployed: older AI workers cleared yjs_state and deleted from
-- suggestions while saving a review, so they would fail once these are gone.

begin;

alter table public.writing_boxes
  drop column if exists yjs_state,
  drop column if exists version;

alter table public.profiles
  drop column if exists cursor_color;

alter table public.comments
  drop column if exists parent_id,
  drop column if exists resolved,
  drop column if exists resolved_by,
  drop column if exists resolved_at;

-- Its policies, trigger and realtime-publication membership go with it.
drop table if exists public.suggestions;

commit;
