-- ═══════════════════════════════════════════════════════════
-- Migration 038: Failure-reason taxonomy + job progress phase
--
-- Two changes that work together:
--
-- 1. ai_feedback_calls.failure_reason
--    A structured tag for *why* a call ended badly. The existing `status`
--    column is too coarse — every Gemini failure ends up as 'error' and
--    the only way to tell them apart in the admin dashboard is to read
--    each row's error_message. With thousands of users, that doesn't
--    scale; admins need an aggregate breakdown.
--
--    Values map to the failure modes the edge function distinguishes:
--      stuck_thinking          — mid-stream guard fired (90s, 0 text tokens)
--      empty_response          — stream finished cleanly with 0 text tokens
--      max_tokens              — finishReason=MAX_TOKENS while text=0
--      safety_block            — finishReason=SAFETY / PROHIBITED_CONTENT
--      upstream_busy           — Gemini 429/503 (current SystemBusyError path)
--      network_error           — fetch failed (DNS, connection reset, …)
--      per_attempt_timeout     — single attempt exceeded its hard timeout
--      total_budget_exhausted  — round-2 retry loop ran out of wall clock
--      aborted                 — user clicked Stop
--      unknown                 — fallthrough so we never silently drop a row
--
-- 2. ai_feedback_jobs.progress_phase + progress_attempt
--    The client-side workspace shows alternating "I'm working on it"
--    messages while AI feedback runs. Without a server-supplied phase
--    signal the messages would have to be timer-driven, which lies when
--    a round retries and the user has been waiting longer than expected.
--    The edge function writes the phase at meaningful transitions:
--      pass1_starting   — round 1 just kicked off
--      pass1_writing    — first text token streamed in round 1
--      pass2_starting   — round 2 attempt began (first or retry)
--      pass2_writing    — first text token streamed in round 2
--      retrying         — previous round-2 attempt failed; trying next key
--
--    progress_attempt counts the number of round-2 attempts (0 before the
--    second pass, 1 on the first attempt, 2 on the first retry, ...). It
--    lets the client say "give it another go" rather than hiding retries.
--
--    Both columns are advisory; nothing breaks if they go stale.
-- ═══════════════════════════════════════════════════════════

-- ─── 1. failure_reason on ai_feedback_calls ───────────────────────────
alter table public.ai_feedback_calls
  add column if not exists failure_reason text;

alter table public.ai_feedback_calls
  drop constraint if exists ai_feedback_calls_failure_reason_check;

alter table public.ai_feedback_calls
  add constraint ai_feedback_calls_failure_reason_check
  check (failure_reason is null or failure_reason in (
    'stuck_thinking',
    'empty_response',
    'max_tokens',
    'safety_block',
    'upstream_busy',
    'network_error',
    'per_attempt_timeout',
    'total_budget_exhausted',
    'aborted',
    'unknown'
  ));

-- Partial index — most rows have null failure_reason (success), so a
-- partial index on the few non-null rows keeps the breakdown query fast
-- without bloating writes on the hot path.
create index if not exists idx_calls_failure_reason
  on public.ai_feedback_calls (failure_reason, started_at desc)
  where failure_reason is not null;

-- ─── 2. progress_phase + progress_attempt on ai_feedback_jobs ─────────
alter table public.ai_feedback_jobs
  add column if not exists progress_phase text,
  add column if not exists progress_attempt integer not null default 0;

-- ─── 3. RPC: admin_failure_breakdown(p_start, p_end) ──────────────────
-- Returns one row per failure category with a count, ordered by count
-- desc. Categories combine the new failure_reason tag with the legacy
-- status column so historical rows (no failure_reason) still appear,
-- bucketed by status. Only one query per admin-page load; cheap.
-- No is_app_admin() gate inside the function: service-role calls have no
-- JWT, so auth.uid() is null and is_app_admin() returns false, which
-- would make the RPC raise 'Forbidden' for the only caller that ever
-- reaches it. This matches the pattern used by admin_stats_summary /
-- admin_stats_timeseries (migration 033) — access is locked solely by
-- the grant below, which only service_role holds. Non-admin callers
-- can't even see the function, let alone execute it.
create or replace function public.admin_failure_breakdown(
  p_start timestamptz,
  p_end   timestamptz
)
returns table (
  category text,
  count    bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with errored as (
    select coalesce(failure_reason, status) as cat
    from public.ai_feedback_calls
    where started_at >= p_start
      and started_at <  p_end
      -- Exclude the happy paths and unfinished rows. fallback_used is
      -- legacy (round-1-kept) and not an error in the new world either.
      and status not in ('success', 'fallback_used', 'in_progress')
  )
  select cat::text as category, count(*)::bigint as count
  from errored
  group by cat
  order by count desc, cat asc;
end;
$$;

revoke all on function public.admin_failure_breakdown(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_failure_breakdown(timestamptz, timestamptz) to service_role;
