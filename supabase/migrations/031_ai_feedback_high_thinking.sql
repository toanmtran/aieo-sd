-- ═══════════════════════════════════════════════════════════
-- Migration 031: AI Feedback High Thinking flag
--
-- Adds an opt-in `high_thinking` flag to ai_feedback_jobs. When true, the
-- Edge Function runs a second refinement pass over the round-1 review:
-- the round-1 output is fed back into a refinement system prompt that
-- asks the model to fill gaps and tighten existing edits while preserving
-- the original markup syntax. The final round-2 markup is what the
-- client animates and persists.
-- ═══════════════════════════════════════════════════════════

alter table public.ai_feedback_jobs
  add column if not exists high_thinking boolean not null default false;

-- No new GRANTs needed. The grants from migration 030 are table-level (not
-- column-scoped), so they automatically extend to any column added later:
--   - authenticated: SELECT (gated by RLS to own rows)
--   - service_role:  ALL (used by /api/ai-feedback to INSERT and by the
--                    Edge Function to SELECT/UPDATE)
--   - postgres:      ALL
-- Realtime publication likewise covers all columns of an included table.
