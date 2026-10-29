-- ═══════════════════════════════════════════════════════════
-- Migration 024: Enable Realtime on workspace_locks
--
-- Allows waiting users to be notified immediately via
-- postgres_changes when a lock row is deleted or updated,
-- instead of relying solely on broadcast messages (which
-- can be lost on SPA navigation).
-- ═══════════════════════════════════════════════════════════

ALTER PUBLICATION supabase_realtime ADD TABLE public.workspace_locks;
