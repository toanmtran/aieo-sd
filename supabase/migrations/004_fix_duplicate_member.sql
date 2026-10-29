-- Migration 004: fix get_project_members returning owner twice
-- when the owner also has a row in project_contributors.

CREATE OR REPLACE FUNCTION public.get_project_members(proj_id uuid)
RETURNS TABLE(
  user_id      uuid,
  role         text,
  display_name text,
  email        text,
  avatar_url   text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
BEGIN
  -- Resolve owner id once (avoids repeated sub-selects)
  SELECT creator_id INTO v_owner_id FROM public.projects WHERE id = proj_id;

  -- Gate: caller must be owner or a contributor
  IF NOT (
    v_owner_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.project_contributors
      WHERE project_id = proj_id AND user_id = auth.uid()
    )
  ) THEN
    RETURN;
  END IF;

  -- Owner (always first)
  RETURN QUERY
    SELECT
      pr.id          AS user_id,
      'owner'::text  AS role,
      pr.display_name,
      pr.email,
      pr.avatar_url
    FROM public.profiles pr
    WHERE pr.id = v_owner_id;

  -- Contributors — explicitly exclude owner so no duplicates
  RETURN QUERY
    SELECT
      pc.user_id,
      'contributor'::text AS role,
      pr.display_name,
      pr.email,
      pr.avatar_url
    FROM public.project_contributors pc
    JOIN public.profiles pr ON pr.id = pc.user_id
    WHERE pc.project_id = proj_id
      AND pc.user_id <> v_owner_id;
END;
$$;
