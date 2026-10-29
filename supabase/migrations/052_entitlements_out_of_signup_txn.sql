-- Migration 052: move new-account entitlements out of the signup transaction
--
-- 051 granted the starting subscription + credits from an AFTER INSERT
-- trigger on public.profiles. public.profiles is itself written by the
-- on_auth_user_created trigger, so those three extra writes (subscriptions,
-- profiles, credit_transactions) all landed inside the single transaction
-- GoTrue opens to create the auth user. That made signup the heaviest
-- write path in the app: five writes across four tables, two levels of
-- cascading triggers, all inside one HTTP request. When the database was
-- slow it blew the API gateway's timeout and new users saw
-- "upstream request timeout" on a half-created account.
--
-- The work itself is unchanged — it just runs after the session exists,
-- called from the OAuth callback. The function is idempotent and derives
-- the user from auth.uid(), so a caller can only ever provision itself,
-- calling it on every login is harmless, and an account whose first call
-- failed self-heals on the next sign-in.

create or replace function public.ensure_profile_entitlements()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_starting_credits constant bigint := 500;
  v_user_id  uuid := auth.uid();
  v_inserted int;
  v_credits  bigint;
  v_delta    bigint;
begin
  if v_user_id is null then
    return;
  end if;

  -- Permanent active subscription. A null expires_at is treated as active
  -- by the app's subscription checks.
  insert into public.subscriptions (user_id, expires_at)
  values (v_user_id, null)
  on conflict (user_id) do nothing;

  get diagnostics v_inserted = row_count;

  -- Inserting the subscription row is what marks an account as newly
  -- provisioned. If it was already there we are done — without this guard
  -- every login would re-grant credits to anyone who had spent below 500.
  if v_inserted = 0 then
    return;
  end if;

  select credits into v_credits
    from public.profiles
   where id = v_user_id
     for update;

  if not found then
    return;
  end if;

  -- New profiles normally insert with credits = 0. Top up only the
  -- difference so the ledger matches the actual balance change; a higher
  -- explicit balance is preserved.
  v_delta := v_starting_credits - coalesce(v_credits, 0);

  if v_delta > 0 then
    update public.profiles
       set credits = credits + v_delta
     where id = v_user_id;

    insert into public.credit_transactions (
      user_id, amount, type, status, notes
    ) values (
      v_user_id, v_delta, 'bonus', 'success', 'new-account-starting-credits-500'
    );
  end if;
end;
$$;

-- Retire the synchronous trigger from 051 and the function behind it.
drop trigger if exists on_profile_created_entitlements on public.profiles;
drop function if exists public.ensure_new_profile_entitlements();

revoke all on function public.ensure_profile_entitlements() from public, anon;
grant execute on function public.ensure_profile_entitlements()
  to authenticated, service_role, postgres;

-- Backfill: any account created while 051 was live already has its row,
-- and the ON CONFLICT makes this a no-op for them. Accounts that predate
-- 051 entirely are intentionally left alone — this grants nothing
-- retroactively, it only ensures the path exists going forward.
