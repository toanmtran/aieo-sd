-- ═══════════════════════════════════════════════════════════
-- Migration 023: Elevated users table for rate-limit bypass
--
-- Team members added here get higher task creation limits.
-- Managed via Supabase dashboard or admin tooling.
-- ═══════════════════════════════════════════════════════════

create table public.elevated_users (
  email text primary key,
  note  text default '',          -- e.g. "content team", "co-founder"
  created_at timestamptz default now() not null
);

alter table public.elevated_users enable row level security;

-- No client-side access — only service_role can read/write.
-- The API route uses createServiceRoleClient() to check membership.
grant select, insert, update, delete on public.elevated_users to service_role;

-- ── RPC: check if the calling user is elevated ──────────────────────────────
-- SECURITY DEFINER so it bypasses RLS. Returns boolean.
create or replace function public.is_elevated_user()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists(
    select 1 from elevated_users eu
    join auth.users au on au.email = eu.email
    where au.id = auth.uid()
  );
$$;

grant execute on function public.is_elevated_user() to authenticated;
