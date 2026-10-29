-- Migration 041: Credit-based billing for AI feedback
--
-- Subscribed users spend "credits" when they run AI feedback. The private
-- server configuration sets the conversion from provider cost; the worker
-- computes the deduction from user-incurred (chargeable) tokens and
-- rounds up to the next whole credit. The pre-flight check in /api/ai-feedback
-- requires a minimum balance per task type so a user can't kick off a long
-- job they obviously can't pay for; if the actual cost still exceeds their
-- balance we accept a small negative balance rather than killing the job
-- mid-stream (rare in practice).

-- ── profiles.credits ────────────────────────────────────────────────────
-- Signed BIGINT so the balance can briefly go negative when actual cost
-- exceeds the pre-flight reserve. Service-role writes only; users may
-- read it (via the existing "Profiles viewable by everyone" SELECT
-- policy) but the column-level REVOKE below blocks self-update via
-- the existing "Users can update own profile" RLS policy. Without
-- that REVOKE, any authenticated user could PATCH their own
-- profiles row and award themselves arbitrary credits.
alter table public.profiles
  add column if not exists credits bigint not null default 0;

revoke insert (credits) on public.profiles from authenticated;
revoke update (credits) on public.profiles from authenticated;
revoke insert (credits) on public.profiles from anon;
revoke update (credits) on public.profiles from anon;
grant  select (credits) on public.profiles to authenticated;
grant  select (credits) on public.profiles to anon;

-- Realtime: the workspace's credit-balance pill listens for UPDATE
-- events on profiles filtered by the signed-in user's id. Without this
-- ALTER, the channel subscribes silently and never fires.
do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname  = 'supabase_realtime'
       and schemaname = 'public'
       and tablename  = 'profiles'
  ) then
    execute 'alter publication supabase_realtime add table public.profiles';
  end if;
end $$;

-- ── credit_transactions ────────────────────────────────────────────────
-- Every change to profiles.credits writes one row here. Use the
-- public.adjust_credits() helper below (or its wrappers) to keep balance
-- and ledger in lockstep — direct UPDATEs on profiles.credits are still
-- allowed for migrations / admin scripts but bypass the ledger.
create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  -- Optional job linkage. For usage rows this points at the originating
  -- ai_feedback_jobs row so the "AI Usage" page can deep-link back to
  -- the workspace. Null for top-ups, bonuses, manual adjustments.
  job_id uuid references public.ai_feedback_jobs(id) on delete set null,
  -- Signed: negative for usage/refund-debit, positive for top-up/bonus.
  amount bigint not null,
  type text not null check (type in ('usage', 'topup', 'bonus', 'adjustment', 'refund')),
  status text not null default 'success' check (status in ('success', 'error')),
  -- Snapshot of the chargeable tokens that produced this charge. Mirrors
  -- the "user-incurred" column on ai_feedback_calls. App-incurred figures
  -- are also stashed for visibility on the AI Usage page (rounds that
  -- consumed tokens but were not billed).
  user_incurred_input  integer not null default 0,
  user_incurred_output integer not null default 0,
  app_incurred_input   integer not null default 0,
  app_incurred_output  integer not null default 0,
  -- Free-text reason, e.g. "manual admin top-up" or "5000 initial bonus".
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_credit_transactions_user_time
  on public.credit_transactions(user_id, created_at desc);

create index if not exists idx_credit_transactions_job
  on public.credit_transactions(job_id)
  where job_id is not null;

-- ── credits_used / credits_remaining on the job row ────────────────────
-- Snapshot the credit numbers on the job row itself so the workspace
-- client can read them via the same Realtime channel it already uses for
-- progress and can pop the bottom-right toast without an extra request.
alter table public.ai_feedback_jobs
  add column if not exists credits_used bigint,
  add column if not exists credits_remaining bigint;

-- ── RPC: adjust_credits ────────────────────────────────────────────────
-- Single source of truth for "change a user's balance + write the ledger
-- row". Returns the new balance. Atomic via the UPDATE...RETURNING.
-- service_role-only — callers must hold the role to invoke.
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
  if p_type not in ('usage', 'topup', 'bonus', 'adjustment', 'refund') then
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

-- ── RLS on credit_transactions ─────────────────────────────────────────
-- Owner can read their own rows; service_role bypasses RLS for inserts
-- (worker, top-up script). No one can update or delete via RLS — the
-- ledger is append-only.
alter table public.credit_transactions enable row level security;

drop policy if exists "Users can view own credit transactions" on public.credit_transactions;
create policy "Users can view own credit transactions"
  on public.credit_transactions
  for select
  using (user_id = auth.uid());

grant select on public.credit_transactions to authenticated;
grant all    on public.credit_transactions to service_role;
grant all    on public.credit_transactions to postgres;

-- ── Backfill: +5000 credits to current subscribers ─────────────────────
-- One-off bonus seeded with this migration. Subscribers added AFTER this
-- migration runs do not receive the bonus automatically — use the
-- top-up script. Wrapped in a DO block so the migration is idempotent
-- when re-run on the same DB: a marker row in credit_transactions with
-- a canonical notes string lets us short-circuit.
do $$
declare
  v_already_done int;
begin
  select count(*) into v_already_done
    from public.credit_transactions
   where notes = 'initial-subscriber-bonus-2026-05-13';

  if v_already_done = 0 then
    insert into public.credit_transactions (
      user_id, amount, type, status, notes
    )
    select s.user_id, 5000, 'bonus', 'success',
           'initial-subscriber-bonus-2026-05-13'
      from public.subscriptions s
      join public.profiles p on p.id = s.user_id;

    update public.profiles
       set credits = credits + 5000
     where id in (select user_id from public.subscriptions);
  end if;
end $$;
