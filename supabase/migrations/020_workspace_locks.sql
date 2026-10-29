-- ═══════════════════════════════════════════════════════════
-- Migration 020: Single-user workspace locks
--
-- Only one user may actively work in a workspace at a time.
-- Lock is enforced server-side via RPC functions (SECURITY DEFINER)
-- so clients cannot bypass the lock through direct table manipulation.
-- ═══════════════════════════════════════════════════════════

-- ─── Table ───────────────────────────────────────────────────────────────────
create table public.workspace_locks (
  project_id uuid references public.projects(id) on delete cascade primary key,
  locked_by  uuid references public.profiles(id) on delete cascade not null,
  locked_at  timestamptz not null default now(),
  heartbeat  timestamptz not null default now()
);

alter table public.workspace_locks enable row level security;

-- Anyone in the project can SEE who holds the lock (needed for the UI).
create policy "Lock visible to project members"
  on public.workspace_locks for select
  using (
    exists (
      select 1 from public.project_contributors pc
      where pc.project_id = workspace_locks.project_id
        and pc.user_id = auth.uid()
    )
  );

-- No direct INSERT/UPDATE/DELETE — all mutations go through SECURITY DEFINER RPCs.
-- This prevents any client from faking a lock or releasing someone else's lock.

-- ─── RPC: acquire_workspace_lock ─────────────────────────────────────────────
-- Try to acquire the lock. Returns JSON with { acquired, locked_by_name, locked_by_avatar, locked_by_email, is_owner }.
-- If the workspace is already locked by another user whose heartbeat is recent (< 30s), acquisition fails.
-- Stale locks (heartbeat > 30s) are automatically replaced.
create or replace function public.acquire_workspace_lock(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_existing workspace_locks%rowtype;
  v_is_member boolean;
  v_holder_name text;
  v_holder_avatar text;
  v_holder_email text;
  v_caller_is_owner boolean;
begin
  -- Must be authenticated
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Must be a project member
  select exists(
    select 1 from project_contributors pc
    where pc.project_id = p_project_id and pc.user_id = v_uid
  ) into v_is_member;
  if not v_is_member then
    raise exception 'Not a member of this project';
  end if;

  -- Check if caller is the project owner
  select exists(
    select 1 from projects p
    where p.id = p_project_id and p.creator_id = v_uid
  ) into v_caller_is_owner;

  -- Check existing lock
  select * into v_existing
  from workspace_locks
  where workspace_locks.project_id = p_project_id
  for update;  -- row-level lock to prevent race conditions

  if v_existing.project_id is not null then
    -- Lock exists
    if v_existing.locked_by = v_uid then
      -- We already hold it — refresh heartbeat
      update workspace_locks
      set heartbeat = now()
      where workspace_locks.project_id = p_project_id;

      return jsonb_build_object('acquired', true, 'is_owner', v_caller_is_owner);
    end if;

    -- Someone else holds it — check if stale (> 30s since last heartbeat)
    if v_existing.heartbeat > now() - interval '30 seconds' then
      -- Active lock held by someone else — return lock holder info
      select p.display_name, p.avatar_url, p.email
      into v_holder_name, v_holder_avatar, v_holder_email
      from profiles p where p.id = v_existing.locked_by;

      return jsonb_build_object(
        'acquired', false,
        'locked_by', v_existing.locked_by,
        'locked_by_name', coalesce(v_holder_name, ''),
        'locked_by_avatar', coalesce(v_holder_avatar, ''),
        'locked_by_email', coalesce(v_holder_email, ''),
        'is_owner', v_caller_is_owner
      );
    end if;

    -- Stale lock — take over
    update workspace_locks
    set locked_by = v_uid, locked_at = now(), heartbeat = now()
    where workspace_locks.project_id = p_project_id;

    return jsonb_build_object('acquired', true, 'is_owner', v_caller_is_owner);
  end if;

  -- No lock exists — create one
  insert into workspace_locks (project_id, locked_by)
  values (p_project_id, v_uid);

  return jsonb_build_object('acquired', true, 'is_owner', v_caller_is_owner);
end;
$$;

-- ─── RPC: heartbeat_workspace_lock ───────────────────────────────────────────
-- Refresh the heartbeat timestamp. Only the lock holder can call this.
create or replace function public.heartbeat_workspace_lock(p_project_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  update workspace_locks
  set heartbeat = now()
  where project_id = p_project_id
    and locked_by = v_uid;
  -- If the update matched 0 rows, the caller doesn't hold the lock — silently ignore.
end;
$$;

-- ─── RPC: release_workspace_lock ─────────────────────────────────────────────
-- Release the lock. Only the current holder can release.
create or replace function public.release_workspace_lock(p_project_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  delete from workspace_locks
  where project_id = p_project_id
    and locked_by = v_uid;
end;
$$;

-- ─── RPC: takeover_workspace_lock ────────────────────────────────────────────
-- Owner-only: forcibly take over the lock from any current holder.
-- Returns { success: true, previous_holder: uuid } or raises an exception.
create or replace function public.takeover_workspace_lock(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_previous uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Must be the project owner
  select exists(
    select 1 from projects p
    where p.id = p_project_id and p.creator_id = v_uid
  ) into v_is_owner;

  if not v_is_owner then
    raise exception 'Only the workspace owner can take over';
  end if;

  -- Get current holder (if any)
  select locked_by into v_previous
  from workspace_locks
  where project_id = p_project_id
  for update;

  if v_previous is null then
    -- No lock — just create one
    insert into workspace_locks (project_id, locked_by)
    values (p_project_id, v_uid)
    on conflict (project_id)
    do update set locked_by = v_uid, locked_at = now(), heartbeat = now();
  else
    -- Replace the existing lock
    update workspace_locks
    set locked_by = v_uid, locked_at = now(), heartbeat = now()
    where project_id = p_project_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'previous_holder', coalesce(v_previous, v_uid)
  );
end;
$$;

-- ─── RPC: check_workspace_lock ───────────────────────────────────────────────
-- Check who holds the lock without modifying it. Returns null if no active lock.
-- Used by writing_boxes update guard.
create or replace function public.check_workspace_lock(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_existing workspace_locks%rowtype;
  v_is_member boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select exists(
    select 1 from project_contributors pc
    where pc.project_id = p_project_id and pc.user_id = v_uid
  ) into v_is_member;
  if not v_is_member then
    raise exception 'Not a member of this project';
  end if;

  select * into v_existing
  from workspace_locks
  where workspace_locks.project_id = p_project_id;

  if v_existing.project_id is null then
    return null;
  end if;

  -- Stale locks count as no lock
  if v_existing.heartbeat <= now() - interval '30 seconds' then
    return null;
  end if;

  return jsonb_build_object(
    'locked_by', v_existing.locked_by,
    'is_me', (v_existing.locked_by = v_uid)
  );
end;
$$;

-- ─── Table-level grants ──────────────────────────────────────────────────────
-- authenticated needs SELECT for the RLS policy; no INSERT/UPDATE/DELETE
-- (all mutations go through SECURITY DEFINER RPCs).
-- service_role gets full access (covered by base schema default privileges,
-- but stated explicitly for clarity).
grant select on public.workspace_locks to authenticated;
grant all on public.workspace_locks to service_role;

-- ─── Grant execute on RPCs to authenticated users ────────────────────────────
grant execute on function public.acquire_workspace_lock(uuid) to authenticated;
grant execute on function public.heartbeat_workspace_lock(uuid) to authenticated;
grant execute on function public.release_workspace_lock(uuid) to authenticated;
grant execute on function public.takeover_workspace_lock(uuid) to authenticated;
grant execute on function public.check_workspace_lock(uuid) to authenticated;
