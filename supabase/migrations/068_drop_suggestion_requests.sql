-- Migration 068: drop suggestion_requests
--
-- Contributors used to send a snapshot of their edits for the owner to
-- review (migration 002, grants in 015). The feature is archived in
-- archive/suggestion-requests/; nothing reads or writes the table any more.
--
-- Run this only after the app build without that feature is deployed (it
-- is: it shipped with the refactor of 2026-10-25).

begin;

-- Its policies, indexes and realtime-publication membership go with it.
drop table if exists public.suggestion_requests;

commit;
