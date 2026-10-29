-- ═══════════════════════════════════════════════════════════
-- Migration 030: AI Feedback Jobs (async background processing)
--
-- The Vercel Hobby tier caps function duration at 60s, but a Task 1 review
-- with thinkingLevel=HIGH can take 2-4 minutes. We solve this by handing
-- the long-running Gemini call off to a Supabase Edge Function, which is
-- not subject to Vercel's timeout. This table records each job's state so
-- the client can subscribe to realtime updates and pick up the result
-- when it lands.
-- ═══════════════════════════════════════════════════════════

create table if not exists public.ai_feedback_jobs (
  id              uuid primary key default uuid_generate_v4(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  writing_box_id  uuid not null references public.writing_boxes(id) on delete cascade,
  status          text not null default 'pending'
                    check (status in ('pending','running','done','error','aborted')),
  -- Inputs
  accepted_text   text not null,
  -- Outputs (populated when status = 'done')
  review_text     text,         -- raw AI markup (kept for debugging only)
  result_html     text,         -- editor-ready rendered HTML
  error_message   text,         -- populated when status = 'error'
  -- Timestamps
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  completed_at    timestamptz
);

create index if not exists idx_ai_feedback_jobs_user_time
  on public.ai_feedback_jobs(user_id, created_at desc);
create index if not exists idx_ai_feedback_jobs_box_time
  on public.ai_feedback_jobs(writing_box_id, created_at desc);

alter table public.ai_feedback_jobs enable row level security;

-- ─── RLS policies ─────────────────────────────────────────────────────
-- Users can read their own jobs (so the client can poll the row and
-- receive Realtime UPDATE events when the Edge Function flips status).
create policy "Users can view own ai feedback jobs"
  on public.ai_feedback_jobs for select
  using (user_id = auth.uid());

-- ─── Table grants ─────────────────────────────────────────────────────
-- Defence-in-depth: by granting ONLY `select` to authenticated, we
-- ensure that even if a future RLS policy is mistakenly added that
-- permits writes by user, PostgREST will reject INSERT/UPDATE/DELETE
-- before reaching RLS. All writes must go through service_role:
--   - /api/ai-feedback        → INSERT new job rows
--   - /api/ai-feedback/abort  → UPDATE status to 'aborted'
--   - Edge Function ai-feedback → UPDATE status/result_html/error_message
-- The `anon` role intentionally has no grants — AI feedback requires
-- an authenticated session and a subscription record.
grant select               on table public.ai_feedback_jobs to authenticated;
grant all                  on table public.ai_feedback_jobs to service_role;
-- Supabase's `postgres` superuser owns migrations + handles cascading
-- deletes from referenced tables (profiles, writing_boxes). It already
-- has full access by default, but make it explicit for clarity.
grant all                  on table public.ai_feedback_jobs to postgres;

-- ─── Realtime publication ─────────────────────────────────────────────
-- Add the table to the Realtime publication so authenticated clients
-- can subscribe to UPDATE events filtered by their job_id. Realtime
-- enforces the same RLS policy above on each delivered event, so users
-- can only receive updates for their own job rows.
alter publication supabase_realtime add table public.ai_feedback_jobs;
