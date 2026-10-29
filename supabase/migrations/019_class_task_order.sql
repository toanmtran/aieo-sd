-- ── 019: Add sort_order to class_tasks for teacher drag-to-reorder ────────────

ALTER TABLE public.class_tasks ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

-- Back-fill existing rows with a stable order using assigned_at as tie-breaker
UPDATE public.class_tasks ct
SET sort_order = sub.rn
FROM (
  SELECT class_id, task_id,
         ROW_NUMBER() OVER (PARTITION BY class_id ORDER BY assigned_at) - 1 AS rn
  FROM public.class_tasks
) sub
WHERE ct.class_id = sub.class_id AND ct.task_id = sub.task_id;

-- ── RLS: allow teachers (creator + secondary) to update sort_order ────────────
-- The table already has SELECT / INSERT / DELETE policies from earlier migrations.
-- We only need to add an UPDATE policy for the new column.
CREATE POLICY "Teacher can reorder tasks" ON public.class_tasks FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM public.classes c WHERE c.id = class_id AND c.creator_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.class_members cm
      WHERE cm.class_id = class_tasks.class_id
        AND cm.user_id = auth.uid()
        AND cm.role = 'teacher'
    )
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.classes c WHERE c.id = class_id AND c.creator_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.class_members cm
      WHERE cm.class_id = class_tasks.class_id
        AND cm.user_id = auth.uid()
        AND cm.role = 'teacher'
    )
  );

-- ── Table-level grants ────────────────────────────────────────────────────────
-- class_tasks had no explicit grants in earlier migrations; SELECT/INSERT/DELETE
-- worked via Supabase's default postgres ownership grants.  Now that we need
-- UPDATE (for sort_order), we add the full grant set to make permissions
-- explicit and consistent with the rest of the schema.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.class_tasks TO authenticated;
GRANT SELECT                         ON TABLE public.class_tasks TO anon;
GRANT ALL                            ON TABLE public.class_tasks TO service_role;
