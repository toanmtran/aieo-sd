/**
 * Keeps debounced autosaves from losing the last edit when the user leaves.
 *
 * Editors save a moment after typing stops. Each one registers a flush
 * function here (and also flushes itself when it unmounts, which covers
 * navigating elsewhere in the app). Every registered flush runs when the
 * tab is hidden and when the page is about to unload.
 *
 * A save started while the page is unloading is cancelled along with the
 * page, so the hook also remembers the latest content of every save that
 * hasn't been confirmed yet (`unsavedWrites`). The workspace sends those in
 * the beacon that releases its lock (see workspace/lock.ts), and the server
 * applies them before releasing. Until saves are confirmed, the browser's
 * own "Leave site?" prompt gives the user a chance to stay and retry.
 *
 * Usage from a React component:
 *   const saves = useSaveOnLeave()
 *   useEffect(() => saves.registerFlush(flush), [])          // returns the unregister fn
 *   const save = (id, html) => saves.trackSave({ kind: 'box', id, content: html }, () => writeToDb(id, html))
 *   await saves.savesSettled()                                // e.g. before releasing a lock
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'

import { createSaveQueue, type UnsavedWrite } from './save-queue'
export type { UnsavedWrite } from './save-queue'

export interface PendingSaves {
  savesSettled: () => Promise<unknown>
  unsavedWrites: () => UnsavedWrite[]
}

export function useSaveOnLeave() {
  const flushers = useRef(new Set<() => void>())
  const queue = useRef(createSaveQueue()).current

  const unsavedWrites = queue.pending

  useEffect(() => {
    const flushAll = () => flushers.current.forEach((flush) => flush())
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushAll()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushAll()
      if (unsavedWrites().length > 0) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [unsavedWrites])

  const registerFlush = useCallback((flush: () => void) => {
    flushers.current.add(flush)
    return () => {
      flushers.current.delete(flush)
    }
  }, [])

  const trackSave = queue.enqueue
  const savesSettled = queue.settled
  return useMemo(
    () => ({ registerFlush, trackSave, savesSettled, unsavedWrites, hasPending: queue.hasPending }),
    [registerFlush, trackSave, savesSettled, unsavedWrites, queue],
  )
}
