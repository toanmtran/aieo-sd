-- Migration 054: drop the class feature
--
-- Classes (teachers, co-teachers, students, assigned tasks) were hidden
-- from the UI long ago, and their pages and API routes now live in
-- archive/class-feature/. This removes the database side so the schema
-- matches the app:
--   - the projects SELECT policy that let class teachers read class work (014)
--   - projects.class_id, together with its FK and index (schema.sql)
--   - class_tasks, class_members, classes, and their policies
--   - is_class_member_fn(), which only the class_members policy used (011)
--
-- DESTRUCTIVE: every row in the three class tables is deleted. Projects
-- themselves are untouched; only their unused class link is dropped.
--
-- Deploy the app BEFORE running this. Older builds of /api/projects still
-- write projects.class_id, so they would fail to create workspaces once
-- the column is gone.
--
-- The on_writing_box_update trigger that 011 also added is not
-- class-specific (it keeps projects.updated_at current) and stays.

begin;

drop policy if exists "Class teachers can view class projects" on public.projects;

alter table public.projects drop column if exists class_id;

drop table if exists public.class_tasks;
drop table if exists public.class_members;
drop table if exists public.classes;

drop function if exists public.is_class_member_fn(uuid);

commit;
