-- Migration 059: the rest of the admin pages read the database directly
--
-- After 058 moved the Usage Stats summary to a direct call, the All Requests
-- tab, the per-user detail page and the tab's user search still went through
-- app-server routes (/api/admin/calls, /api/admin/users/[id]/calls,
-- /api/admin/users/search). Each checked admin rights with one database call
-- and then queried with the service-role key, and the call lists resolved
-- older calls' workspaces with two more lookups after that. These functions
-- do the same work in one call each, with the admin check inside:
--
--   admin_calls         AI calls in a window, newest first, optionally for
--                       one user, task type, thinking mode or provider. With
--                       a user, it also returns who they are (the profile, or
--                       the snapshot on their calls if the account is gone).
--                       Marks calls whose worker died as 'killed' first.
--   admin_search_users  up to 10 users whose email or name contains the text.
--
-- Additive only, so it is safe to run before deploying the app build that
-- calls them.

create or replace function public.admin_calls(
  p_start    timestamptz,
  p_end      timestamptz,
  p_user_id  uuid    default null,
  p_task     text    default null,   -- 'task1' | 'task2'
  p_high     boolean default null,   -- high-thinking calls only (true) or none (false)
  p_provider text    default null,   -- 'venice' | 'openrouter'
  p_limit    int     default 5000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_calls jsonb;
  v_count int;
  v_user  jsonb;
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  perform public.admin_finalize_killed_calls();

  select coalesce(jsonb_agg(to_jsonb(r) order by r.started_at desc), '[]'::jsonb), count(*)
    into v_calls, v_count
  from (
    select c.id, c.job_id, c.parent_call_id, c.round_index, c.is_high_thinking,
           c.task_type, c.model, c.ai_provider, c.upstream_provider,
           c.started_at, c.completed_at, c.duration_ms,
           c.input_tokens, c.output_text_tokens, c.output_thoughts_tokens,
           c.status, c.error_message,
           -- Older calls have no snapshot: find the workspace through the
           -- job's writing box.
           coalesce(c.project_id_snapshot, wb.project_id) as project_id_snapshot,
           c.user_id, c.user_email_snapshot, c.user_name_snapshot
    from public.ai_feedback_calls c
    left join public.ai_feedback_jobs j on c.project_id_snapshot is null and j.id = c.job_id
    left join public.writing_boxes wb on wb.id = j.writing_box_id
    where c.started_at >= p_start
      and c.started_at <= p_end
      and (p_user_id  is null or c.user_id = p_user_id)
      and (p_task     is null or c.task_type = p_task)
      and (p_high     is null or c.is_high_thinking = p_high)
      and (p_provider is null or c.ai_provider = p_provider)
    order by c.started_at desc
    limit p_limit
  ) r;

  if p_user_id is not null then
    select jsonb_build_object('id', p.id, 'email', p.email, 'display_name', p.display_name, 'avatar_url', p.avatar_url)
      into v_user
      from public.profiles p
     where p.id = p_user_id;
    if v_user is null then
      select jsonb_build_object('id', p_user_id, 'email', c.user_email_snapshot,
                                'display_name', c.user_name_snapshot, 'avatar_url', null, 'deleted', true)
        into v_user
        from public.ai_feedback_calls c
       where c.user_id = p_user_id
       order by c.started_at desc
       limit 1;
      v_user := coalesce(v_user, jsonb_build_object(
        'id', p_user_id, 'email', null, 'display_name', null, 'avatar_url', null, 'deleted', true));
    end if;
  end if;

  return jsonb_build_object(
    'calls',  v_calls,
    'capped', v_count >= p_limit,
    'cap',    p_limit,
    'user',   v_user
  );
end;
$$;

create or replace function public.admin_search_users(p_query text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_like text;
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if coalesce(trim(p_query), '') = '' then
    return '[]'::jsonb;
  end if;
  -- The text is matched literally: escape LIKE's wildcards.
  v_like := '%' || replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return coalesce((
    select jsonb_agg(to_jsonb(u) order by u.email)
    from (
      select p.id, p.email, p.display_name
      from public.profiles p
      where p.email ilike v_like escape '\' or p.display_name ilike v_like escape '\'
      order by p.email
      limit 10
    ) u
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_calls(timestamptz, timestamptz, uuid, text, boolean, text, int) from public, anon;
grant execute on function public.admin_calls(timestamptz, timestamptz, uuid, text, boolean, text, int) to authenticated;

revoke all on function public.admin_search_users(text) from public, anon;
grant execute on function public.admin_search_users(text) to authenticated;
