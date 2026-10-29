-- ═══════════════════════════════════════════════════════════
-- Migration 032: AI Feedback "include task prompt" flag
--
-- Adds an opt-out `include_prompt` flag to ai_feedback_jobs. When true
-- (the default and historical behaviour), the Edge Function forwards the
-- originating task's prompt to Gemini as <task_prompt> reference context.
-- When false, the prompt is omitted — useful when the user wants the
-- review to judge the writing on its own, or when the user wrote a
-- response that intentionally diverges from the original prompt.
-- ═══════════════════════════════════════════════════════════

alter table public.ai_feedback_jobs
  add column if not exists include_prompt boolean not null default true;

-- No new GRANTs needed. The grants from migration 030 are table-level
-- (not column-scoped), so they automatically extend to any column added
-- later:
--   - authenticated: SELECT (gated by RLS to own rows)
--   - service_role:  ALL (used by /api/ai-feedback to INSERT and by the
--                    Edge Function to SELECT/UPDATE)
--   - postgres:      ALL
-- Realtime publication likewise covers all columns of an included table.
