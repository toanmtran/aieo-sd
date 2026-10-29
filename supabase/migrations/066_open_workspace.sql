-- Migration 066: open a workspace in one round trip
--
-- Opening a workspace waited on three database round trips in a row: the
-- project, then the editing lock, then the boxes. The boxes are read only
-- once the lock is held, so nobody starts editing from text that the last
-- editor's final save hasn't reached yet.
--
-- open_workspace() takes the lock (through acquire_workspace_lock, as
-- before) and, in the same transaction, returns everything that has to be
-- read under it: the writing and planning boxes, their comments and
-- remarks, and which boxes have an AI review still running. The page asks
-- for it alongside the project, so a workspace opens after one round trip.
-- When someone else holds the lock it returns only the lock's answer.
--
-- It runs as the caller, so row-level security decides what comes back,
-- exactly as for the separate reads it replaces. Additive only: the page
-- falls back to those reads if this function isn't there.

create or replace function public.open_workspace(p_project_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lock jsonb := public.acquire_workspace_lock(p_project_id);
begin
  if not coalesce((v_lock->>'acquired')::boolean, false) then
    return jsonb_build_object('lock', v_lock);
  end if;

  return jsonb_build_object(
    'lock', v_lock,
    'boxes', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.box_order)
        from public.writing_boxes b
       where b.project_id = p_project_id
    ), '[]'::jsonb),
    'plans', coalesce((
      select jsonb_agg(to_jsonb(pb) order by pb.box_order)
        from public.planning_boxes pb
       where pb.project_id = p_project_id
    ), '[]'::jsonb),
    -- Shaped like the page's own reads (author under `profiles`).
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'writing_box_id', c.writing_box_id, 'author_id', c.author_id,
               'text', c.text, 'quoted_text', c.quoted_text, 'span_data', c.span_data,
               'created_at', c.created_at,
               'profiles', jsonb_build_object('display_name', p.display_name)
             ) order by c.created_at)
        from public.comments c
        join public.writing_boxes b on b.id = c.writing_box_id
        left join public.profiles p on p.id = c.author_id
       where b.project_id = p_project_id
    ), '[]'::jsonb),
    'remarks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'writing_box_id', r.writing_box_id, 'author_id', r.author_id,
               'text', r.text,
               'profiles', jsonb_build_object('display_name', p.display_name, 'avatar_url', p.avatar_url)
             ) order by r.created_at)
        from public.writing_box_remarks r
        join public.writing_boxes b on b.id = r.writing_box_id
        left join public.profiles p on p.id = r.author_id
       where b.project_id = p_project_id
    ), '[]'::jsonb),
    -- Boxes with an AI review that may still be running; only those need to
    -- look for one to resume.
    'ai_job_boxes', coalesce((
      select jsonb_agg(distinct j.writing_box_id)
        from public.ai_feedback_jobs j
        join public.writing_boxes b on b.id = j.writing_box_id
       where b.project_id = p_project_id and j.status in ('pending', 'running')
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.open_workspace(uuid) from public, anon;
grant execute on function public.open_workspace(uuid) to authenticated;
