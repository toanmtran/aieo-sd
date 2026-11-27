-- Leaving must never release the editing lock after a partially failed save.
-- Lock the ownership row first; a concurrent takeover waits for this commit.
create or replace function public.save_and_release_workspace(p_project_id uuid, p_writes jsonb default '[]')
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_write jsonb; v_count int;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  -- Lock rows deliberately have no client UPDATE permission. This definer
  -- command checks membership and ownership before touching any document.
  if not exists (select 1 from project_contributors where project_id = p_project_id and user_id = auth.uid()) then
    raise exception 'Workspace unavailable' using errcode = '42501';
  end if;
  if jsonb_typeof(p_writes) is distinct from 'array' or jsonb_array_length(p_writes) > 50 then
    raise exception 'Invalid writes' using errcode = '22023';
  end if;
  perform 1 from workspace_locks where project_id = p_project_id and locked_by = auth.uid() for update;
  if not found then
    if jsonb_array_length(p_writes) = 0 then return false; end if;
    raise exception 'Editing lock no longer held' using errcode = '42501';
  end if;
  -- A suspended browser may have missed its heartbeat. Renew only this
  -- existing ownership; never acquire or steal someone else's lock on leave.
  perform public.heartbeat_workspace_lock(p_project_id);
  for v_write in select value from jsonb_array_elements(p_writes) loop
    if jsonb_typeof(v_write->'content') is distinct from 'string'
       or length(v_write->>'content') > 100000 then raise exception 'Invalid content' using errcode = '22023'; end if;
    if v_write->>'kind' = 'box' then
      update writing_boxes set content_html = v_write->>'content', ai_review_dirty = true
        where id = (v_write->>'id')::uuid and project_id = p_project_id;
    elsif v_write->>'kind' = 'plan' then
      update planning_boxes set content_md = v_write->>'content'
        where id = (v_write->>'id')::uuid and project_id = p_project_id;
    else raise exception 'Invalid document kind' using errcode = '22023';
    end if;
    get diagnostics v_count = row_count;
    if v_count <> 1 then raise exception 'Final save was not accepted' using errcode = '42501'; end if;
  end loop;
  perform public.release_workspace_lock(p_project_id);
  return true;
end;
$$;
revoke all on function public.save_and_release_workspace(uuid, jsonb) from public, anon;
grant execute on function public.save_and_release_workspace(uuid, jsonb) to authenticated;

-- A renewal reports lost ownership instead of silently succeeding on zero rows.
create or replace function public.renew_workspace_lock(p_project_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update workspace_locks set heartbeat = now()
    where project_id = p_project_id and locked_by = auth.uid()
      and exists (select 1 from project_contributors where project_id = p_project_id and user_id = auth.uid());
  return found;
end;
$$;
revoke all on function public.renew_workspace_lock(uuid) from public, anon;
grant execute on function public.renew_workspace_lock(uuid) to authenticated;

-- Retries (including React's development remount) must not seed two plans.
create or replace function public.ensure_workspace_plan(p_project_id uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  perform 1 from projects where id = p_project_id for update;
  if not found or not public.caller_holds_workspace_lock(p_project_id) then
    raise exception 'Workspace editing lock required' using errcode = '42501';
  end if;
  if not exists (select 1 from planning_boxes where project_id = p_project_id) then
    insert into planning_boxes (project_id, box_order, content_md) values (p_project_id, 0, '');
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(b) order by b.box_order), '[]') from planning_boxes b where project_id = p_project_id);
end;
$$;
revoke all on function public.ensure_workspace_plan(uuid) from public, anon;
grant execute on function public.ensure_workspace_plan(uuid) to authenticated;
