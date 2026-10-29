-- Migration 069: the AI prompts live in the database
--
-- The system prompts for AI feedback and chat are the product's own
-- know-how, so they are no longer in the repository. The server reads
-- them from this table with the service-role key (src/lib/ai-prompts.ts)
-- and keeps them five minutes, so an edit here applies within that time
-- without a deploy.
--
-- No one else can read it: RLS is on with no policies, and the default
-- grants to anon and authenticated are taken back (the service role
-- bypasses both). The prompts themselves are never in a migration; the
-- owner loads them from a private copy (see SETUP.md, "AI prompts").
--
-- Keys the app reads:
--   task1_chart_review, task1_chart_refine      Task 1 with a chart
--   task1_diagram_review, task1_diagram_refine  Task 1 with a process/map
--   task2_review, task2_refine, task2_format    Task 2, three rounds
--   chat_system, chat_summary                   Chat with Aieo AI

begin;

create table if not exists public.ai_prompts (
  key        text primary key,
  body       text not null check (length(btrim(body)) > 0),
  updated_at timestamptz not null default now()
);

alter table public.ai_prompts enable row level security;
revoke all on public.ai_prompts from anon, authenticated;

commit;
