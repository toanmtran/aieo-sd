-- ═══════════════════════════════════════════════════════════
-- Migration 021: Enforce workspace lock on writing_boxes mutations
--
-- Replaces the existing INSERT/UPDATE/DELETE policies on writing_boxes
-- to require that the caller holds the active workspace lock.
-- This prevents any client from editing boxes without the lock,
-- even if they bypass the UI (e.g. via direct API calls).
--
-- The SELECT policy is unchanged — all project members can still
-- read boxes regardless of lock status.
-- ═══════════════════════════════════════════════════════════

-- Helper: returns true if the caller holds the active (non-stale) lock for a project.
create or replace function public.caller_holds_workspace_lock(p_project_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists(
    select 1 from workspace_locks wl
    where wl.project_id = p_project_id
      and wl.locked_by = auth.uid()
      and wl.heartbeat > now() - interval '30 seconds'
  );
$$;

grant execute on function public.caller_holds_workspace_lock(uuid) to authenticated, service_role;

-- ─── Replace UPDATE policy ───────────────────────────────────────────────────
drop policy if exists "Members can update boxes" on public.writing_boxes;

create policy "Lock holder can update boxes" on public.writing_boxes for update using (
  exists (
    select 1 from public.projects p
    where p.id = project_id
      and (p.creator_id = auth.uid() or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      ))
  )
  and public.caller_holds_workspace_lock(project_id)
);

-- ─── Replace INSERT policy ───────────────────────────────────────────────────
drop policy if exists "Members can insert boxes" on public.writing_boxes;

create policy "Lock holder can insert boxes" on public.writing_boxes for insert with check (
  exists (
    select 1 from public.projects p
    where p.id = project_id
      and (p.creator_id = auth.uid() or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      ))
  )
  and public.caller_holds_workspace_lock(project_id)
);

-- ─── Replace DELETE policy ───────────────────────────────────────────────────
drop policy if exists "Members can delete boxes" on public.writing_boxes;

create policy "Lock holder can delete boxes" on public.writing_boxes for delete using (
  exists (
    select 1 from public.projects p
    where p.id = project_id
      and (p.creator_id = auth.uid() or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      ))
  )
  and public.caller_holds_workspace_lock(project_id)
);
