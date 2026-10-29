-- ═══════════════════════════════════════════════════════════
-- Migration 036: ai_feedback_jobs heartbeat column
--
-- Problem: when Supabase kills the Edge Function at the wall-clock
-- limit (Free 150s / Pro 400s) mid-stream, the worker process is
-- terminated and the job row stays in status='running' forever. The
-- client's waitForAiJob has no way to know the worker is dead, so it
-- waits the full MAX_WAIT_MS (7 min) before giving up with a generic
-- error.
--
-- Fix: the worker periodically bumps `heartbeat_at` (every ~4s during
-- streaming, alongside the abort-poll). The client checks freshness via
-- /api/ai-feedback/check-stuck — if heartbeat is older than 30s, the
-- worker is definitively dead and the job is marked as edge-timeout.
--
-- Detection latency: ~30s after the kill, regardless of which Supabase
-- tier the project is on. Beats the previous 7-min wait by an order of
-- magnitude on Free, and gives Pro a snappier failure path too.
-- ═══════════════════════════════════════════════════════════

alter table public.ai_feedback_jobs
  add column if not exists heartbeat_at timestamptz;

-- Backfill existing rows so the staleness check doesn't false-positive
-- on jobs that completed before this migration. We pick `started_at`
-- when set (already-completed/aborted/errored jobs are non-stale by
-- their status anyway), else `created_at`.
update public.ai_feedback_jobs
set heartbeat_at = coalesce(started_at, created_at)
where heartbeat_at is null;

create index if not exists idx_ai_feedback_jobs_running_heartbeat
  on public.ai_feedback_jobs(heartbeat_at)
  where status = 'running';
