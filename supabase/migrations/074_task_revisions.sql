-- A task's current content, discovery tags and history are one aggregate.
-- All commands run under the caller's RLS. Locking the task serializes
-- version numbering and keeps an accepted suggestion from applying twice.
create or replace function public.save_task_revision(
  p_task_id uuid, p_action text, p_changes jsonb default '{}', p_source_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_task public.tasks; v_next public.tasks; v_contrib public.task_contributions;
  v_version public.task_versions; v_number int; v_tag text; v_tag_id uuid;
  v_contribution_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_action not in ('create', 'edit', 'accept', 'decline', 'revert') or p_action is null then
    raise exception 'Invalid task action' using errcode = '22023';
  end if;
  if p_action = 'create' then
    if p_task_id is not null then raise exception 'Invalid new task' using errcode = '22023'; end if;
    v_next.creator_id := auth.uid();
    v_next.visibility := coalesce(p_changes->>'visibility', 'public');
  else
    select * into v_task from tasks where id = p_task_id for update;
    if not found or (v_task.creator_id is distinct from auth.uid() and not public.is_app_admin()) then
      raise exception 'Task unavailable' using errcode = '42501';
    end if;
    v_next := v_task;
  end if;
  if p_action in ('accept', 'decline') then
    select * into v_contrib from task_contributions
      where id = p_source_id and task_id = p_task_id and status = 'pending' for update;
    if not found then raise exception 'Suggestion is no longer pending' using errcode = '22023'; end if;
    if p_action = 'decline' then
      update task_contributions set status = 'declined', reviewed_at = now(), reviewed_by = auth.uid()
        where id = p_source_id;
      if not found then raise exception 'Suggestion was not updated' using errcode = '42501'; end if;
      return to_jsonb(v_task);
    end if;
    v_contribution_id := v_contrib.id;
    v_next.type := v_contrib.type; v_next.prompt := v_contrib.prompt;
    v_next.diagram_code := v_contrib.diagram_code; v_next.diagram_image_url := v_contrib.diagram_image_url;
    v_next.tags_snapshot := v_contrib.tags_snapshot;
  elsif p_action = 'revert' then
    select * into v_version from task_versions where id = p_source_id and task_id = p_task_id;
    if not found then raise exception 'Version unavailable' using errcode = '22023'; end if;
    v_next.type := v_version.type; v_next.prompt := v_version.prompt;
    v_next.diagram_code := v_version.diagram_code; v_next.diagram_image_url := v_version.diagram_image_url;
    v_next.tags_snapshot := v_version.tags_snapshot;
  else
    if jsonb_typeof(p_changes) is distinct from 'object' then raise exception 'Invalid task' using errcode = '22023'; end if;
    if p_changes ? 'type' then v_next.type := p_changes->>'type'; end if;
    if p_changes ? 'prompt' then v_next.prompt := trim(p_changes->>'prompt'); end if;
    if p_changes ? 'visibility' then v_next.visibility := p_changes->>'visibility'; end if;
    if p_changes ? 'diagram_code' then v_next.diagram_code := nullif(trim(p_changes->>'diagram_code'), ''); end if;
    if p_changes ? 'diagram_image_url' then v_next.diagram_image_url := nullif(trim(p_changes->>'diagram_image_url'), ''); end if;
    if p_changes ? 'tags_snapshot' then
      select array_agg(distinct trim(value)) into v_next.tags_snapshot from jsonb_array_elements_text(p_changes->'tags_snapshot');
    end if;
  end if;
  if v_next.type is null or v_next.type not in ('task1', 'task2')
     or v_next.visibility is null or v_next.visibility not in ('public', 'private')
     or v_next.prompt is null or length(v_next.prompt) < 20 or length(v_next.prompt) > 5000 then
    raise exception 'Invalid task fields' using errcode = '22023';
  end if;
  if p_action <> 'create' and v_next.type <> v_task.type then
    raise exception 'Task type cannot change' using errcode = '22023';
  end if;
  if p_action in ('edit', 'revert') and (select count(*) from task_versions where task_id = p_task_id and contribution_id is null) >= 50 then
    raise exception 'Task edit limit reached' using errcode = '54000';
  end if;
  v_next.tags_snapshot := coalesce(v_next.tags_snapshot, '{}');
  if cardinality(v_next.tags_snapshot) > 10 then raise exception 'Too many tags' using errcode = '22023'; end if;
  if p_action = 'create' then
    insert into tasks (creator_id, type, prompt, visibility, diagram_code, diagram_image_url, tags_snapshot)
      values (v_next.creator_id, v_next.type, v_next.prompt, v_next.visibility, v_next.diagram_code, v_next.diagram_image_url, v_next.tags_snapshot)
      returning * into v_task;
  else
    update tasks set prompt = v_next.prompt, visibility = v_next.visibility, diagram_code = v_next.diagram_code,
      diagram_image_url = v_next.diagram_image_url, tags_snapshot = v_next.tags_snapshot,
      embedding = case when prompt is distinct from v_next.prompt then null else embedding end
      where id = p_task_id returning * into v_task;
    if not found then raise exception 'Task was not saved' using errcode = '42501'; end if;
  end if;
  delete from task_tags where task_id = v_task.id;
  foreach v_tag in array v_task.tags_snapshot loop
    if length(v_tag) = 0 or length(v_tag) > 100 then raise exception 'Invalid tag' using errcode = '22023'; end if;
    insert into tags (name) values (v_tag) on conflict (name) do nothing;
    select id into v_tag_id from tags where name = v_tag;
    insert into task_tags (task_id, tag_id) values (v_task.id, v_tag_id) on conflict do nothing;
  end loop;
  select coalesce(max(version_number), 0) + 1 into v_number from task_versions where task_id = v_task.id;
  insert into task_versions (task_id, version_number, created_by, contribution_id, type, prompt, diagram_code, diagram_image_url, tags_snapshot)
    values (v_task.id, v_number, auth.uid(), v_contribution_id, v_task.type, v_task.prompt,
      v_task.diagram_code, v_task.diagram_image_url, v_task.tags_snapshot);
  if p_action = 'accept' then
    update task_contributions set status = 'accepted', reviewed_at = now(), reviewed_by = auth.uid() where id = p_source_id;
    if not found then raise exception 'Suggestion was not accepted' using errcode = '42501'; end if;
  end if;
  return to_jsonb(v_task);
end;
$$;
revoke all on function public.save_task_revision(uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.save_task_revision(uuid, text, jsonb, uuid) to authenticated;
