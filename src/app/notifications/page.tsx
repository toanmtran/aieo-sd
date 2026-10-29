'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { NOTIFICATION_COLUMNS, type AppNotification } from '@/lib/notifications'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import NotificationItem from '@/components/notifications/NotificationItem'
import Sidebar from '@/components/layout/Sidebar'
import Loading from '@/components/ui/Loading'
import Pager from '@/components/ui/Pager'
import Segmented from '@/components/ui/Segmented'
import { SignInRequired } from '@/components/ui/AccessDenied'

// Every notification the user has had, 20 a page, newest or oldest first,
// all or only unread. The filter, order and page live in the address, so
// coming back from a notification returns to the same place.
//
// What's on screen is always one whole result: the items, the count and
// the filter they were read for, so an empty state never shows for the
// wrong filter. Results are kept, so going back to one is instant (it's
// re-read quietly), and the other filter's first page is read ahead. While
// a result that isn't ready yet loads, the current one stays up, dimmed.

const PAGE_SIZE = 20

type Filter = 'all' | 'unread'
type Order = 'newest' | 'oldest'
type Query = { filter: Filter; order: Order; page: number }
type Result = { query: Query; items: AppNotification[]; total: number }

const keyOf = (q: Query) => `${q.filter}/${q.order}/${q.page}`

function readQuery(): Query {
  const q = new URLSearchParams(window.location.search)
  const page = parseInt(q.get('page') || '1', 10)
  return {
    filter: q.get('filter') === 'unread' ? 'unread' : 'all',
    order: q.get('order') === 'oldest' ? 'oldest' : 'newest',
    page: Number.isFinite(page) && page > 0 ? page : 1,
  }
}

export default function NotificationsPage() {
  const { user, loading: authLoading } = useAuth()
  const { unreadCount, version, markRead, markAllRead } = useNotifications()
  const supabase = createClient()
  const userId = user?.id

  const [query, setQuery] = useState<Query | null>(null)
  const [shown, setShown] = useState<Result | null>(null)
  const [failed, setFailed] = useState(false)
  const cache = useRef(new Map<string, Result>())
  const queryRef = useRef(query)
  queryRef.current = query

  useEffect(() => { setQuery(readQuery()) }, [])

  const update = (next: Partial<Query>) => {
    setQuery(prev => {
      const q = { ...(prev ?? readQuery()), ...next }
      const params = new URLSearchParams()
      if (q.filter !== 'all') params.set('filter', q.filter)
      if (q.order !== 'newest') params.set('order', q.order)
      if (q.page > 1) params.set('page', String(q.page))
      const search = params.toString()
      window.history.replaceState(window.history.state, '', search ? `?${search}` : window.location.pathname)
      return q
    })
  }

  // Reads one page into the cache.
  const fetchPage = useCallback(async (q: Query): Promise<Result | null> => {
    if (!userId) return null
    const from = (q.page - 1) * PAGE_SIZE
    let req = supabase
      .from('notifications')
      .select(NOTIFICATION_COLUMNS, { count: 'exact' })
      .eq('recipient_id', userId)
    if (q.filter === 'unread') req = req.is('read_at', null)
    const { data, count, error } = await req
      .order('created_at', { ascending: q.order === 'oldest' })
      .range(from, from + PAGE_SIZE - 1)
    if (error) return null
    const result: Result = { query: q, items: (data ?? []) as unknown as AppNotification[], total: count ?? 0 }
    cache.current.set(keyOf(q), result)
    return result
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  // Reads a page and shows it, unless another was asked for meanwhile.
  const request = useRef(0)
  const load = useCallback(async (q: Query) => {
    const current = ++request.current
    const result = await fetchPage(q)
    if (current !== request.current) return
    if (!result) { setFailed(true); return }
    setFailed(false)
    setShown(result)
    const other: Query = { filter: q.filter === 'all' ? 'unread' : 'all', order: q.order, page: 1 }
    if (!cache.current.has(keyOf(other))) fetchPage(other)
  }, [fetchPage])

  useEffect(() => {
    cache.current.clear()
    setShown(null)
  }, [userId])

  const queryKey = query ? keyOf(query) : null
  useEffect(() => {
    if (!userId || !query) return
    const cached = cache.current.get(keyOf(query))
    if (cached) setShown(cached)
    load(query)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, queryKey])

  // A change elsewhere (a new notification, a read in another tab) makes
  // every kept result stale; a burst of them (marking everything read)
  // makes one re-read.
  const firstVersion = useRef(version)
  useEffect(() => {
    if (version === firstVersion.current) return
    const timer = setTimeout(() => {
      cache.current.clear()
      if (queryRef.current) load(queryRef.current)
    }, 300)
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  const upToDate = !!shown && !!query && keyOf(shown.query) === keyOf(query)
  const total = shown?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // Past the last page (everything on it was just read under "Unread"):
  // step back to the new last page.
  useEffect(() => {
    if (upToDate && query && query.page > pageCount) update({ page: pageCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upToDate, pageCount, query?.page])

  // Reads show at once, on screen and in every kept result.
  const markLocally = (read: (n: AppNotification) => boolean) => {
    const now = new Date().toISOString()
    const apply = (r: Result): Result => ({ ...r, items: r.items.map(n => (!n.read_at && read(n) ? { ...n, read_at: now } : n)) })
    for (const [key, r] of Array.from(cache.current)) cache.current.set(key, apply(r))
    setShown(prev => (prev ? apply(prev) : prev))
  }

  const openItem = (n: AppNotification) => {
    if (n.read_at) return
    markRead([n.id])
    markLocally(p => p.id === n.id)
  }

  const readAll = () => {
    markAllRead()
    markLocally(() => true)
  }

  if (authLoading) return <Loading />
  if (!user) return <SignInRequired />

  const page = query?.page ?? 1
  const shownPage = shown?.query.page ?? 1
  const first = total === 0 ? 0 : (shownPage - 1) * PAGE_SIZE + 1
  const last = Math.min(shownPage * PAGE_SIZE, total)
  const stale = !!shown && !upToDate

  return (
    <div className="flex">
      <Sidebar />
      <div className="flex-1 min-w-0 lg:ml-64 p-6 lg:p-10 max-w-4xl">
        <div className="flex items-end justify-between flex-wrap gap-4 mb-6">
          <div>
            <h1 className="text-3xl font-extrabold text-black">Notifications</h1>
            <p className="text-sm font-medium text-dark-gray mt-1.5">
              {unreadCount > 0 ? `${unreadCount} unread` : 'You’re all caught up'}
            </p>
          </div>
          <button
            type="button"
            onClick={readAll}
            disabled={unreadCount === 0}
            className="btn-secondary !py-2 !px-4 text-sm"
          >
            Mark all as read
          </button>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
          <Segmented
            size="md"
            kind="tab"
            label="Show"
            value={query?.filter}
            options={[{ value: 'all', label: 'All' }, { value: 'unread', label: `Unread${unreadCount > 0 ? ` · ${unreadCount}` : ''}` }]}
            onChange={f => update({ filter: f, page: 1 })}
          />
          <label className="flex items-center gap-2 text-sm font-bold text-black">
            <span className="text-dim">Sort</span>
            <select
              value={query?.order ?? 'newest'}
              onChange={e => update({ order: e.target.value as Order, page: 1 })}
              className="px-3 py-2 bg-white border-2 border-black rounded-lg text-sm font-bold text-black focus:outline-none focus:bg-bright-yellow cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
        </div>

        {failed && shown && (
          <p className="mb-3 text-sm font-semibold text-red" role="alert">
            Couldn’t load these notifications.{' '}
            <button type="button" onClick={() => query && load(query)} className="font-bold underline underline-offset-2 decoration-2 hover:text-black">
              Try again
            </button>
          </p>
        )}

        <div
          className="bg-white border-2 border-black rounded-xl shadow-nb overflow-hidden"
          aria-busy={stale}
          // Dim only if the next result is slow to come, so a quick one
          // doesn't flicker.
          style={{ opacity: stale ? 0.55 : 1, transition: stale ? 'opacity 200ms 150ms' : 'opacity 120ms' }}
        >
          {!shown ? (
            failed ? (
              <div className="px-6 py-14 text-center">
                <p className="text-sm font-extrabold text-black">Couldn’t load your notifications</p>
                <button type="button" onClick={() => query && load(query)} className="mt-3 text-sm font-bold underline underline-offset-2 decoration-2 hover:text-teal">
                  Try again
                </button>
              </div>
            ) : (
              <div aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="flex items-start gap-3 px-5 py-4 border-b border-black/10 last:border-b-0">
                    <span className="w-10 h-10 rounded-full bg-light-gray shrink-0 animate-pulse" />
                    <span className="flex-1 space-y-2 pt-1">
                      <span className="block h-3.5 w-2/3 rounded bg-light-gray animate-pulse" />
                      <span className="block h-3 w-1/2 rounded bg-light-gray animate-pulse" />
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : shown.items.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <span className="mx-auto mb-3 w-14 h-14 rounded-full bg-bright-yellow border-2 border-black flex items-center justify-center">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              </span>
              {shown.query.filter === 'unread' ? (
                <>
                  <p className="text-base font-extrabold text-black">No unread notifications</p>
                  <p className="mt-1 text-sm text-dim">You&apos;re all caught up.</p>
                </>
              ) : (
                <>
                  <p className="text-base font-extrabold text-black">No notifications yet</p>
                  <p className="mt-1 text-sm text-dim max-w-sm mx-auto">
                    Announcements, workspace invitations and update requests on your tasks will appear here.
                  </p>
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-black/10">
              {shown.items.map(n => (
                <li key={n.id}>
                  <NotificationItem n={n} variant="page" onOpen={openItem} />
                </li>
              ))}
            </ul>
          )}
        </div>

        {shown && total > 0 && (
          <div className="flex items-center justify-between flex-wrap gap-4 mt-6">
            <p className="text-sm font-semibold text-dim tabular-nums">
              {first}–{last} of {total.toLocaleString()}
            </p>
            {pageCount > 1 && <Pager page={page} pageCount={pageCount} onPage={p => update({ page: p })} />}
          </div>
        )}
      </div>
    </div>
  )
}
