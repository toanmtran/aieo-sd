-- ═══════════════════════════════════════════════════════════
-- Migration 050: Admins can edit any task
--
-- Extends the read-only admin observer (migration 034) so that admins
-- can also UPDATE/DELETE any task and the associated version + tag rows,
-- as if they were the task's owner. Implemented as additional permissive
-- policies that stack alongside the existing creator-based policies via
-- OR (PostgreSQL's default combinator for permissive policies). Existing
-- policies are untouched — non-admins are unaffected.
--
-- System tasks (is_system = true) remain undeletable even by admins.
-- ═══════════════════════════════════════════════════════════

-- ─── tasks ────────────────────────────────────────────────────────────
drop policy if exists "Admins can update any task" on public.tasks;
create policy "Admins can update any task" on public.tasks
  for update using (public.is_app_admin());

drop policy if exists "Admins can delete any non-system task" on public.tasks;
create policy "Admins can delete any non-system task" on public.tasks
  for delete using (public.is_app_admin() and is_system = false);

-- ─── task_versions ────────────────────────────────────────────────────
-- Admin needs to write a new version row whenever they edit a task.
drop policy if exists "Admins can insert versions" on public.task_versions;
create policy "Admins can insert versions" on public.task_versions
  for insert with check (public.is_app_admin());

-- ─── task_tags ────────────────────────────────────────────────────────
-- The PUT /tasks/[id] flow rewrites the task_tags join rows on tag
-- changes (delete + insert). Admins need both.
drop policy if exists "Admins can add task tags" on public.task_tags;
create policy "Admins can add task tags" on public.task_tags
  for insert with check (public.is_app_admin());

drop policy if exists "Admins can remove task tags" on public.task_tags;
create policy "Admins can remove task tags" on public.task_tags
  for delete using (public.is_app_admin());

-- ─── task_contributions ───────────────────────────────────────────────
-- Admins viewing another user's task act as the owner: they can see all
-- contributions (not just their own) and accept/decline them.
drop policy if exists "Admins see all contributions" on public.task_contributions;
create policy "Admins see all contributions" on public.task_contributions
  for select using (public.is_app_admin());

drop policy if exists "Admins can review contributions" on public.task_contributions;
create policy "Admins can review contributions" on public.task_contributions
  for update using (public.is_app_admin());
