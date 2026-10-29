-- ═══════════════════════════════════════════════════════════
-- Migration 049: Admins are implicitly elevated users
--
-- Updates is_elevated_user() so it returns true for any user
-- whose profile has is_admin = true, in addition to the
-- explicit elevated_users allowlist from migration 023.
-- Keeps a single RPC as the source of truth so the API route
-- doesn't need to branch.
-- ═══════════════════════════════════════════════════════════

create or replace function public.is_elevated_user()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    public.is_app_admin()
    or exists(
      select 1 from elevated_users eu
      join auth.users au on au.email = eu.email
      where au.id = auth.uid()
    );
$$;

revoke all on function public.is_elevated_user() from public;
grant execute on function public.is_elevated_user() to authenticated, service_role;
