-- Migration 051: Auto-subscribe new accounts
--
-- New auth users become app users when public.handle_new_user() inserts a
-- public.profiles row. Put the entitlement logic on profiles INSERT rather
-- than only in handle_new_user() so every profile-creation path is covered:
-- OAuth/email signup via the auth trigger, a future fallback profile insert,
-- or a service-role-created account.
--
-- The trigger is idempotent in the important sense: it runs once per new
-- profile row, it never stacks duplicate subscription rows, and it tops the
-- starting balance up to 500 instead of blindly adding 500 on top of an
-- explicitly provided balance.

create or replace function public.ensure_new_profile_entitlements()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_starting_credits constant bigint := 500;
  v_credit_delta bigint;
begin
  -- Permanent active subscription. A null expires_at is treated as active by
  -- the app's subscription checks. The ON CONFLICT is defensive; the FK means
  -- a row should not already exist for a brand-new profile.
  insert into public.subscriptions (user_id, expires_at)
  values (new.id, null)
  on conflict (user_id) do nothing;

  -- New profiles normally insert with credits = 0. If a trusted service path
  -- provided a lower starting value, top up only the difference so the ledger
  -- matches the actual balance change. Higher explicit balances are preserved.
  v_credit_delta := v_starting_credits - coalesce(new.credits, 0);

  if v_credit_delta > 0 then
    update public.profiles
       set credits = credits + v_credit_delta
     where id = new.id;

    insert into public.credit_transactions (
      user_id, amount, type, status, notes
    ) values (
      new.id,
      v_credit_delta,
      'bonus',
      'success',
      'new-account-starting-credits-500'
    );
  end if;

  return new;
end;
$$;

revoke all on function public.ensure_new_profile_entitlements() from public, anon, authenticated;
grant execute on function public.ensure_new_profile_entitlements() to postgres, service_role, supabase_auth_admin, authenticated;

drop trigger if exists on_profile_created_entitlements on public.profiles;
create trigger on_profile_created_entitlements
  after insert on public.profiles
  for each row execute function public.ensure_new_profile_entitlements();