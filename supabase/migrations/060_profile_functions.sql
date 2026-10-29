-- Migration 060: profile lookups that don't need the profiles table open
--
-- Step one of locking down profiles (061 is step two). Today anyone can read
-- every profile's email, credits and is_admin, and the app relies on that in
-- two places it legitimately needs them:
--
--   get_my_profile()       the caller's own profile: email, admin flag and
--                          credit balance as well as name and avatar. Used by
--                          the sign-in provider and the workspace's balance.
--   find_user_by_email(e)  who has exactly this email (trimmed, any case), for
--                          inviting a contributor. Exact match only: the old
--                          invite search matched any part of an email, which
--                          listed other users' addresses to anyone signed in.
--
-- Additive only. Run it, deploy the app build that uses these functions,
-- then run 061.

create or replace function public.get_my_profile()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'email', p.email,
    'display_name', p.display_name,
    'avatar_url', p.avatar_url,
    'created_at', p.created_at,
    'is_admin', p.is_admin,
    'credits', p.credits
  )
  from public.profiles p
  where p.id = auth.uid();
$$;

create or replace function public.find_user_by_email(p_email text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'email', p.email,
    'display_name', p.display_name,
    'avatar_url', p.avatar_url
  )
  from public.profiles p
  where auth.uid() is not null
    and lower(p.email) = lower(trim(p_email))
  limit 1;
$$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

revoke all on function public.find_user_by_email(text) from public, anon;
grant execute on function public.find_user_by_email(text) to authenticated;
