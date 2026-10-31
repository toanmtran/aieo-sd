-- Authorize the source BEFORE creating membership, and initialize atomically.
create or replace function public.can_use_task(p_user_id uuid, p_task_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_user_id is not null and exists (
    select 1 from tasks t where t.id = p_task_id and (
      t.visibility = 'public' or t.is_system or t.creator_id = p_user_id
      or exists (select 1 from projects p join project_contributors pc on pc.project_id = p.id
                 where p.source_task_id = t.id and pc.user_id = p_user_id)
    )
  );
$$;
revoke all on function public.can_use_task(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_use_task(uuid, uuid) to service_role;

-- Also protect direct REST inserts and changes of source; an API-only check
-- would still let a caller create their own membership around a private task.
create or replace function public.guard_project_source()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    if tg_op = 'UPDATE' and new.creator_id is distinct from old.creator_id then
      raise exception 'Workspace ownership cannot be changed' using errcode = '42501';
    end if;
    if new.source_task_id is not null then
      if tg_op = 'INSERT' or new.source_task_id is distinct from old.source_task_id then
        if not public.can_use_task(auth.uid(), new.source_task_id) then
          raise exception 'Task unavailable' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_project_source on public.projects;
create trigger guard_project_source before insert or update on public.projects
  for each row execute function public.guard_project_source();

create or replace function public.create_workspace(p_user_id uuid, p_type text, p_task_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_task public.tasks;
  v_version public.task_versions;
  v_project public.projects;
  v_snapshot jsonb;
begin
  if p_type not in ('writing', 'task_edit') or p_type is null then
    raise exception 'Invalid project type' using errcode = '22023';
  end if;
  select * into v_task from tasks where id = p_task_id for share;
  if not found or not public.can_use_task(p_user_id, p_task_id) then
    raise exception 'Task unavailable' using errcode = '42501';
  end if;
  select * into v_version from task_versions where task_id = p_task_id
    order by version_number desc limit 1;
  v_snapshot := jsonb_build_object(
    'type', coalesce(v_version.type, v_task.type),
    'prompt', coalesce(v_version.prompt, v_task.prompt),
    'diagram_code', case when v_version.id is null then v_task.diagram_code else v_version.diagram_code end,
    'diagram_image_url', case when v_version.id is null then v_task.diagram_image_url else v_version.diagram_image_url end,
    'tags_snapshot', coalesce(v_version.tags_snapshot, v_task.tags_snapshot, '{}'::text[]),
    'version_number', coalesce(v_version.version_number, 1), 'task_short_id', v_task.short_id);
  insert into projects (type, source_task_id, creator_id, question_version_id, question_snapshot)
    values (p_type, p_task_id, p_user_id, v_version.id, v_snapshot) returning * into v_project;
  insert into project_contributors (project_id, user_id, role) values (v_project.id, p_user_id, 'owner');
  insert into writing_boxes (project_id, box_order) values (v_project.id, 0);
  return to_jsonb(v_project);
end;
$$;
revoke all on function public.create_workspace(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.create_workspace(uuid, text, uuid) to service_role;
