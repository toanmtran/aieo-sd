-- ═══════════════════════════════════════════════════════════
-- Migration 046: AI Chat ("Chat with Aieo AI")
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════
--
-- Adds a per-writing-box conversational assistant. A user can open one or
-- more chat conversations against a writing box and ask Aieo AI to clarify
-- the tracked changes, comments, and overall remark on that box.
--
-- Conversations are PERSONAL: each row is owned by the user who created it
-- (chat_conversations.user_id). A collaborator opening the same box sees
-- only their own conversations. RLS enforces this on every operation; the
-- box-membership check is layered on top so a user can only start a chat
-- on a box that belongs to a project they are a member of.
--
-- Billing reuses the credit ledger from migration 041 (profiles.credits +
-- credit_transactions + adjust_credits()). Private server settings convert
-- provider cost to credits; the worker rounds up to a whole credit.
--
-- SAFE TO RE-RUN. `create table if not exists` does NOT add new columns to
-- a table that already exists, so each table is followed by
-- `alter table ... add column if not exists` to backfill columns added in
-- later iterations. The trigger is dropped before being recreated.

-- ───────────────────────────────────────
-- CHAT CONVERSATIONS
-- One row per conversation thread. base_context / base_context_hash hold
-- the most recent snapshot of the "base information" (task prompt + essay
-- markup + comments + overall remark + word counts) the assistant was
-- given. The hash lets the API cheaply detect whether the writing box
-- changed since the last turn so it can re-snapshot the context.
-- ───────────────────────────────────────
-- A conversation is capped at 30 turns (see /api/chat). When the windowed
-- history outgrows the model's token budget, the oldest messages beyond
-- the window are folded into `summary` — a rolling plain-text recap — and
-- `summarized_message_count` records how many of the conversation's
-- messages (oldest-first) the recap already covers, so the recap is only
-- ever extended, never rebuilt from scratch.
create table if not exists public.chat_conversations (
  id uuid default uuid_generate_v4() primary key,
  writing_box_id uuid references public.writing_boxes(id) on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  title text not null default 'New conversation',
  base_context text,
  base_context_hash text,
  summary text,
  summarized_message_count integer not null default 0,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

-- Backfill columns added after the first iteration onto an existing table.
alter table public.chat_conversations
  add column if not exists base_context text,
  add column if not exists base_context_hash text,
  add column if not exists summary text,
  add column if not exists summarized_message_count integer not null default 0;

create index if not exists idx_chat_conversations_box_user
  on public.chat_conversations(writing_box_id, user_id, updated_at desc);

alter table public.chat_conversations enable row level security;

-- A user may see / create / rename / delete only their OWN conversations,
-- and only on a writing box in a project they belong to.
drop policy if exists "Users view own chat conversations" on public.chat_conversations;
create policy "Users view own chat conversations"
  on public.chat_conversations for select
  using (user_id = auth.uid());

drop policy if exists "Users create own chat conversations" on public.chat_conversations;
create policy "Users create own chat conversations"
  on public.chat_conversations for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.writing_boxes wb
      join public.projects p on p.id = wb.project_id
      where wb.id = writing_box_id
      and (
        p.creator_id = auth.uid()
        or exists (
          select 1 from public.project_contributors pc
          where pc.project_id = p.id and pc.user_id = auth.uid()
        )
      )
    )
  );

drop policy if exists "Users update own chat conversations" on public.chat_conversations;
create policy "Users update own chat conversations"
  on public.chat_conversations for update
  using (user_id = auth.uid());

drop policy if exists "Users delete own chat conversations" on public.chat_conversations;
create policy "Users delete own chat conversations"
  on public.chat_conversations for delete
  using (user_id = auth.uid());

grant select, insert, update, delete on table public.chat_conversations to authenticated;
grant all on table public.chat_conversations to service_role;

drop trigger if exists chat_conversations_updated_at on public.chat_conversations;
create trigger chat_conversations_updated_at before update on public.chat_conversations
  for each row execute function update_updated_at();

-- ───────────────────────────────────────
-- CHAT MESSAGES
-- One row per message. Full history is kept forever — the API windows the
-- history it sends to the model, but the UI always shows everything.
--   status: 'complete'  — assistant finished normally (or a user message)
--           'partial'   — assistant stream was cut after some content
--           'error'     — assistant call failed before any content (free)
-- client_disconnected is set on the assistant row when the browser closed
-- mid-stream: the reply is still finished and billed server-side, and the
-- UI draws a "connection lost" divider after that message.
-- Token columns snapshot the OpenRouter usage for this single message
-- (including any conversation-summary call folded into the same turn) so
-- the AI-usage views and the per-message credit figure stay auditable.
-- All writes go through the service-role client in /api/chat.
-- ───────────────────────────────────────
-- `tags` holds the tracked changes / comments the student attached to a
-- user message (the workspace lets them click edits into the composer).
-- Each element is { kind: 'add'|'del'|'comment', content, quote? }. The
-- message's `content` stays the TYPED question only — the UI shows the
-- question in the bubble and the tags as chips above it; the model
-- payload reconstructs "question + numbered edit list" from the two.
-- Empty array for assistant messages and tag-less user messages.
create table if not exists public.chat_messages (
  id uuid default uuid_generate_v4() primary key,
  conversation_id uuid references public.chat_conversations(id) on delete cascade not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  tags jsonb not null default '[]'::jsonb,
  status text not null default 'complete' check (status in ('complete', 'partial', 'error')),
  client_disconnected boolean not null default false,
  input_tokens integer not null default 0,
  cached_input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  credits_charged bigint not null default 0,
  -- The OpenRouter upstream provider that served this
  -- assistant reply — diagnostics for tracing a bad generation to a host.
  upstream_provider text,
  created_at timestamptz default now() not null
);

-- Backfill columns added after the first iteration onto an existing table.
alter table public.chat_messages
  add column if not exists tags jsonb not null default '[]'::jsonb,
  add column if not exists client_disconnected boolean not null default false,
  add column if not exists upstream_provider text;

create index if not exists idx_chat_messages_conversation
  on public.chat_messages(conversation_id, created_at);

alter table public.chat_messages enable row level security;

-- Owner (via the parent conversation) can read their messages. No write
-- policies — inserts/updates flow through the service-role client only.
drop policy if exists "Users view own chat messages" on public.chat_messages;
create policy "Users view own chat messages"
  on public.chat_messages for select
  using (
    exists (
      select 1 from public.chat_conversations c
      where c.id = chat_messages.conversation_id
      and c.user_id = auth.uid()
    )
  );

grant select on table public.chat_messages to authenticated;
grant all on table public.chat_messages to service_role;

-- ───────────────────────────────────────
-- CHAT USAGE
-- One row per send. Used to enforce per-user rolling rate limits on the
-- chat endpoint (mirrors ai_feedback_usage). Written by /api/chat via the
-- service-role client BEFORE the provider call so a failed/aborted send
-- still counts against the quota.
-- ───────────────────────────────────────
create table if not exists public.chat_usage (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  created_at timestamptz default now() not null
);

create index if not exists idx_chat_usage_user_time
  on public.chat_usage(user_id, created_at desc);

alter table public.chat_usage enable row level security;

drop policy if exists "Users view own chat usage" on public.chat_usage;
create policy "Users view own chat usage"
  on public.chat_usage for select
  using (user_id = auth.uid());

grant select on table public.chat_usage to authenticated;
grant all on table public.chat_usage to service_role;

-- ───────────────────────────────────────
-- credit_transactions.type — allow 'chat_usage'
-- Migration 041 constrained type to a fixed set. Chat deductions are a new
-- kind of usage; widen the check so the ledger can distinguish AI-feedback
-- spend ('usage') from chat spend ('chat_usage').
-- ───────────────────────────────────────
alter table public.credit_transactions
  drop constraint if exists credit_transactions_type_check;
alter table public.credit_transactions
  add constraint credit_transactions_type_check
  check (type in ('usage', 'chat_usage', 'topup', 'bonus', 'adjustment', 'refund'));

-- adjust_credits() (migration 041) hard-codes the same allow-list in a
-- guard clause. Re-create it with 'chat_usage' added so the chat worker
-- can record its deductions. Body is otherwise identical to migration 041.
create or replace function public.adjust_credits(
  p_user_id  uuid,
  p_amount   bigint,
  p_type     text,
  p_job_id   uuid    default null,
  p_user_in  integer default 0,
  p_user_out integer default 0,
  p_app_in   integer default 0,
  p_app_out  integer default 0,
  p_status   text    default 'success',
  p_notes    text    default null
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_balance bigint;
begin
  if p_type not in ('usage', 'chat_usage', 'topup', 'bonus', 'adjustment', 'refund') then
    raise exception 'adjust_credits: invalid type %', p_type;
  end if;

  update public.profiles
     set credits = credits + p_amount
   where id = p_user_id
  returning credits into v_new_balance;

  if not found then
    raise exception 'adjust_credits: user % not found', p_user_id;
  end if;

  insert into public.credit_transactions (
    user_id, job_id, amount, type, status,
    user_incurred_input, user_incurred_output,
    app_incurred_input,  app_incurred_output,
    notes
  ) values (
    p_user_id, p_job_id, p_amount, p_type, p_status,
    p_user_in, p_user_out,
    p_app_in,  p_app_out,
    p_notes
  );

  return v_new_balance;
end;
$$;

revoke all on function public.adjust_credits(uuid, bigint, text, uuid, integer, integer, integer, integer, text, text) from public;
grant execute on function public.adjust_credits(uuid, bigint, text, uuid, integer, integer, integer, integer, text, text) to service_role;
