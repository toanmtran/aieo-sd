-- Migration 042: capture the actual upstream provider behind OpenRouter
--
-- `ai_provider` only records the gateway ('openrouter' / 'gemini'). When the
-- gateway is OpenRouter, the real model host is
-- chosen by OpenRouter at call time according to OPENROUTER_PROVIDER_ORDER
-- preference + availability. Without recording that choice, the admin stats
-- can't tell which upstream actually served each round, so we can't
-- diagnose why preference-list ordering doesn't translate to routing
-- ratios.
--
-- The column is nullable: historical rows have no value, gemini calls have
-- no upstream other than Google, and OpenRouter rounds that errored before
-- the first SSE chunk arrived also have no value.

alter table public.ai_feedback_calls
  add column if not exists upstream_provider text;

create index if not exists idx_ai_feedback_calls_upstream_provider_started
  on public.ai_feedback_calls(upstream_provider, started_at desc)
  where upstream_provider is not null;
