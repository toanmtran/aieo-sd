-- User-facing commands run under the caller's RLS policies. An exception
-- rolls back every step, including tag creation and ordering changes.
create or replace function public.save_vocab_item(p_id uuid, p_project_id uuid, p_draft jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_item public.vocab_items; v_tag jsonb; v_tag_id uuid;
begin
  if p_id is null then
    perform 1 from projects where id = p_project_id;
    if not found then raise exception 'Workspace unavailable' using errcode = '42501'; end if;
    insert into vocab_items (project_id, user_id, phrase, example, note, enabled)
      values (p_project_id, auth.uid(), p_draft->>'phrase', p_draft->>'example',
              p_draft->>'note', (p_draft->>'enabled')::boolean) returning * into v_item;
  else
    update vocab_items set phrase = p_draft->>'phrase', example = p_draft->>'example',
      note = p_draft->>'note', enabled = (p_draft->>'enabled')::boolean, updated_at = now()
      where id = p_id and user_id = auth.uid() returning * into v_item;
    if not found then raise exception 'Vocabulary unavailable' using errcode = '42501'; end if;
  end if;
  delete from vocab_item_tags where vocab_item_id = v_item.id;
  for v_tag in select value from jsonb_array_elements(p_draft->'tags') loop
    if nullif(v_tag->>'id', '') is not null then
      select id into v_tag_id from vocab_tags where id = (v_tag->>'id')::uuid and user_id = auth.uid();
      if not found then raise exception 'Tag unavailable' using errcode = '42501'; end if;
    else
      insert into vocab_tags (user_id, name) values (auth.uid(), v_tag->>'name')
        on conflict (user_id, name) do update set name = excluded.name returning id into v_tag_id;
    end if;
    insert into vocab_item_tags (vocab_item_id, vocab_tag_id) values (v_item.id, v_tag_id) on conflict do nothing;
  end loop;
  return to_jsonb(v_item) || jsonb_build_object('tags', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
      from vocab_tags t join vocab_item_tags it on it.vocab_tag_id = t.id where it.vocab_item_id = v_item.id
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.save_vocab_item(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_vocab_item(uuid, uuid, jsonb) to authenticated;

create or replace function public.delete_workspace(p_project_id uuid, p_delete_vocab boolean)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform 1 from projects where id = p_project_id and creator_id = auth.uid() for update;
  if not found then raise exception 'Workspace unavailable' using errcode = '42501'; end if;
  if p_delete_vocab then
    delete from vocab_items where project_id = p_project_id and user_id = auth.uid();
  end if;
  delete from projects where id = p_project_id returning id into v_id;
  if not found then raise exception 'Workspace was not deleted' using errcode = '42501'; end if;
  return v_id;
end;
$$;
revoke all on function public.delete_workspace(uuid, boolean) from public, anon;
grant execute on function public.delete_workspace(uuid, boolean) to authenticated;

-- Planning writes follow the same lock rule as writing-box writes. Keep
-- their existing membership policies, and require the lock in addition.
drop policy if exists "Plan insert requires lock" on public.planning_boxes;
create policy "Plan insert requires lock" on public.planning_boxes as restrictive for insert
  to authenticated with check (public.caller_holds_workspace_lock(project_id));
drop policy if exists "Plan update requires lock" on public.planning_boxes;
create policy "Plan update requires lock" on public.planning_boxes as restrictive for update
  to authenticated using (public.caller_holds_workspace_lock(project_id))
  with check (public.caller_holds_workspace_lock(project_id));
drop policy if exists "Plan delete requires lock" on public.planning_boxes;
create policy "Plan delete requires lock" on public.planning_boxes as restrictive for delete
  to authenticated using (public.caller_holds_workspace_lock(project_id));

create or replace function public.change_workspace_boxes(
  p_project_id uuid, p_kind text, p_action text, p_box_id uuid default null,
  p_after_id uuid default null, p_direction text default null
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_ids uuid[]; v_id uuid; v_pos int; v_next int; v_count int; v_result jsonb;
begin
  -- Serialize structural changes, but leave ordinary text autosaves independent.
  perform 1 from projects where id = p_project_id for update;
  if not found or not public.caller_holds_workspace_lock(p_project_id) then
    raise exception 'Workspace editing lock required' using errcode = '42501';
  end if;
  if p_kind not in ('writing', 'planning') or p_kind is null then raise exception 'Invalid box kind'; end if;
  if p_kind = 'writing' then
    select coalesce(array_agg(id order by box_order, id), '{}') into v_ids from writing_boxes where project_id = p_project_id;
  else
    select coalesce(array_agg(id order by box_order, id), '{}') into v_ids from planning_boxes where project_id = p_project_id;
  end if;
  v_count := cardinality(v_ids);
  if p_action = 'add' then
    if v_count >= (case when p_kind = 'writing' then 30 else 10 end) then raise exception 'Box limit reached'; end if;
    v_pos := case when p_after_id is null then v_count else array_position(v_ids, p_after_id) end;
    if v_pos is null then raise exception 'Box unavailable'; end if;
    if p_kind = 'writing' then
      insert into writing_boxes (project_id, box_order) values (p_project_id, v_pos) returning id into v_id;
    else
      insert into planning_boxes (project_id, box_order) values (p_project_id, v_pos) returning id into v_id;
    end if;
    v_ids := v_ids[1:v_pos] || array[v_id] || v_ids[v_pos + 1:v_count];
  elsif p_action = 'move' then
    v_pos := array_position(v_ids, p_box_id);
    if v_pos is null or p_direction is null or p_direction not in ('up', 'down') then raise exception 'Invalid move'; end if;
    v_next := v_pos + case when p_direction = 'up' then -1 else 1 end;
    if v_next between 1 and v_count then
      v_ids[v_pos] := v_ids[v_next]; v_ids[v_next] := p_box_id;
    end if;
  else raise exception 'Invalid box action';
  end if;
  if p_kind = 'writing' then
    update writing_boxes b set box_order = x.ord - 1 from unnest(v_ids) with ordinality x(id, ord) where b.id = x.id;
    get diagnostics v_count = row_count;
    select jsonb_agg(to_jsonb(b) order by b.box_order) into v_result from writing_boxes b where project_id = p_project_id;
  else
    update planning_boxes b set box_order = x.ord - 1 from unnest(v_ids) with ordinality x(id, ord) where b.id = x.id;
    get diagnostics v_count = row_count;
    select jsonb_agg(to_jsonb(b) order by b.box_order) into v_result from planning_boxes b where project_id = p_project_id;
  end if;
  if v_count <> cardinality(v_ids) then raise exception 'Box order was not saved' using errcode = '42501'; end if;
  return coalesce(v_result, '[]'::jsonb);
end;
$$;
revoke all on function public.change_workspace_boxes(uuid, text, text, uuid, uuid, text) from public, anon;
grant execute on function public.change_workspace_boxes(uuid, text, text, uuid, uuid, text) to authenticated;
