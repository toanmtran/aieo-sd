-- Migration 047: allow 'venice' as ai_provider
--
-- Venice's direct endpoint replaces OpenRouter as the
-- default upstream for AI feedback (higher throughput; OpenRouter remains
-- as fallback when Venice errors). Expand the check constraints on
-- ai_feedback_jobs and ai_feedback_calls to accept 'venice', and flip
-- the column default so newly inserted rows that don't specify a provider
-- pick up Venice.

alter table public.ai_feedback_jobs
  drop constraint if exists ai_feedback_jobs_ai_provider_check;

alter table public.ai_feedback_jobs
  add constraint ai_feedback_jobs_ai_provider_check
  check (ai_provider in ('gemini', 'openrouter', 'venice'));

alter table public.ai_feedback_jobs
  alter column ai_provider set default 'venice';

alter table public.ai_feedback_calls
  drop constraint if exists ai_feedback_calls_ai_provider_check;

alter table public.ai_feedback_calls
  add constraint ai_feedback_calls_ai_provider_check
  check (ai_provider in ('gemini', 'openrouter', 'venice'));

alter table public.ai_feedback_calls
  alter column ai_provider set default 'venice';
