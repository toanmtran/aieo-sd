-- Migration 062: live updates for update requests
--
-- The task page now listens for changes to the update requests on the task
-- it shows, so an accepted or declined request (and the task it changed)
-- appears without a reload on both the owner's and the proposer's page, and
-- a new request appears on the owner's. Realtime only reports changes to
-- tables in its publication; without this the channel subscribes silently
-- and never fires. Each subscriber only hears about rows their own
-- row-level security lets them read.
--
-- Additive and safe to run before or after deploying the app build that
-- listens.

do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname    = 'supabase_realtime'
       and schemaname = 'public'
       and tablename  = 'task_contributions'
  ) then
    execute 'alter publication supabase_realtime add table public.task_contributions';
  end if;
end $$;
