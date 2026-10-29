-- ═══════════════════════════════════════════════════════════
-- Migration 003: Fix infinite RLS recursion
--
-- Root cause: the project_contributors SELECT policy introduced in
-- migration 002 queries the `projects` table. But the `projects`
-- SELECT policy already queries `project_contributors`. This creates
-- an infinite loop that makes ALL project/box fetches fail.
--
-- Fix: use a SECURITY DEFINER helper function so the inner check on
-- `projects` bypasses RLS (no loop), and expose a get_project_members
-- RPC so the workspace UI can load all members without a recursive query.
-- ═══════════════════════════════════════════════════════════

-- ── 1. Helper: is the current user the owner of a given project? ──────────────
--    SECURITY DEFINER → queries projects without RLS → no recursion.
CREATE OR REPLACE FUNCTION public.is_project_owner_fn(proj_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects
    WHERE id = proj_id AND creator_id = auth.uid()
  )
$$;

-- ── 2. Fix project_contributors SELECT policy (non-recursive) ─────────────────
DROP POLICY IF EXISTS "Contributors viewable by members" ON public.project_contributors;

-- Each user sees their own row; project owners see all rows for their projects.
-- is_project_owner_fn is SECURITY DEFINER so it does NOT re-trigger this policy.
CREATE POLICY "Contributors viewable by members" ON public.project_contributors FOR SELECT USING (
  user_id = auth.uid()
  OR is_project_owner_fn(project_id)
);

-- ── 3. RPC: get all members of a project (owner + contributors) ───────────────
--    Called from the workspace/dashboard instead of a direct table select,
--    because only the OWNER needs to see all rows and this function handles
--    the auth check internally without triggering RLS recursion.
CREATE OR REPLACE FUNCTION public.get_project_members(proj_id uuid)
RETURNS TABLE(
  user_id   uuid,
  role      text,
  display_name text,
  email     text,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Gate: caller must be a member or owner
  IF NOT EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = proj_id
      AND (
        p.creator_id = auth.uid()
        OR EXISTS (
          SELECT 1 FROM public.project_contributors pc
          WHERE pc.project_id = proj_id AND pc.user_id = auth.uid()
        )
      )
  ) THEN
    RETURN; -- empty result for non-members
  END IF;

  -- Return the project owner first
  RETURN QUERY
    SELECT
      p.creator_id       AS user_id,
      'owner'::text      AS role,
      pr.display_name,
      pr.email,
      pr.avatar_url
    FROM public.projects p
    JOIN public.profiles pr ON pr.id = p.creator_id
    WHERE p.id = proj_id;

  -- Return all contributors
  RETURN QUERY
    SELECT
      pc.user_id,
      pc.role::text,
      pr.display_name,
      pr.email,
      pr.avatar_url
    FROM public.project_contributors pc
    JOIN public.profiles pr ON pr.id = pc.user_id
    WHERE pc.project_id = proj_id;
END;
$$;
