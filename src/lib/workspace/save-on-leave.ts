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
 * applies them before releasing. Beacons are capped at about 64 KB; only if
 * the unsaved content is bigger than that does the browser's own "Leave
 * site?" prompt appear, so the save can finish before the page goes.
 *
 * Usage from a React component:
 *   const saves = useSaveOnLeave()
 *   useEffect(() => saves.registerFlush(flush), [])          // returns the unregister fn
 *   const save = (id, html) => saves.trackSave({ kind: 'box', id, content: html }, writeToDb(id, html))
 *   await saves.savesSettled()                                // e.g. before releasing a lock
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'

export interface UnsavedWrite {
  kind: 'box' | 'plan'     // writing_boxes.content_html | planning_boxes.content_md
  id: string
  content: string
}

export interface PendingSaves {
  savesSettled: () => Promise<unknown>
  unsavedWrites: () => UnsavedWrite[]
}

// sendBeacon's limit is 64 KiB for all beacons in flight; leave headroom
// for the rest of the payload.
const BEACON_BUDGET_BYTES = 60_000

export function useSaveOnLeave() {
  const flushers = useRef(new Set<() => void>())
  const inFlight = useRef(new Set<Promise<unknown>>())
  const unsaved = useRef(new Map<string, UnsavedWrite>())

  const unsavedWrites = useCallback(() => Array.from(unsaved.current.values()), [])

  useEffect(() => {
    const flushAll = () => flushers.current.forEach((flush) => flush())
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushAll()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushAll()
      const bytes = new Blob([JSON.stringify(unsavedWrites())]).size
      if (bytes > BEACON_BUDGET_BYTES) {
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

  // `save` resolves true once the database has confirmed the write.
  const trackSave = useCallback((write: UnsavedWrite, save: Promise<boolean>): Promise<boolean> => {
    const key = `${write.kind}:${write.id}`
    unsaved.current.set(key, write)
    inFlight.current.add(save)
    save.then(
      (saved) => {
        inFlight.current.delete(save)
        // Keep the entry if a newer save for the same box replaced it.
        if (saved && unsaved.current.get(key) === write) unsaved.current.delete(key)
      },
      () => {
        inFlight.current.delete(save)
      },
    )
    return save
  }, [])

  // Resolves once every save that is in flight right now has finished.
  const savesSettled = useCallback(() => Promise.allSettled(Array.from(inFlight.current)), [])

  return useMemo(
    () => ({ registerFlush, trackSave, savesSettled, unsavedWrites }),
    [registerFlush, trackSave, savesSettled, unsavedWrites],
  )
}
