-- ═══════════════════════════════════════════════════════════
-- Migration 037: Subscription admin helpers
--
-- Three RPCs for managing subscriptions by email without losing usage
-- history. The data model already supports soft termination via
-- subscriptions.expires_at — these helpers just wrap the right SQL so
-- you don't have to remember UPSERT vs INSERT.
--
--   • admin_grant_subscription(email, expires_at)  — grant or re-grant
--   • admin_terminate_subscription(email)          — soft-terminate one
--   • admin_terminate_subscriptions(emails)        — soft-terminate many
--
-- "Soft" means the subscriptions row stays in place, just with
-- expires_at set to now(). Important properties:
--
--   • The user's original `subscriptions.created_at` survives, so you
--     can see how long they've been a subscriber across multiple
--     subscription cycles.
--   • Re-subscribing a previously-terminated user is just calling
--     admin_grant_subscription again — the function UPSERTs.
--   • ai_feedback_calls.user_id keeps pointing at the same auth user
--     (Supabase Auth uses email as the unique identifier, so the same
--     person signing in with the same Google account always lands on
--     the same UUID), so historical usage rows are inherently preserved
--     across termination/re-subscription cycles.
--
-- ─── Usage examples (paste into SQL Editor) ──────────────────────────
--
--   -- Grant a permanent subscription
--   select public.admin_grant_subscription('alice@example.com');
--
--   -- Grant for 30 days
--   select public.admin_grant_subscription('bob@example.com', now() + interval '30 days');
--
--   -- Terminate one user
--   select public.admin_terminate_subscription('alice@example.com');
--
--   -- Terminate several at once
--   select public.admin_terminate_subscriptions(array[
--     'alice@example.com',
--     'bob@example.com',
--     'carol@example.com'
--   ]);
--
--   -- Re-activate someone you terminated earlier (just grant again)
--   select public.admin_grant_subscription('alice@example.com');
-- ═══════════════════════════════════════════════════════════

-- ─── 1. admin_grant_subscription ─────────────────────────────────────
-- Grant or re-grant by email. Idempotent. If the user already has a
-- subscription row (active or expired), updates expires_at in place —
-- preserves created_at so subscription history stays intact. Returns a
-- JSON summary including `was_existing` so you can tell whether this
-- was a fresh grant or a re-activation.
create or replace function public.admin_grant_subscription(
  p_email text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_existing public.subscriptions%rowtype;
  v_row public.subscriptions%rowtype;
begin
  -- No in-function admin gate. Access control is the GRANT below: only
  -- the service_role can EXECUTE this function. The Supabase SQL Editor
  -- runs as `postgres` (superuser) and bypasses grants, so admins can
  -- still call this directly via paste-and-run. There is no path for an
  -- authenticated user to reach this function, even if their account is
  -- compromised — PostgREST rejects the call before any code runs.
  -- A future admin web UI must route through /api/admin/* using the
  -- service-role client.

  select id into v_user_id from public.profiles where email = p_email;
  if v_user_id is null then
    return jsonb_build_object(
      'ok', false,
      'error', format('No profile found for email %L. The user must sign in at least once before they can be subscribed.', p_email)
    );
  end if;

  select * into v_existing from public.subscriptions where user_id = v_user_id;

  insert into public.subscriptions (user_id, expires_at)
  values (v_user_id, p_expires_at)
  on conflict (user_id) do update
    set expires_at = excluded.expires_at
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'user_id', v_row.user_id,
    'email', p_email,
    'expires_at', v_row.expires_at,
    'created_at', v_row.created_at,
    'was_existing', v_existing.user_id is not null,
    'previous_expires_at', v_existing.expires_at
  );
end;
$$;

revoke all  on function public.admin_grant_subscription(text, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_grant_subscription(text, timestamptz) to service_role;

-- ─── 2. admin_terminate_subscription ─────────────────────────────────
-- Soft-terminate a single user by email. Sets expires_at = now() so the
-- subscription check in /api/ai-feedback rejects them on the next call.
-- Row stays in place; their `created_at` and any other historical
-- context survives intact.
create or replace function public.admin_terminate_subscription(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_row public.subscriptions%rowtype;
begin
  -- See admin_grant_subscription: access control is the GRANT, not an
  -- in-function gate. service_role + SQL Editor only.

  select id into v_user_id from public.profiles where email = p_email;
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'No profile with this email');
  end if;

  update public.subscriptions
    set expires_at = now()
    where user_id = v_user_id
    returning * into v_row;

  if v_row.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'User has no subscription row to terminate');
  end if;

  return jsonb_build_object(
    'ok', true,
    'user_id', v_row.user_id,
    'email', p_email,
    'terminated_at', v_row.expires_at,
    'created_at', v_row.created_at
  );
end;
$$;

revoke all  on function public.admin_terminate_subscription(text) from public, anon, authenticated;
grant execute on function public.admin_terminate_subscription(text) to service_role;

-- ─── 3. admin_terminate_subscriptions (bulk) ─────────────────────────
-- Soft-terminate many users in one call. Returns a summary jsonb with
-- per-email outcome arrays so you can see at a glance which ones
-- matched, which had no subscription, and which had no profile.
create or replace function public.admin_terminate_subscriptions(p_emails text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_terminated text[] := '{}';
  v_no_subscription text[] := '{}';
  v_no_profile text[] := '{}';
  v_email text;
  v_user_id uuid;
  v_updated_id uuid;
begin
  -- See admin_grant_subscription: access control is the GRANT, not an
  -- in-function gate. service_role + SQL Editor only.

  foreach v_email in array p_emails loop
    select id into v_user_id from public.profiles where email = v_email;
    if v_user_id is null then
      v_no_profile := array_append(v_no_profile, v_email);
      continue;
    end if;

    update public.subscriptions
      set expires_at = now()
      where user_id = v_user_id
      returning user_id into v_updated_id;

    if v_updated_id is null then
      v_no_subscription := array_append(v_no_subscription, v_email);
    else
      v_terminated := array_append(v_terminated, v_email);
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'terminated', v_terminated,
    'no_subscription', v_no_subscription,
    'no_profile', v_no_profile,
    'terminated_count', array_length(v_terminated, 1)
  );
end;
$$;

revoke all  on function public.admin_terminate_subscriptions(text[]) from public, anon, authenticated;
grant execute on function public.admin_terminate_subscriptions(text[]) to service_role;
