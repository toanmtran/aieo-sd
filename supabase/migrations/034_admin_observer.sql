-- ═══════════════════════════════════════════════════════════
-- Migration 034: Admin observer mode
--
-- Lets admins (profiles.is_admin = true) read any workspace WITHOUT
-- being treated as a member — no lock acquisition, no presence row,
-- no write privileges. Built around three pieces:
--
--   1. is_app_admin() helper — single source of truth, used by every
--      admin-bypass policy below. STABLE so the planner can fold it.
--
--   2. Admin-only SELECT policies on every workspace-adjacent table
--      (projects, project_contributors, writing_boxes, planning_boxes,
--      writing_box_remarks, comments, suggestions, workspace_locks,
--      ai_feedback_jobs). Existing member-based SELECT policies are
--      untouched — admin gets read access via an additional permissive
--      policy. Write policies are NOT modified, so admin still cannot
--      INSERT/UPDATE/DELETE through the user-bound client.
--
--   3. admin_peek_workspace_lock(uuid) — admins need to see who holds
--      the lock in the workspace they're observing. The existing
--      acquire/check RPCs throw 'Not a member', so this is a separate
--      read-only RPC gated on is_app_admin().
--
-- Plus: ai_feedback_calls.project_id_snapshot — so the admin user-
-- detail page can hyperlink each request to the workspace that made
-- it, even after the job/writing_box rows are deleted.
-- ═══════════════════════════════════════════════════════════

-- ─── 1. is_app_admin() helper ─────────────────────────────────────────
-- SECURITY DEFINER so it can read profiles.is_admin even when the
-- caller's RLS would otherwise restrict it. STABLE so PostgreSQL can
-- inline + cache the result within a single statement (cheap).
create or replace function public.is_app_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select is_admin from public.profiles where id = auth.uid()),
    false
  );
$$;

revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to authenticated, service_role;

-- ─── 2. Admin-bypass SELECT policies ──────────────────────────────────
-- Each policy has a unique name so it stacks ALONGSIDE the existing
-- member-based policy (PostgreSQL combines multiple permissive policies
-- with OR). For tables we don't already have a member-policy on, this
-- is the only policy.

-- projects
drop policy if exists "Admins can view any project" on public.projects;
create policy "Admins can view any project" on public.projects
  for select using (public.is_app_admin());

-- project_contributors — admin needs to see the contributor list
drop policy if exists "Admins can view any contributors" on public.project_contributors;
create policy "Admins can view any contributors" on public.project_contributors
  for select using (public.is_app_admin());

-- writing_boxes — the actual editor content
drop policy if exists "Admins can view any writing box" on public.writing_boxes;
create policy "Admins can view any writing box" on public.writing_boxes
  for select using (public.is_app_admin());

-- planning_boxes — plan side
drop policy if exists "Admins can view any plan box" on public.planning_boxes;
create policy "Admins can view any plan box" on public.planning_boxes
  for select using (public.is_app_admin());

-- writing_box_remarks
drop policy if exists "Admins can view any remark" on public.writing_box_remarks;
create policy "Admins can view any remark" on public.writing_box_remarks
  for select using (public.is_app_admin());

-- comments — inline comments on writing boxes
drop policy if exists "Admins can view any comment" on public.comments;
create policy "Admins can view any comment" on public.comments
  for select using (public.is_app_admin());

-- suggestions — track-changes marks
drop policy if exists "Admins can view any suggestion" on public.suggestions;
create policy "Admins can view any suggestion" on public.suggestions
  for select using (public.is_app_admin());

-- workspace_locks — admin needs to see who has the lock for the banner
drop policy if exists "Admins can view any lock" on public.workspace_locks;
create policy "Admins can view any lock" on public.workspace_locks
  for select using (public.is_app_admin());

-- ai_feedback_jobs — useful when an admin watches a job in flight
drop policy if exists "Admins can view any ai job" on public.ai_feedback_jobs;
create policy "Admins can view any ai job" on public.ai_feedback_jobs
  for select using (public.is_app_admin());

-- ─── 3. admin_peek_workspace_lock(project_id) ────────────────────────
-- Read-only counterpart to acquire_workspace_lock for admins. Returns
-- the same shape `{ holder, locked_by, locked_by_name, locked_by_avatar,
-- locked_by_email }` so the client can render the banner uniformly.
-- Returns nulls when the workspace is unlocked or the lock is stale.
create or replace function public.admin_peek_workspace_lock(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.workspace_locks%rowtype;
  v_holder_name text;
  v_holder_avatar text;
  v_holder_email text;
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden';
  end if;

  select * into v_existing
  from public.workspace_locks
  where project_id = p_project_id;

  if v_existing.project_id is null
     or v_existing.heartbeat <= now() - interval '30 seconds' then
    return jsonb_build_object('locked', false);
  end if;

  select p.display_name, p.avatar_url, p.email
    into v_holder_name, v_holder_avatar, v_holder_email
  from public.profiles p
  where p.id = v_existing.locked_by;

  return jsonb_build_object(
    'locked', true,
    'locked_by', v_existing.locked_by,
    'locked_by_name', coalesce(v_holder_name, ''),
    'locked_by_avatar', coalesce(v_holder_avatar, ''),
    'locked_by_email', coalesce(v_holder_email, '')
  );
end;
$$;

revoke all on function public.admin_peek_workspace_lock(uuid) from public, anon;
grant execute on function public.admin_peek_workspace_lock(uuid) to authenticated, service_role;

-- ─── 4. ai_feedback_calls.project_id_snapshot ────────────────────────
-- So the admin user-detail page can hyperlink each call to the workspace
-- that triggered it, even if the job/writing_box rows are later cleaned
-- up. Edge function fills this on insert (lookup it already does for
-- the system-prompt selection).
alter table public.ai_feedback_calls
  add column if not exists project_id_snapshot uuid;

create index if not exists idx_calls_project_started
  on public.ai_feedback_calls(project_id_snapshot, started_at desc);
