/** Owns one workspace lock lifecycle: acquire, renew, observe takeover and leave. */
import { useEffect, useState, useCallback, useRef } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PendingSaves } from './save-on-leave'

export interface LockHolder { userId: string; name: string; avatar: string; email: string }
export type LockStatus = 'loading' | 'acquired' | 'blocked' | 'kicked'
export interface WorkspaceLock {
  status: LockStatus
  holder: LockHolder | null
  isOwner: boolean
  takeover: () => Promise<void>
  observer: boolean
  error: string | null
}
interface LockReply {
  acquired?: boolean; locked?: boolean; is_owner?: boolean
  locked_by?: string; locked_by_name?: string; locked_by_avatar?: string; locked_by_email?: string
}
const holderFrom = (reply: LockReply): LockHolder | null => reply.locked_by ? {
  userId: reply.locked_by, name: reply.locked_by_name ?? '',
  avatar: reply.locked_by_avatar ?? '', email: reply.locked_by_email ?? '',
} : null

export function useWorkspaceLock(supabase: SupabaseClient, projectId: string | null, userId: string | null,
  observer = false, pendingSaves?: PendingSaves,
  openWith?: (projectId: string) => Promise<{ data: unknown; error: { message: string } | null }>,
): WorkspaceLock {
  const [status, setStatus] = useState<LockStatus>('loading')
  const [holder, setHolder] = useState<LockHolder | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const options = useRef({ pendingSaves, openWith })
  options.current = { pendingSaves, openWith }
  const activeProject = useRef<string | null>(null)
  const takeOver = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (!projectId || !userId) return
    let cancelled = false
    let acquired = false
    let attempt: Promise<void> | null = null
    activeProject.current = projectId
    setStatus(observer ? 'acquired' : 'loading')
    setHolder(null)
    setError(null)
    // Capture the old workspace's saves for cleanup, never a later render's.
    const saves = options.current.pendingSaves

    async function acquire(first = false) {
      if (cancelled || attempt) return attempt
      const open = first ? options.current.openWith : undefined
      attempt = (async () => {
        try {
          const result = open ? await open(projectId!) : await supabase.rpc('acquire_workspace_lock', { p_project_id: projectId })
          if (cancelled) return
          if (result.error || !result.data) throw new Error('Could not connect to the workspace. Retrying…')
          const reply = result.data as LockReply
          acquired = !!reply.acquired
          setError(null)
          setIsOwner(reply.is_owner ?? false)
          setHolder(holderFrom(reply))
          setStatus(previous => acquired ? 'acquired' : previous === 'kicked' ? 'kicked' : 'blocked')
        } catch {
          if (!cancelled) setError('Could not connect to the workspace. Retrying…')
        }
      })().finally(() => { attempt = null })
      return attempt
    }

    let peeking = false
    async function peek() {
      if (cancelled || peeking) return
      peeking = true
      try {
        const { data, error } = await supabase.rpc('admin_peek_workspace_lock', { p_project_id: projectId })
        if (!cancelled && !error) setHolder(data?.locked ? holderFrom(data as LockReply) : null)
      } catch { /* Observer status is advisory; retry on the next poll. */ }
      finally { peeking = false }
    }
    if (observer) {
      void peek()
      const timer = setInterval(() => { void peek() }, 5_000)
      return () => { cancelled = true; activeProject.current = null; clearInterval(timer) }
    }

    // Broadcast is only a hint. Always verify authority against the database.
    const channel = supabase.channel(`ws-lock-${projectId}`)
      .on('broadcast', { event: 'lock_takeover' }, () => { void acquire() })
      .on('broadcast', { event: 'lock_released' }, () => { if (!acquired) void acquire() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workspace_locks', filter: `project_id=eq.${projectId}` }, () => {
        if (!acquired) void acquire()
      }).subscribe()
    void acquire(true)
    const retry = setInterval(() => { if (!acquired) void acquire() }, 2_000)
    let renewing = false
    const heartbeat = setInterval(async () => {
      if (cancelled || !acquired || renewing) return
      renewing = true
      try {
        const { data, error } = await supabase.rpc('renew_workspace_lock', { p_project_id: projectId })
        if (cancelled) return
        if (error) { setError('Connection interrupted. Your edits will retry when you save.'); return }
        if (!data) {
          acquired = false
          setStatus('kicked')
          void acquire()
        } else setError(null)
      } catch { if (!cancelled) setError('Connection interrupted. Your edits will retry when you save.') }
      finally { renewing = false }
    }, 10_000)

    takeOver.current = async () => {
      try {
        const { data, error } = await supabase.rpc('takeover_workspace_lock', { p_project_id: projectId })
        if (cancelled) return
        if (error || !data?.success) { setError('Could not take over this workspace. Please try again.'); return }
        // Invalidate any earlier pending acquisition before reading authority again.
        await attempt
        await acquire()
        void channel.send({ type: 'broadcast', event: 'lock_takeover', payload: { new_holder: userId, previous_holder: data.previous_holder } })
      } catch { if (!cancelled) setError('Could not take over this workspace. Please try again.') }
    }

    const pageHide = () => {
      navigator.sendBeacon('/api/workspace-lock/release', JSON.stringify({ project_id: projectId, writes: saves?.unsavedWrites() ?? [] }))
    }
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted) void acquire() }
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('pageshow', pageShow)
    return () => {
      cancelled = true
      activeProject.current = null
      takeOver.current = async () => {}
      clearInterval(retry)
      clearInterval(heartbeat)
      void supabase.removeChannel(channel)
      window.removeEventListener('pagehide', pageHide)
      window.removeEventListener('pageshow', pageShow)
      // Children flush on unmount. A late acquire must settle before release;
      // it must never create a timer or update the next workspace's state.
      setTimeout(async () => {
        try {
          await attempt
          await saves?.savesSettled()
          if (activeProject.current === projectId) return // StrictMode remount
          const { error } = await supabase.rpc('save_and_release_workspace', {
            p_project_id: projectId, p_writes: saves?.unsavedWrites() ?? [],
          })
          if (error) console.error('[workspace-lock] final save was not confirmed:', error.message)
        } catch { /* Keep ownership until expiry if the final save cannot commit. */ }
      }, 0)
    }
  }, [projectId, userId, observer, supabase])

  const takeover = useCallback(async () => { await takeOver.current() }, [])
  return { status, holder, isOwner, takeover, observer, error }
}
