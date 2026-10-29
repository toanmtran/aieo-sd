-- ═══════════════════════════════════════════════════════════════════
-- Migration 015: Fix missing grants and broken policies
--
-- 1. Grant EXECUTE on get_project_members to authenticated role.
--    Without this PostgREST returns 400 on every workspace load.
--
-- 2. Fix suggestion_requests SELECT policy — the original policy
--    nested projects → project_contributors which can recurse.
--    Rewrite it using is_project_owner_fn (SECURITY DEFINER) to
--    match the same pattern used everywhere else.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Grant execute on workspace RPCs ──────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.get_project_members(uuid)    TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_project_owner_fn(uuid)    TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_class_member_fn(uuid)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_project_updated_at()  TO authenticated;

-- ── 2. Fix suggestion_requests SELECT policy ────────────────────────────────
DROP POLICY IF EXISTS "Members can view suggestions" ON public.suggestion_requests;

-- Use is_project_owner_fn (SECURITY DEFINER) for the owner check so the
-- subquery on projects does not re-trigger the projects RLS policy, which
-- itself queries project_contributors — avoiding any circular evaluation.
CREATE POLICY "Members can view suggestions" ON public.suggestion_requests FOR SELECT USING (
  is_project_owner_fn(project_id)
  OR contributor_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.project_contributors pc
    WHERE pc.project_id = suggestion_requests.project_id
      AND pc.user_id = auth.uid()
  )
);
