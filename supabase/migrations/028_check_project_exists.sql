-- Returns true if a project row exists with the given ID, ignoring RLS.
-- Used client-side to distinguish "deleted" from "no permission" when a
-- project fetch returns no rows.
CREATE OR REPLACE FUNCTION public.check_project_exists(proj_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM public.projects WHERE id = proj_id);
$$;

GRANT EXECUTE ON FUNCTION public.check_project_exists(UUID) TO anon;
GRANT EXECUTE ON FUNCTION public.check_project_exists(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_project_exists(UUID) TO service_role;
