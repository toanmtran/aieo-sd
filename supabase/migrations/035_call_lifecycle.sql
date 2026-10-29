-- ═══════════════════════════════════════════════════════════
-- Migration 035: Always-record call lifecycle + custom date ranges
--
-- Problem: when the Edge Function gets killed by Supabase's wall-clock
-- limit (Free 150s / Pro 400s), the worker process is terminated mid-
-- stream. No catch block runs, no recordCall fires. Round 2 of a HIGH-
-- thinking job that runs over budget therefore vanishes from the admin
-- stats entirely — even though it consumed Gemini quota and CPU.
--
-- Fix: shift to an "always insert a row up-front" pattern:
--   1. Round 1 starts → insert with status='in_progress'.
--   2. Round 1 completes (any outcome) → UPDATE the existing row.
--   3. Round 2 starts (high_thinking only) → insert with status='in_progress'.
--   4. Round 2 completes → UPDATE.
--
-- If the worker is killed at any point, the row(s) it inserted remain
-- with status='in_progress'. The admin stats route runs a tiny sweeper
-- (admin_finalize_killed_calls) before each read that flips any row
-- 'in_progress' for >10 minutes to status='killed'. 10 min is well past
-- the 400s Pro wall-clock cap so we never racily mark a still-running
-- call as killed.
--
-- This migration also broadens the status check constraint and updates
-- admin_stats_summary so 'in_progress' isn't counted as an error.
-- ═══════════════════════════════════════════════════════════

-- ─── 1. Broaden status check constraint ───────────────────────────────
-- Old: success | error | aborted | refusal | timeout | fallback_used
-- New: + in_progress (row exists but call hasn't returned yet)
--      + killed     (row was in_progress but worker was killed by platform)
alter table public.ai_feedback_calls
  drop constraint if exists ai_feedback_calls_status_check;

alter table public.ai_feedback_calls
  add constraint ai_feedback_calls_status_check
  check (status in (
    'in_progress',
    'success',
    'error',
    'aborted',
    'refusal',
    'timeout',
    'fallback_used',
    'killed'
  ));

-- ─── 2. Sweeper: in_progress > 10 min → killed ────────────────────────
-- Called from the admin stats API before each read. Idempotent and
-- cheap (indexed on (started_at, status)) — touches only the few rows
-- that actually need updating.
create index if not exists idx_calls_status_started
  on public.ai_feedback_calls(status, started_at)
  where status = 'in_progress';

create or replace function public.admin_finalize_killed_calls()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden';
  end if;

  with updated as (
    update public.ai_feedback_calls
    set status = 'killed',
        completed_at = coalesce(completed_at, now()),
        duration_ms = coalesce(
          duration_ms,
          (extract(epoch from (now() - started_at)) * 1000)::int
        ),
        error_message = coalesce(error_message, 'Edge Function killed (wall-clock timeout)')
    where status = 'in_progress'
      and started_at < now() - interval '10 minutes'
    returning id
  )
  select count(*) into v_count from updated;
  return v_count;
end;
$$;

revoke all on function public.admin_finalize_killed_calls() from public, anon;
grant execute on function public.admin_finalize_killed_calls() to authenticated, service_role;

-- ─── 3. Refresh admin_stats_summary so it knows about 'in_progress' ──
-- 'in_progress' rows: not yet finished, so they don't count as errors
--   and don't contribute to peaks (we only count rows that completed).
-- 'killed' rows: count as errors (worker died before completion).
-- 'fallback_used' rows: not errors (round 1 was kept; the system did
--   recover gracefully).
create or replace function public.admin_stats_summary(p_start timestamptz)
returns table (
  scope                          text,
  entity_id                      uuid,
  entity_label                   text,
  total_requests                 bigint,
  total_input_tokens             bigint,
  total_output_tokens            bigint,
  peak_req_per_minute            bigint,
  peak_input_tokens_per_minute   bigint,
  peak_req_per_day               bigint,
  errors                         bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with calls as (
    -- Exclude in_progress rows from aggregates entirely — they aren't
    -- finished yet so we don't know their token counts. Once they flip
    -- to 'killed' (via the sweeper) or 'success', they appear in stats.
    select * from public.ai_feedback_calls
    where started_at >= p_start
      and status <> 'in_progress'
  ),
  k_min as (
    select api_key_id, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(coalesce(input_tokens,0))::bigint it
    from calls group by 1, 2
  ),
  k_day as (
    select api_key_id, date_trunc('day', started_at) bucket, count(*)::bigint c
    from calls group by 1, 2
  ),
  k_peaks as (
    select api_key_id,
           coalesce(max(c), 0)  as peak_min,
           coalesce(max(it), 0) as peak_min_in
    from k_min group by api_key_id
  ),
  k_day_peaks as (
    select api_key_id, coalesce(max(c), 0) as peak_day
    from k_day group by api_key_id
  ),
  k_totals as (
    select c.api_key_id,
           coalesce(k.name, '(unknown key)') as entity_label,
           count(*)::bigint as total_requests,
           sum(coalesce(c.input_tokens,0))::bigint as total_input_tokens,
           sum(coalesce(c.output_text_tokens,0)
             + coalesce(c.output_thoughts_tokens,0))::bigint as total_output_tokens,
           sum(case when c.status not in ('success','fallback_used') then 1 else 0 end)::bigint as errors
    from calls c left join public.api_keys k on k.id = c.api_key_id
    group by c.api_key_id, k.name
  ),
  u_min as (
    select user_id, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(coalesce(input_tokens,0))::bigint it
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
           sum(coalesce(c.input_tokens,0))::bigint as total_input_tokens,
           sum(coalesce(c.output_text_tokens,0)
             + coalesce(c.output_thoughts_tokens,0))::bigint as total_output_tokens,
           sum(case when c.status not in ('success','fallback_used') then 1 else 0 end)::bigint as errors
    from calls c left join public.profiles p on p.id = c.user_id
    group by c.user_id, p.email
  )
  select 'key'::text, t.api_key_id, t.entity_label,
         t.total_requests, t.total_input_tokens, t.total_output_tokens,
         coalesce(kp.peak_min, 0), coalesce(kp.peak_min_in, 0), coalesce(kdp.peak_day, 0),
         t.errors
  from k_totals t
  left join k_peaks     kp  on kp.api_key_id  is not distinct from t.api_key_id
  left join k_day_peaks kdp on kdp.api_key_id is not distinct from t.api_key_id
  union all
  select 'user'::text, t.user_id, t.entity_label,
         t.total_requests, t.total_input_tokens, t.total_output_tokens,
         coalesce(up.peak_min, 0), coalesce(up.peak_min_in, 0), coalesce(udp.peak_day, 0),
         t.errors
  from u_totals t
  left join u_peaks     up  on up.user_id  is not distinct from t.user_id
  left join u_day_peaks udp on udp.user_id is not distinct from t.user_id;
end;
$$;

-- Re-grant — CREATE OR REPLACE preserves existing grants but explicit
-- is clearer for review.
revoke all on function public.admin_stats_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_stats_summary(timestamptz) to service_role;
