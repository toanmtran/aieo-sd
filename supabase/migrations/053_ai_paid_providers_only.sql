-- Migration 053: AI feedback runs on Venice and OpenRouter only
--
-- The Google AI Studio (Gemini) key-rotation path is gone. The Supabase
-- ai-feedback Edge Function that implemented it is archived in
-- archive/gemini-edge-function/, and the Node worker only calls Venice and
-- OpenRouter, with one key each. This removes what was left behind:
--
--   1. Any remaining ai_provider = 'gemini' rows, and the check
--      constraints that still accepted 'gemini'.
--   2. public.api_keys, ai_feedback_calls.api_key_id and
--      admin_register_api_key(). They existed to tell many rotated Gemini
--      keys apart; with one key per provider, ai_provider already says
--      which key served a call.
--   3. The admin stats RPCs now break usage down by provider instead of
--      by key. entity_id / p_entity_id become text so one column can hold
--      either a provider name ('venice', 'openrouter') or a user's uuid.
--
-- Deploy the app BEFORE running this. Older builds of the worker write
-- ai_feedback_calls.api_key_id, so their call rows (which credit charging
-- reads) would fail to insert once the column is gone.
--
-- Same FK behaviour as 043: ai_feedback_calls.job_id and
-- credit_transactions.job_id are ON DELETE SET NULL, so the credit ledger
-- keeps its history.

begin;

-- ─── 1. No more 'gemini' ─────────────────────────────────────────────

delete from public.ai_feedback_calls
 where ai_provider = 'gemini';

delete from public.ai_feedback_jobs
 where ai_provider = 'gemini';

alter table public.ai_feedback_jobs
  drop constraint if exists ai_feedback_jobs_ai_provider_check;

alter table public.ai_feedback_jobs
  add constraint ai_feedback_jobs_ai_provider_check
  check (ai_provider in ('openrouter', 'venice'));

alter table public.ai_feedback_calls
  drop constraint if exists ai_feedback_calls_ai_provider_check;

alter table public.ai_feedback_calls
  add constraint ai_feedback_calls_ai_provider_check
  check (ai_provider in ('openrouter', 'venice'));

-- ─── 2. No more api_keys ─────────────────────────────────────────────

drop function if exists public.admin_register_api_key(text, text);

-- Takes idx_calls_key_started and the FK to api_keys with it.
alter table public.ai_feedback_calls
  drop column if exists api_key_id;

drop table if exists public.api_keys;

-- ─── 3. Stats by provider ────────────────────────────────────────────
-- Same chargeable-token and failure-rate rules as 039; only the first
-- grouping changes from api_key_id to ai_provider.

drop function if exists public.admin_stats_summary(timestamptz, timestamptz);

create function public.admin_stats_summary(
  p_start timestamptz,
  p_end   timestamptz
)
returns table (
  scope                          text,           -- 'provider' or 'user'
  entity_id                      text,           -- provider name or user uuid
  entity_label                   text,
  total_requests                 bigint,
  total_input_tokens             bigint,
  total_output_tokens            bigint,
  peak_req_per_minute            bigint,
  peak_input_tokens_per_minute   bigint,
  peak_req_per_day               bigint,
  errors                         bigint,
  failure_rate                   double precision,
  failure_level                  text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with calls as (
    select
      c.*,
      j.status as job_status,
      case
        when j.status = 'aborted'
          then coalesce(c.input_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.input_tokens, 0)
        else 0
      end as chargeable_input_tokens,
      case
        when j.status = 'aborted'
          then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        else 0
      end as chargeable_output_tokens,
      case
        when c.status not in ('success', 'fallback_used') then 1
        else 0
      end as is_error
    from public.ai_feedback_calls c
    left join public.ai_feedback_jobs j on j.id = c.job_id
    where c.started_at >= p_start
      and c.started_at <  p_end
      and c.status <> 'in_progress'
  ),
  prov_min as (
    select ai_provider, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(chargeable_input_tokens)::bigint it
    from calls group by 1, 2
  ),
  prov_day as (
    select ai_provider, date_trunc('day', started_at) bucket, count(*)::bigint c
    from calls group by 1, 2
  ),
  prov_peaks as (
    select ai_provider,
           coalesce(max(c), 0)  as peak_min,
           coalesce(max(it), 0) as peak_min_in
    from prov_min group by ai_provider
  ),
  prov_day_peaks as (
    select ai_provider, coalesce(max(c), 0) as peak_day
    from prov_day group by ai_provider
  ),
  prov_totals as (
    select c.ai_provider,
           case c.ai_provider
             when 'venice'     then 'Venice'
             when 'openrouter' then 'OpenRouter'
             else c.ai_provider
           end as entity_label,
           count(*)::bigint as total_requests,
           sum(c.chargeable_input_tokens)::bigint as total_input_tokens,
           sum(c.chargeable_output_tokens)::bigint as total_output_tokens,
           sum(c.is_error)::bigint as errors
    from calls c
    group by c.ai_provider
  ),
  u_min as (
    select user_id, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(chargeable_input_tokens)::bigint it
    from calls group by 1, 2
  ),
  u_day as (
    select user_id, date_trunc('day', started_at) bucket, count(*)::bigint c
    from calls group by 1, 2
  ),
  u_peaks as (
    select user_id,
           coalesce(max(c), 0)  as peak_min,
           coalesce(max(it), 0) as peak_min_in
    from u_min group by user_id
  ),
  u_day_peaks as (
    select user_id, coalesce(max(c), 0) as peak_day
    from u_day group by user_id
  ),
  u_totals as (
    select c.user_id,
           coalesce(p.email, max(c.user_email_snapshot), '(deleted user)') as entity_label,
           count(*)::bigint as total_requests,
           sum(c.chargeable_input_tokens)::bigint as total_input_tokens,
           sum(c.chargeable_output_tokens)::bigint as total_output_tokens,
           sum(c.is_error)::bigint as errors
    from calls c left join public.profiles p on p.id = c.user_id
    group by c.user_id, p.email
  )
  select
    'provider'::text, t.ai_provider, t.entity_label,
    t.total_requests, t.total_input_tokens, t.total_output_tokens,
    coalesce(pp.peak_min, 0), coalesce(pp.peak_min_in, 0), coalesce(pdp.peak_day, 0),
    t.errors,
    case when t.total_requests > 0 then t.errors::double precision / t.total_requests::double precision else 0 end,
    case
      when t.total_requests < 3 or t.errors = 0 then 'none'
      when t.errors::double precision / t.total_requests::double precision >= 0.50 then 'high'
      when t.errors::double precision / t.total_requests::double precision >= 0.20 then 'mild'
      else 'none'
    end
  from prov_totals t
  left join prov_peaks     pp  on pp.ai_provider  = t.ai_provider
  left join prov_day_peaks pdp on pdp.ai_provider = t.ai_provider
  union all
  select
    'user'::text, t.user_id::text, t.entity_label,
    t.total_requests, t.total_input_tokens, t.total_output_tokens,
    coalesce(up.peak_min, 0), coalesce(up.peak_min_in, 0), coalesce(udp.peak_day, 0),
    t.errors,
    case when t.total_requests > 0 then t.errors::double precision / t.total_requests::double precision else 0 end,
    case
      when t.total_requests < 3 or t.errors = 0 then 'none'
      when t.errors::double precision / t.total_requests::double precision >= 0.50 then 'high'
      when t.errors::double precision / t.total_requests::double precision >= 0.20 then 'mild'
      else 'none'
    end
  from u_totals t
  left join u_peaks     up  on up.user_id  is not distinct from t.user_id
  left join u_day_peaks udp on udp.user_id is not distinct from t.user_id;
end;
$$;

revoke all on function public.admin_stats_summary(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_stats_summary(timestamptz, timestamptz) to service_role;

drop function if exists public.admin_stats_timeseries(timestamptz, timestamptz, text, text, uuid);

create or replace function public.admin_stats_timeseries(
  p_start     timestamptz,
  p_end       timestamptz,
  p_bucket    text,
  p_scope     text,           -- 'all' | 'provider' | 'user'
  p_entity_id text            -- provider name or user uuid; null when scope = 'all'
)
returns table (
  bucket        timestamptz,
  requests      bigint,
  input_tokens  bigint,
  output_tokens bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Cast once up front: the planner may evaluate both OR branches below,
  -- so casting inside the query would fail on a provider name.
  v_user_id uuid;
begin
  if p_bucket not in ('hour','day') then
    raise exception 'p_bucket must be ''hour'' or ''day''';
  end if;
  if p_scope not in ('all','provider','user') then
    raise exception 'p_scope must be ''all'', ''provider'', or ''user''';
  end if;
  if p_scope = 'user' then
    v_user_id := p_entity_id::uuid;
  end if;

  return query
  select
    date_trunc(p_bucket, c.started_at) as bucket,
    count(*)::bigint as requests,
    sum(
      case
        when j.status = 'aborted'
          then coalesce(c.input_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.input_tokens, 0)
        else 0
      end
    )::bigint as input_tokens,
    sum(
      case
        when j.status = 'aborted'
          then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        else 0
      end
    )::bigint as output_tokens
  from public.ai_feedback_calls c
  left join public.ai_feedback_jobs j on j.id = c.job_id
  where c.started_at >= p_start
    and c.started_at <  p_end
    and c.status <> 'in_progress'
    and (
      p_scope = 'all'
      or (p_scope = 'provider' and c.ai_provider = p_entity_id)
      or (p_scope = 'user'     and c.user_id     = v_user_id)
    )
  group by 1
  order by 1;
end;
$$;

revoke all on function public.admin_stats_timeseries(timestamptz, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_stats_timeseries(timestamptz, timestamptz, text, text, text) to service_role;

commit;
