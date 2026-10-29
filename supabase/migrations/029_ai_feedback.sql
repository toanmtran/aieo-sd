-- ═══════════════════════════════════════════════════════════
-- Migration 029: AI Feedback (subscriptions + usage tracking)
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- ───────────────────────────────────────
-- SUBSCRIPTIONS
-- One row per subscribed user. Inserted manually by admin via
-- service-role (or SQL editor) until a real billing flow exists.
-- ───────────────────────────────────────
create table if not exists public.subscriptions (
  user_id uuid references public.profiles(id) on delete cascade primary key,
  created_at timestamptz default now() not null,
  expires_at timestamptz default null
);

alter table public.subscriptions enable row level security;

-- Users can read their own subscription row (so the client can
-- decide whether to show the AI button). No write policies — only
-- the service role (server admin) can insert/update/delete.
create policy "Users can view own subscription"
  on public.subscriptions for select
  using (user_id = auth.uid());

-- Defence-in-depth: authenticated users get SELECT only at the table
-- level. Even if a future RLS policy is added by mistake, PostgREST
-- will reject any INSERT/UPDATE/DELETE before reaching RLS. Writes
-- must go through the service-role client in /api/ai-feedback.
grant select on table public.subscriptions to authenticated;
grant all    on table public.subscriptions to service_role;

-- ───────────────────────────────────────
-- AI FEEDBACK USAGE
-- One row per AI-feedback request. Used to enforce per-user rolling
-- rate limits (5/min, 30/hour, 50/day). Written by the API route
-- via the service-role client.
-- ───────────────────────────────────────
create table if not exists public.ai_feedback_usage (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  created_at timestamptz default now() not null
);

create index if not exists idx_ai_feedback_usage_user_time
  on public.ai_feedback_usage(user_id, created_at desc);

alter table public.ai_feedback_usage enable row level security;

-- Users can read their own usage rows (for a future "X requests left
-- today" UI). All writes go through service-role only.
create policy "Users can view own usage"
  on public.ai_feedback_usage for select
  using (user_id = auth.uid());

-- Defence-in-depth: authenticated users get SELECT only at the table
-- level. Writes must go through the service-role client.
grant select on table public.ai_feedback_usage to authenticated;
grant all    on table public.ai_feedback_usage to service_role;
