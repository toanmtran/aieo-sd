-- Worker-only transactions. Private rates/prompts remain on the server.
create or replace function public.heartbeat_feedback_job(p_job_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_status text;
begin
  update ai_feedback_jobs set heartbeat_at = now()
    where id = p_job_id and status in ('pending', 'running') returning status into v_status;
  if not found then select status into v_status from ai_feedback_jobs where id = p_job_id; end if;
  return v_status;
end;
$$;
revoke all on function public.heartbeat_feedback_job(uuid) from public, anon, authenticated;
grant execute on function public.heartbeat_feedback_job(uuid) to service_role;

-- A row lock serializes cancellation and completion. The first committed
-- terminal state wins. credits_used is the settlement marker, including zero.
create or replace function public.settle_feedback_job(
  p_job_id uuid, p_status text, p_credits bigint, p_tokens jsonb, p_result jsonb default null
) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_job public.ai_feedback_jobs; v_balance bigint;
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
    perform 1 from writing_boxes where id = v_job.writing_box_id for update;
    if not found then raise exception 'Writing box unavailable'; end if;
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

-- One stable reply UUID makes a retry after a lost HTTP response safe. Store
-- the balance with the reply so replay returns the same accounting result.
alter table public.chat_messages add column if not exists credits_remaining bigint;
create or replace function public.complete_chat_turn(
  p_message_id uuid, p_conversation_id uuid, p_user_id uuid, p_reply jsonb,
  p_summary text, p_summary_count integer
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_existing public.chat_messages; v_balance bigint; v_credits bigint;
begin
  perform 1 from chat_conversations where id = p_conversation_id and user_id = p_user_id for update;
  if not found then raise exception 'Conversation unavailable' using errcode = '42501'; end if;
  select * into v_existing from chat_messages where id = p_message_id;
  if found then
    if v_existing.conversation_id <> p_conversation_id or v_existing.role <> 'assistant' then
      raise exception 'Reply identity conflict';
    end if;
    return jsonb_build_object('id', v_existing.id, 'credits_remaining', v_existing.credits_remaining);
  end if;
  v_credits := (p_reply->>'credits_charged')::bigint;
  if v_credits is null or v_credits < 0 then raise exception 'Invalid charge'; end if;
  insert into chat_messages (id, conversation_id, role, content, status, client_disconnected,
    input_tokens, cached_input_tokens, output_tokens, credits_charged, upstream_provider)
    values (p_message_id, p_conversation_id, 'assistant', p_reply->>'content', p_reply->>'status',
      (p_reply->>'client_disconnected')::boolean, (p_reply->>'input_tokens')::int,
      (p_reply->>'cached_input_tokens')::int, (p_reply->>'output_tokens')::int, v_credits,
      p_reply->>'upstream_provider');
  if v_credits > 0 then
    v_balance := public.adjust_credits(p_user_id, -v_credits, 'chat_usage', null,
      (p_reply->>'input_tokens')::int + (p_reply->>'cached_input_tokens')::int,
      (p_reply->>'output_tokens')::int, 0, 0, 'success', 'chat:' || p_conversation_id);
  else
    select credits into v_balance from profiles where id = p_user_id;
  end if;
  update chat_messages set credits_remaining = v_balance where id = p_message_id;
  -- Concurrent turns must never move the summary marker backwards.
  update chat_conversations set summary = p_summary, summarized_message_count = p_summary_count
    where id = p_conversation_id and summarized_message_count < p_summary_count;
  return jsonb_build_object('id', p_message_id, 'credits_remaining', v_balance);
end;
$$;
revoke all on function public.complete_chat_turn(uuid, uuid, uuid, jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.complete_chat_turn(uuid, uuid, uuid, jsonb, text, integer) to service_role;
