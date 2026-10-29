-- Allow class teachers to view all writing projects that belong to their class.
-- Previously teachers could only see projects they were explicitly added to via
-- project_contributors. When a student creates a workspace from the task page
-- (instead of the class page) class_id is null and teachers are never added as
-- contributors, making the project invisible to everyone on the class page.
--
-- This policy lets any class teacher (creator or class_members role='teacher')
-- read projects where class_id matches their class.

create policy "Class teachers can view class projects"
  on public.projects for select
  using (
    class_id is not null
    and exists (
      select 1 from public.class_members
      where class_members.class_id = projects.class_id
        and class_members.user_id  = auth.uid()
        and class_members.role     = 'teacher'
    )
  );

-- ── GRANTS ───────────────────────────────────────────────────────────────────
-- The policy above subqueries public.class_members inside a projects SELECT
-- policy. For the subquery to execute, the authenticated role needs object-level
-- SELECT on both tables (RLS filters rows; object-level grants allow the query
-- to reach the table at all). anon is included on projects so that future
-- public-read policies don't silently fail; class_members is restricted to
-- authenticated only since anonymous users have no business reading class data.
grant select on table public.projects      to anon, authenticated;
grant select on table public.class_members to authenticated;
