-- ═══════════════════════════════════════════════════════════
-- Migration 022: Revert classes SELECT RLS
--
-- The previous version of this migration restricted classes
-- SELECT to creator + class_members, but this created a
-- circular RLS dependency: class_members SELECT policy uses
-- is_class_member_fn which queries class_members, and the
-- class_members → classes FK join triggers the classes policy,
-- which checks class_members again — causing 500 errors on
-- every query that touches class_members or classes.
--
-- Class metadata (name, description) is not sensitive.
-- Private data (members, tasks, workspaces) is already gated
-- by class_members and class_tasks RLS policies.
-- The client-side access gate on the class page prevents
-- non-members from seeing the full UI.
-- ═══════════════════════════════════════════════════════════

-- Drop the circular policy if it was applied
drop policy if exists "Class visible to creator and members" on public.classes;

-- Restore the original open SELECT policy
-- (idempotent — won't error if it already exists)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'classes'
      and policyname = 'Anyone can view classes'
  ) then
    execute 'create policy "Anyone can view classes" on public.classes for select using (true)';
  end if;
end $$;
