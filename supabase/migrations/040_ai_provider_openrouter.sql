-- Migration 040: AI feedback provider selection
--
-- OpenRouter is the default provider for subscribed users. Admins can run
-- AI feedback through the existing Google AI Studio key-rotation path for
-- testing. Persist the choice on jobs and calls so telemetry remains
-- readable after the provider mix changes.

alter table public.ai_feedback_jobs
  add column if not exists ai_provider text not null default 'gemini';

alter table public.ai_feedback_jobs
  drop constraint if exists ai_feedback_jobs_ai_provider_check;

alter table public.ai_feedback_jobs
  add constraint ai_feedback_jobs_ai_provider_check
  check (ai_provider in ('gemini', 'openrouter'));

alter table public.ai_feedback_jobs
  alter column ai_provider set default 'openrouter';

alter table public.ai_feedback_calls
  add column if not exists ai_provider text not null default 'gemini';

alter table public.ai_feedback_calls
  drop constraint if exists ai_feedback_calls_ai_provider_check;

alter table public.ai_feedback_calls
  add constraint ai_feedback_calls_ai_provider_check
  check (ai_provider in ('gemini', 'openrouter'));

alter table public.ai_feedback_calls
  alter column ai_provider set default 'openrouter';

create index if not exists idx_ai_feedback_calls_provider_started
  on public.ai_feedback_calls(ai_provider, started_at desc);
