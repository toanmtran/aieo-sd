-- Background feedback may outlive the page and its editing lock.
alter table public.ai_feedback_jobs add column if not exists source_content_html text;

-- The route has verified subscription/configuration. Serialize admission per
-- box, verify the current editor, capture the draft and count usage together.
create or replace function public.start_feedback_job(
  p_user_id uuid, p_box_id uuid, p_text text, p_options jsonb default '{}'
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_project uuid; v_content text; v_job uuid;
begin
  select project_id into v_project from writing_boxes where id = p_box_id;
  if not found then raise exception 'Writing box unavailable' using errcode = '42501'; end if;
  perform 1 from workspace_locks where project_id = v_project and locked_by = p_user_id
    and heartbeat > now() - interval '30 seconds' for update;
  if not found or not exists (select 1 from project_contributors where project_id = v_project and user_id = p_user_id) then
    raise exception 'Workspace editing lock required' using errcode = '42501';
  end if;
  select content_html into v_content from writing_boxes where id = p_box_id for update;
  if not found then raise exception 'Writing box unavailable' using errcode = '42501'; end if;
  if exists (select 1 from ai_feedback_jobs where writing_box_id = p_box_id and status in ('pending', 'running')) then
    raise exception 'A review is already running for this writing box' using errcode = '23505';
  end if;
  if p_text is null or length(trim(p_text)) = 0 or length(p_text) > 20000 then
    raise exception 'Invalid review text' using errcode = '22023';
  end if;
  insert into ai_feedback_jobs(user_id, writing_box_id, accepted_text, source_content_html, status, high_thinking, include_prompt, ai_provider)
    values (p_user_id, p_box_id, p_text, v_content, 'pending',
      coalesce((p_options->>'high_thinking')::boolean, false), coalesce((p_options->>'include_prompt')::boolean, true),
      coalesce(p_options->>'ai_provider', 'venice')) returning id into v_job;
  insert into ai_feedback_usage(user_id) values (p_user_id);
  return v_job;
end;
$$;
revoke all on function public.start_feedback_job(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.start_feedback_job(uuid, uuid, text, jsonb) to service_role;

-- A row lock serializes cancellation and completion. The first committed
-- terminal state wins. credits_used is the settlement marker, including zero.
create or replace function public.settle_feedback_job(
  p_job_id uuid, p_status text, p_credits bigint, p_tokens jsonb, p_result jsonb default null
) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_job public.ai_feedback_jobs; v_balance bigint; v_content text; v_project uuid;
begin
  select * into v_job from ai_feedback_jobs where id = p_job_id for update;
  if not found then raise exception 'Job unavailable'; end if;
  if p_status not in ('done', 'aborted') or p_status is null or p_credits is null or p_credits < 0 then
    raise exception 'Invalid settlement';
  end if;
  if v_job.status <> p_status and not (v_job.status = 'running' and p_status = 'done') then
    return v_job.status;
  end if;
  if v_job.credits_used is not null then return v_job.status; end if;
  if v_job.status = 'running' then
    if p_result is null or p_result->>'html' is null then raise exception 'Missing review'; end if;
    select content_html, project_id into v_content, v_project from writing_boxes where id = v_job.writing_box_id for update;
    if not found then raise exception 'Writing box unavailable'; end if;
    -- A review belongs to the exact saved draft it started from. A later
    -- edit or revoked membership must win over a slow provider response.
    if (v_job.source_content_html is not null and v_content is distinct from v_job.source_content_html)
       or not exists (select 1 from project_contributors where project_id = v_project and user_id = v_job.user_id) then
      update ai_feedback_jobs set status = 'error', completed_at = now(),
        error_message = 'The writing or workspace access changed while the review was running. Your current writing was preserved; this review was not charged.'
        where id = p_job_id;
      return 'error';
    end if;
    delete from comments where writing_box_id = v_job.writing_box_id;
    delete from writing_box_remarks where writing_box_id = v_job.writing_box_id;
    insert into comments (id, writing_box_id, author_id, text, quoted_text, comment_type, span_data)
      select c.id, v_job.writing_box_id, v_job.user_id, c.text, c.quoted_text, 'comment',
             '{"ai":true,"ai_name":"AI reviewer"}'::jsonb
        from jsonb_to_recordset(p_result->'comments') as c(id uuid, text text, quoted_text text);
    update writing_boxes set content_html = p_result->>'html', ai_review_dirty = false, had_ai_review = true
      where id = v_job.writing_box_id;
    if coalesce(p_result->>'remark', '') <> '' then
      insert into writing_box_remarks (writing_box_id, author_id, text)
        values (v_job.writing_box_id, v_job.user_id, left(p_result->>'remark', 4000));
    end if;
  end if;
  if p_credits > 0 then
    v_balance := public.adjust_credits(v_job.user_id, -p_credits, 'usage', p_job_id,
      (p_tokens->>'userInput')::int, (p_tokens->>'userOutput')::int,
      (p_tokens->>'appInput')::int, (p_tokens->>'appOutput')::int, 'success', null);
  else
    select credits into v_balance from profiles where id = v_job.user_id;
  end if;
  -- One terminal update also gives Realtime a complete result/billing payload.
  update ai_feedback_jobs set status = p_status, credits_used = p_credits, credits_remaining = v_balance,
    review_text = case when v_job.status = 'running' then left(p_result->>'review', 60000) else review_text end,
    result_html = case when v_job.status = 'running' then p_result->>'html' else result_html end,
    completed_at = coalesce(completed_at, now()) where id = p_job_id;
  return p_status;
end;
$$;
revoke all on function public.settle_feedback_job(uuid, text, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.settle_feedback_job(uuid, text, bigint, jsonb, jsonb) to service_role;
