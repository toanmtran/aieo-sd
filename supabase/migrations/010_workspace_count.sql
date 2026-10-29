-- Migration 010: Add workspace_count to tasks
-- Tracks how many workspaces (projects) have ever been created from each root task.
-- Usage count takes priority over like_count in search ranking.

-- 1. Add workspace_count column
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_count INT NOT NULL DEFAULT 0;

-- 2. Backfill from existing projects (source_task_id may be NULL for orphaned projects)
UPDATE tasks t
SET workspace_count = (
  SELECT COUNT(*) FROM projects p WHERE p.source_task_id = t.id
);

-- 3. Trigger function: increment when a project is created from a task
CREATE OR REPLACE FUNCTION increment_workspace_count()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.source_task_id IS NOT NULL THEN
    UPDATE tasks SET workspace_count = workspace_count + 1 WHERE id = NEW.source_task_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Attach trigger to projects INSERT
DROP TRIGGER IF EXISTS trg_increment_workspace_count ON projects;
CREATE TRIGGER trg_increment_workspace_count
  AFTER INSERT ON projects
  FOR EACH ROW EXECUTE FUNCTION increment_workspace_count();

-- 5. Index for sorting (DESC for ranking)
CREATE INDEX IF NOT EXISTS idx_tasks_workspace_count ON tasks (workspace_count DESC);

-- 6. Grants
-- workspace_count is a column on tasks, which already has anon/authenticated grants
-- from schema.sql's ALTER DEFAULT PRIVILEGES, so no table grant is needed.
-- Grant EXECUTE on the trigger function defensively (trigger functions are invoked
-- by the engine as SECURITY DEFINER / postgres, but explicit grants prevent issues
-- in some Supabase project configurations).
GRANT EXECUTE ON FUNCTION public.increment_workspace_count() TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_workspace_count() TO anon;
