import type { SupabaseClient } from '@supabase/supabase-js'

/** RLS, task/tag updates, version numbering and review status share a commit. */
export function saveTaskRevision(client: SupabaseClient, taskId: string | null,
  action: 'create' | 'edit' | 'accept' | 'decline' | 'revert',
  changes: Record<string, unknown> = {}, sourceId: string | null = null) {
  return client.rpc('save_task_revision', {
    p_task_id: taskId, p_action: action, p_changes: changes, p_source_id: sourceId,
  })
}

export function revisionErrorStatus(error: { code?: string }): number {
  if (error.code === '42501') return 403
  if (error.code === '22023' || error.code === '22P02') return 400
  if (error.code === '54000') return 429
  return 500
}
