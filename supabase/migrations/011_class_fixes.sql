-- ═══════════════════════════════════════════════════════════════════
-- Migration 011: Class system fixes
--
-- 1. Fix class_members SELECT: all class members can see all members
--    (was: only self-row or creator could see full list → "0 enrolled" bug)
-- 2. Fix class_members INSERT: only class creator can add members
--    (was: secondary teachers could also add, which is wrong per spec)
-- 3. Fix class_tasks DELETE: secondary teacher can also unassign tasks
--    (was: only creator could remove tasks)
-- 4. Add trigger to keep projects.updated_at in sync when writing_boxes
--    are updated (needed to show "last edited" time on class task nodes)
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. SECURITY DEFINER helper: is the current user a member of a class? ───────
--    Used in the class_members SELECT policy to avoid infinite RLS recursion
--    (querying class_members inside a class_members policy would loop without
--    SECURITY DEFINER which bypasses RLS on the inner query).
CREATE OR REPLACE FUNCTION public.is_class_member_fn(cid uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.class_members
    WHERE class_id = cid AND user_id = auth.uid()
  )
$$;

-- ── 2. Fix class_members SELECT policy ─────────────────────────────────────────
DROP POLICY IF EXISTS "Members viewable by class members" ON public.class_members;

-- All members of a class (any role) can see all other members of that class.
-- Class creator can also see all members (covers edge case before they join).
CREATE POLICY "Members viewable by class members" ON public.class_members FOR SELECT USING (
  is_class_member_fn(class_id)
  OR EXISTS (
    SELECT 1 FROM public.classes c
    WHERE c.id = class_members.class_id AND c.creator_id = auth.uid()
  )
);

-- ── 3. Fix class_members INSERT policy ─────────────────────────────────────────
--    Only the class creator can add members (students or co-teacher).
--    Secondary teachers cannot add students per spec.
DROP POLICY IF EXISTS "Teacher can add members" ON public.class_members;

CREATE POLICY "Creator can add members" ON public.class_members FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.classes c
    WHERE c.id = class_id AND c.creator_id = auth.uid()
  )
);

-- ── 4. Fix class_tasks DELETE policy ───────────────────────────────────────────
--    Both the creator and any secondary teacher can remove assigned tasks.
DROP POLICY IF EXISTS "Teacher can unassign tasks" ON public.class_tasks;

CREATE POLICY "Teacher can unassign tasks" ON public.class_tasks FOR DELETE USING (
  EXISTS (SELECT 1 FROM public.classes c WHERE c.id = class_id AND c.creator_id = auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.class_members cm
    WHERE cm.class_id = class_tasks.class_id
      AND cm.user_id = auth.uid()
      AND cm.role = 'teacher'
  )
);

-- ── 5. Trigger: keep projects.updated_at current on box edits ──────────────────
CREATE OR REPLACE FUNCTION public.update_project_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.projects SET updated_at = now() WHERE id = NEW.project_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_writing_box_update ON public.writing_boxes;
CREATE TRIGGER on_writing_box_update
  AFTER UPDATE ON public.writing_boxes
  FOR EACH ROW
  EXECUTE FUNCTION public.update_project_updated_at();

-- ── 6. GRANTS ───────────────────────────────────────────────────────────────────
-- is_class_member_fn is called inside an RLS policy that applies to both anon
-- and authenticated sessions, so both roles need EXECUTE.
GRANT EXECUTE ON FUNCTION public.is_class_member_fn(uuid) TO anon, authenticated;

-- update_project_updated_at is a trigger function (invoked by the DB engine, not
-- directly by client roles), but an explicit grant to authenticated follows the
-- project convention and prevents permission errors if the trigger path is ever
-- re-examined by Supabase's permission checker.
GRANT EXECUTE ON FUNCTION public.update_project_updated_at() TO authenticated;
