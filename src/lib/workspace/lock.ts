/**
 * Workspace lock — ensures only one user can work in a workspace at a time.
 *
 * Usage from a React component:
 *   const lock = useWorkspaceLock(supabase, projectId, userId, observer, pendingSaves)
 *   // lock.status: 'loading' | 'acquired' | 'blocked' | 'kicked'
 *   // lock.holder: { name, avatar, email } when blocked
 *   // lock.isOwner: whether current user is the project owner
 *   // lock.takeover(): owner-only — forcibly take over the lock
 */

import { useEffect, useState, useCallback, useRef } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PendingSaves } from './save-on-leave'

export interface LockHolder {
  userId: string
  name: string
  avatar: string
  email: string
}

export type LockStatus = 'loading' | 'acquired' | 'blocked' | 'kicked'

export interface WorkspaceLock {
  status: LockStatus
  holder: LockHolder | null   // who holds the lock (when blocked/kicked, OR observer mode + someone is editing)
  isOwner: boolean             // is the current user the project owner?
  takeover: () => Promise<void>
  observer: boolean            // true when admin is silently observing (no acquire/heartbeat)
}

const HEARTBEAT_INTERVAL = 10_000   // 10s — well within the 30s stale threshold
const ACQUIRE_RETRY_INTERVAL = 2_000 // 2s poll when blocked (fast fallback)
const OBSERVER_PEEK_INTERVAL = 5_000 // 5s — admin polls peek RPC for the banner

// When `observer` is true (admin mode), the hook does NOT acquire, heartbeat,
// or release the lock. It only polls the admin_peek_workspace_lock RPC so the
// admin banner can show who currently holds the workspace. The status stays
// 'acquired' so the workspace page renders the editor (in read-only observer
// mode — that's gated separately by the same isObserver flag in the page).
//
// `pendingSaves` (from useSaveOnLeave) lets leaving wait for the page's
// last saves. Box writes require the lock, so a release that reached the
// database before the final save would get that save rejected: leaving
// within the app releases only once in-flight saves have settled, and
// closing the tab sends any unconfirmed edits in the same beacon as the
// release, for the server to apply first.
//
// `openWith`, if given, makes the first attempt instead of the plain
// acquire RPC (the workspace page uses open_workspace, which also returns
// the content read under the lock). It answers like the RPC would.
export function useWorkspaceLock(
  supabase: SupabaseClient,
  projectId: string | null,
  userId: string | null,
  observer: boolean = false,
  pendingSaves?: PendingSaves,
  openWith?: (projectId: string) => Promise<{ data: unknown; error: { message: string } | null }>,
): WorkspaceLock {
  const [status, setStatus] = useState<LockStatus>('loading')
  const [holder, setHolder] = useState<LockHolder | null>(null)
  const [isOwner, setIsOwner] = useState(false)

  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const retryRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const statusRef = useRef(status)
  statusRef.current = status
  const pendingSavesRef = useRef(pendingSaves)
  pendingSavesRef.current = pendingSaves
  // The workspace this hook currently holds the lock for (null once left).
  const activeProjectRef = useRef<string | null>(null)
  const openWithRef = useRef(openWith)
  openWithRef.current = openWith

  // Acquire or check the lock
  const acquireLock = useCallback(async (first = false) => {
    if (!projectId || !userId) return

    const open = first ? openWithRef.current : undefined
    const { data, error } = open
      ? await open(projectId)
      : await supabase.rpc('acquire_workspace_lock', { p_project_id: projectId })

    if (error) {
      console.error('[workspace-lock] acquire error:', error.message)
      return
    }

    const result = data as {
      acquired: boolean
      locked_by?: string
      locked_by_name?: string
      locked_by_avatar?: string
      locked_by_email?: string
      is_owner?: boolean
    }

    if (result.acquired) {
      setStatus('acquired')
      setHolder(null)
      setIsOwner(result.is_owner ?? false)
      startHeartbeat()
      stopRetry()
    } else {
      setStatus(prev => prev === 'kicked' ? 'kicked' : 'blocked')
      setHolder({
        userId: result.locked_by!,
        name: result.locked_by_name || '',
        avatar: result.locked_by_avatar || '',
        email: result.locked_by_email || '',
      })
      setIsOwner(result.is_owner ?? false)
      stopHeartbeat()
      startRetry()
    }
  }, [projectId, userId, supabase])

  // Heartbeat — keep lock alive while we hold it
  const startHeartbeat = useCallback(() => {
    stopHeartbeat()
    heartbeatRef.current = setInterval(async () => {
      if (!projectId) return
      await supabase.rpc('heartbeat_workspace_lock', { p_project_id: projectId })
    }, HEARTBEAT_INTERVAL)
  }, [projectId, supabase])

  const stopHeartbeat = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current)
      heartbeatRef.current = null
    }
  }, [])

  // Retry — poll for lock release when blocked
  const startRetry = useCallback(() => {
    if (retryRef.current) return // already polling
    retryRef.current = setInterval(() => {
      acquireLock()
    }, ACQUIRE_RETRY_INTERVAL)
  }, [acquireLock])

  const stopRetry = useCallback(() => {
    if (retryRef.current) {
      clearInterval(retryRef.current)
      retryRef.current = null
    }
  }, [])

  // Owner takeover
  const takeover = useCallback(async () => {
    if (!projectId || !userId) return

    const { data, error } = await supabase.rpc('takeover_workspace_lock', {
      p_project_id: projectId,
    })

    if (error) {
      console.error('[workspace-lock] takeover error:', error.message)
      return
    }

    const result = data as { success: boolean; previous_holder: string }
    if (result.success) {
      setStatus('acquired')
      setHolder(null)
      startHeartbeat()
      stopRetry()

      // Notify the previous holder via broadcast
      channelRef.current?.send({
        type: 'broadcast',
        event: 'lock_takeover',
        payload: { new_holder: userId, previous_holder: result.previous_holder },
      })
    }
  }, [projectId, userId, supabase, startHeartbeat, stopRetry])

  // ─── Observer mode (admin) ──────────────────────────────────────────
  // Skip every write path. Just poll the peek RPC so the admin banner can
  // surface the current lock holder. Force status to 'acquired' so the
  // workspace page mounts the editor.
  useEffect(() => {
    if (!observer || !projectId) return
    let cancelled = false
    setStatus('acquired')

    async function peek() {
      const { data, error } = await supabase.rpc('admin_peek_workspace_lock', {
        p_project_id: projectId,
      })
      if (cancelled || error) return
      const r = data as {
        locked: boolean
        locked_by?: string
        locked_by_name?: string
        locked_by_avatar?: string
        locked_by_email?: string
      } | null
      if (!r || !r.locked) {
        setHolder(null)
      } else {
        setHolder({
          userId: r.locked_by!,
          name: r.locked_by_name || '',
          avatar: r.locked_by_avatar || '',
          email: r.locked_by_email || '',
        })
      }
    }
    peek()
    const t = setInterval(peek, OBSERVER_PEEK_INTERVAL)
    return () => { cancelled = true; clearInterval(t) }
  }, [observer, projectId, supabase])

  // Subscribe to broadcast + postgres_changes for lock events
  useEffect(() => {
    if (observer) return            // observer never writes or listens
    if (!projectId || !userId) return

    const channel = supabase
      .channel(`ws-lock-${projectId}`)
      .on('broadcast', { event: 'lock_takeover' }, ({ payload }) => {
        if (payload.previous_holder === userId) {
          // We got kicked — the owner took over
          setStatus('kicked')
          setHolder(null)
          stopHeartbeat()
          acquireLock()
        }
      })
      .on('broadcast', { event: 'lock_released' }, () => {
        if (statusRef.current === 'blocked' || statusRef.current === 'kicked') {
          acquireLock()
        }
      })
      // Realtime row change — fires when the lock is deleted or reassigned.
      // More reliable than broadcast (broadcast can be lost on navigation).
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_locks', filter: `project_id=eq.${projectId}` },
        () => {
          if (statusRef.current === 'blocked' || statusRef.current === 'kicked') {
            acquireLock()
          }
        }
      )
      .subscribe()

    channelRef.current = channel

    return () => {
      supabase.removeChannel(channel)
      channelRef.current = null
    }
  }, [projectId, userId, supabase, acquireLock, stopHeartbeat])

  // Initial lock acquisition
  useEffect(() => {
    if (observer) return
    if (!projectId || !userId) return
    acquireLock(true)
  }, [observer, projectId, userId, acquireLock])

  // Release the lock when the user leaves, so whoever is waiting gets in
  // straight away instead of after the lock goes stale (30s).
  useEffect(() => {
    if (observer) return            // observer never holds the lock
    if (!projectId || !userId) return

    // Best-effort broadcast so waiters can acquire immediately without
    // waiting for the postgres_changes event or the retry poll.
    const announceRelease = () => {
      channelRef.current?.send({
        type: 'broadcast',
        event: 'lock_released',
        payload: { released_by: userId },
      })
    }

    // Closing the tab or leaving the site: the browser cancels ordinary
    // requests from an unloading page, so hand the release to a beacon,
    // together with any edits whose save hadn't been confirmed yet.
    // `pagehide` rather than `beforeunload`, because the user can still
    // choose to stay after beforeunload (see workspace/save-on-leave.ts).
    const handlePageHide = () => {
      navigator.sendBeacon('/api/workspace-lock/release', JSON.stringify({
        project_id: projectId,
        writes: pendingSavesRef.current?.unsavedWrites() ?? [],
      }))
      announceRelease()
    }
    // Coming back through the back/forward cache restores this page as it
    // was, but its lock was released on the way out.
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) acquireLock()
    }
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    activeProjectRef.current = projectId

    return () => {
      activeProjectRef.current = null
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('pageshow', handlePageShow)
      stopHeartbeat()
      stopRetry()
      // Leaving within the app (the page stays loaded). Boxes flush their
      // pending edits as they unmount in this same commit, so wait a tick
      // for those saves to register, then release once they've landed.
      setTimeout(() => {
        Promise.resolve(pendingSavesRef.current?.savesSettled()).finally(() => {
          // Back in the same workspace already (or React dev StrictMode's
          // remount): the lock is in use again, so keep it.
          if (activeProjectRef.current === projectId) return
          // supabase.rpc() is a lazy thenable — .then() is what sends it.
          supabase.rpc('release_workspace_lock', { p_project_id: projectId }).then(() => {}, () => {})
          announceRelease()
        })
      }, 0)
    }
  }, [projectId, userId, supabase, acquireLock, stopHeartbeat, stopRetry])

  return { status, holder, isOwner, takeover, observer }
}
