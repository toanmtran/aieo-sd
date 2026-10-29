'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { NOTIFICATION_COLUMNS, RECENT_LIMIT, type AppNotification } from '@/lib/notifications'
import NotificationItem from './NotificationItem'

// The signed-in user's notifications for every page: the unread count and
// the latest few for the bell, reads, and a toast when one arrives.
//
// The database is the source of truth. Realtime (migration 063) pushes new
// notifications and read changes from other tabs; the count and latest few
// are re-read on sign-in and whenever the tab becomes visible again, so a
// missed event (a sleeping laptop, a dropped connection) heals itself.
// Deletions aren't subscribed to: realtime can't apply row-level security
// to them. They're picked up by the same re-read.
//
// A notification that arrived just before the page started listening (the
// welcome message, sent while signing in) gets its toast on the first read.
// Each toast shows once per tab, across reloads.

interface NotificationsContextValue {
  unreadCount: number
  recent: AppNotification[]
  recentLoaded: boolean
  // Bumps on every saved change (a new notification, a read here or in
  // another tab), so pages that list more than the bell's few know to
  // re-read. Reads made here bump it once saved, not before.
  version: number
  refresh: () => void
  // Marks these (unread) notifications read; the count drops at once.
  markRead: (ids: string[]) => void
  markAllRead: () => void
}

const NotificationsContext = createContext<NotificationsContextValue>({
  unreadCount: 0,
  recent: [],
  recentLoaded: false,
  version: 0,
  refresh: () => {},
  markRead: () => {},
  markAllRead: () => {},
})

const TOAST_MS = 7000
const TOAST_RESUME_MS = 3000 // after the pointer leaves a paused toast
const MAX_TOASTS = 3
const LEAVE_MS = 250
const JUST_ARRIVED_MS = 3 * 60_000
const TOASTED_KEY = 'aieo.toastedNotifications'

type Toast = { n: AppNotification; leaving: boolean }

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id
  const supabase = createClient()

  const [unreadCount, setUnreadCount] = useState(0)
  const [recent, setRecent] = useState<AppNotification[]>([])
  const [recentLoaded, setRecentLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [toastTarget, setToastTarget] = useState<HTMLElement | null>(null)
  const toastTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => { setToastTarget(document.getElementById('corner-toasts')) }, [])

  // ── Reading from the database ───────────────────────────────────────────
  const refreshRequest = useRef(0)
  const refresh = useCallback(async (): Promise<AppNotification[] | null> => {
    if (!userId) return null
    const request = ++refreshRequest.current
    const [count, latest] = await Promise.all([
      supabase.from('notifications').select('id', { count: 'exact', head: true })
        .eq('recipient_id', userId).is('read_at', null),
      supabase.from('notifications').select(NOTIFICATION_COLUMNS)
        .eq('recipient_id', userId).order('created_at', { ascending: false }).limit(RECENT_LIMIT),
    ])
    if (request !== refreshRequest.current) return null // a newer read is on its way
    if (typeof count.count === 'number') setUnreadCount(count.count)
    const list = (latest.data ?? null) as unknown as AppNotification[] | null
    if (list) setRecent(list)
    setRecentLoaded(true)
    return list
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  // Several changes in a row (marking everything read in another tab) make
  // one re-read.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => { refreshTimer.current = null; refresh() }, 400)
  }, [refresh])

  // ── Toasts ──────────────────────────────────────────────────────────────
  const toasted = useRef<Set<string> | null>(null)
  const firstToast = (id: string): boolean => {
    if (!toasted.current) {
      try { toasted.current = new Set(JSON.parse(sessionStorage.getItem(TOASTED_KEY) || '[]')) } catch { toasted.current = new Set() }
    }
    if (toasted.current.has(id)) return false
    toasted.current.add(id)
    try { sessionStorage.setItem(TOASTED_KEY, JSON.stringify(Array.from(toasted.current).slice(-50))) } catch {}
    return true
  }

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id)
    if (timer) clearTimeout(timer)
    toastTimers.current.delete(id)
    setToasts(prev => prev.map(t => (t.n.id === id ? { ...t, leaving: true } : t)))
    setTimeout(() => setToasts(prev => prev.filter(t => t.n.id !== id)), LEAVE_MS)
  }, [])

  const armToast = useCallback((id: string, ms: number) => {
    const existing = toastTimers.current.get(id)
    if (existing) clearTimeout(existing)
    toastTimers.current.set(id, setTimeout(() => dismissToast(id), ms))
  }, [dismissToast])

  const pauseToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id)
    if (timer) clearTimeout(timer)
    toastTimers.current.delete(id)
  }, [])

  const showToast = useCallback((n: AppNotification) => {
    if (!firstToast(n.id)) return
    setToasts(prev => {
      const next = [...prev.filter(t => t.n.id !== n.id), { n, leaving: false }]
      // Oldest first; past the limit the oldest go.
      for (const old of next.slice(0, Math.max(0, next.length - MAX_TOASTS))) {
        const timer = toastTimers.current.get(old.n.id)
        if (timer) clearTimeout(timer)
        toastTimers.current.delete(old.n.id)
      }
      return next.slice(-MAX_TOASTS)
    })
    armToast(n.id, TOAST_MS)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armToast])

  // ── Live updates ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!userId) {
      setUnreadCount(0)
      setRecent([])
      setRecentLoaded(false)
      return
    }
    refresh().then(list => {
      if (!list || document.visibilityState !== 'visible') return
      const now = Date.now()
      for (const n of list.slice().reverse()) {
        if (!n.read_at && now - Date.parse(n.created_at) < JUST_ARRIVED_MS) showToast(n)
      }
    })
    const channel = supabase
      .channel(`notifications-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` },
        async (payload: any) => {
          // The event carries the row but not the actor's name and picture.
          const { data } = await supabase.from('notifications').select(NOTIFICATION_COLUMNS)
            .eq('id', payload.new.id).maybeSingle()
          if (!data) return
          const n = data as unknown as AppNotification
          setRecent(prev => [n, ...prev.filter(p => p.id !== n.id)].slice(0, RECENT_LIMIT))
          if (!n.read_at) setUnreadCount(c => c + 1)
          setVersion(v => v + 1)
          if (document.visibilityState === 'visible') showToast(n)
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` },
        (payload: any) => {
          const row = payload.new as { id: string; read_at: string | null }
          setRecent(prev => prev.map(n => (n.id === row.id ? { ...n, read_at: row.read_at } : n)))
          setVersion(v => v + 1)
          scheduleRefresh()
        },
      )
      .subscribe()

    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      supabase.removeChannel(channel)
      if (refreshTimer.current) clearTimeout(refreshTimer.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  // Toasts belong to the signed-in user.
  useEffect(() => {
    if (userId) return
    for (const timer of Array.from(toastTimers.current.values())) clearTimeout(timer)
    toastTimers.current.clear()
    setToasts([])
  }, [userId])

  // ── Reads ───────────────────────────────────────────────────────────────
  // Shown at once; once saved (or failed), the count and list are re-read.
  const saved = useCallback(() => {
    setVersion(v => v + 1)
    scheduleRefresh()
  }, [scheduleRefresh])

  const markRead = useCallback((ids: string[]) => {
    if (!userId || ids.length === 0) return
    const now = new Date().toISOString()
    setRecent(prev => prev.map(n => (ids.includes(n.id) && !n.read_at ? { ...n, read_at: now } : n)))
    setUnreadCount(c => Math.max(0, c - ids.length))
    supabase.rpc('mark_notifications_read', { p_ids: ids }).then(saved)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, saved])

  const markAllRead = useCallback(() => {
    if (!userId) return
    const now = new Date().toISOString()
    setRecent(prev => prev.map(n => (n.read_at ? n : { ...n, read_at: now })))
    setUnreadCount(0)
    supabase.rpc('mark_notifications_read', { p_ids: null }).then(saved)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, saved])

  const openFromToast = useCallback((n: AppNotification) => {
    if (!n.read_at) markRead([n.id])
    dismissToast(n.id)
  }, [markRead, dismissToast])

  return (
    <NotificationsContext.Provider value={{ unreadCount, recent, recentLoaded, version, refresh, markRead, markAllRead }}>
      {children}
      {toastTarget && createPortal(
        <div className="notification-toasts" role="status" aria-live="polite" aria-label="New notifications">
          {toasts.map(({ n, leaving }) => (
            <div
              key={n.id}
              className={`notification-toast${leaving ? ' leaving' : ''}`}
              onMouseEnter={() => pauseToast(n.id)}
              onMouseLeave={() => armToast(n.id, TOAST_RESUME_MS)}
            >
              <NotificationItem n={n} variant="toast" onOpen={openFromToast} />
              <button
                type="button"
                onClick={() => dismissToast(n.id)}
                aria-label="Dismiss"
                className="notification-toast-close"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
          ))}
        </div>,
        toastTarget,
      )}
    </NotificationsContext.Provider>
  )
}

export const useNotifications = () => useContext(NotificationsContext)
