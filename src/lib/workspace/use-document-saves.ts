'use client'

import { useCallback, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { UnsavedWrite } from './save-queue'
import type { useSaveOnLeave } from './save-on-leave'

/** The persistence boundary for document bodies. All callers use the same queue. */
export function useDocumentSaves(supabase: SupabaseClient, projectId: string | null,
  saves: ReturnType<typeof useSaveOnLeave>, onWritingSaved: () => void) {
  const [pending, setPending] = useState(0)
  const [failed, setFailed] = useState(false)
  const save = useCallback(async (write: UnsavedWrite): Promise<boolean> => {
    setPending(count => count + 1)
    try {
      return await saves.trackSave(write, async () => {
        const table = write.kind === 'box' ? 'writing_boxes' : 'planning_boxes'
        const fields = write.kind === 'box' ? { content_html: write.content, ai_review_dirty: true } : { content_md: write.content }
        const persist = () => supabase.from(table).update(fields).eq('id', write.id).eq('project_id', projectId!).select('id').maybeSingle()
        let result = await persist()
        // A background tab can miss heartbeats. Renew only existing ownership;
        // a save never steals the lock from the next editor.
        if (!result.error && !result.data && projectId) {
          const renewal = await supabase.rpc('renew_workspace_lock', { p_project_id: projectId })
          if (!renewal.error && renewal.data) result = await persist()
        }
        return !result.error && !!result.data
      })
    } finally {
      setPending(count => count - 1)
      setFailed(saves.unsavedWrites().length > 0)
      if (write.kind === 'box') onWritingSaved()
    }
  }, [projectId, supabase, saves, onWritingSaved])
  const retry = useCallback(async () => {
    await Promise.all(saves.unsavedWrites().map(write => save(write)))
  }, [save, saves])
  return { save, retry, saving: pending > 0, failed: pending === 0 && failed }
}
