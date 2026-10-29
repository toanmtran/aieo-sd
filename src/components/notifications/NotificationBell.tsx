'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { RECENT_LIMIT, unreadBadge, type AppNotification } from '@/lib/notifications'
import { useNotifications } from './NotificationsProvider'
import NotificationItem from './NotificationItem'

// The navbar's bell: the unread count on a badge, and a dropdown with the
// latest few. Opening one marks it read; the full history is on
// /notifications.

export default function NotificationBell() {
  const { unreadCount, recent, recentLoaded, markRead, markAllRead } = useNotifications()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const pathname = usePathname()

  useEffect(() => { setOpen(false) }, [pathname])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const openItem = (n: AppNotification) => {
    if (!n.read_at) markRead([n.id])
    setOpen(false)
  }

  const label = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'

  return (
    <div ref={rootRef} className="relative w-14 sm:w-28 shrink-0 flex items-stretch">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="true"
        title="Notifications"
        className={`w-full flex items-center justify-center transition-colors ${open ? 'bg-bright-yellow' : 'hover:bg-bright-yellow'}`}
      >
        <span className="relative">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="text-black">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          {unreadCount > 0 && (
            <span
              className="absolute -top-2 -right-2.5 min-w-[20px] h-5 px-1 rounded-full bg-red text-white border-2 border-black text-[11px] font-extrabold leading-none flex items-center justify-center tabular-nums"
              aria-hidden="true"
            >
              {unreadBadge(unreadCount)}
            </span>
          )}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-2 sm:right-3 top-full mt-2 w-[min(24rem,calc(100vw-1rem))] max-h-[calc(100dvh-6.5rem)] flex flex-col bg-white border-2 border-black rounded-xl shadow-nb overflow-hidden animate-slide-down z-50"
        >
          <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b-2 border-black">
            <p className="text-base font-extrabold text-black">
              Notifications
              {unreadCount > 0 && <span className="ml-2 text-xs font-bold text-dim">{unreadCount} unread</span>}
            </p>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="text-xs font-bold text-black underline underline-offset-2 decoration-2 hover:text-teal focus-visible:outline-none focus-visible:text-teal"
              >
                Mark all as read
              </button>
            )}
          </div>

          {!recentLoaded ? (
            <div aria-hidden="true">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="flex items-start gap-3 px-4 py-3 border-b border-black/10 last:border-b-0">
                  <span className="w-9 h-9 rounded-full bg-light-gray shrink-0 animate-pulse" />
                  <span className="flex-1 space-y-2 pt-1">
                    <span className="block h-3 w-3/4 rounded bg-light-gray animate-pulse" />
                    <span className="block h-3 w-1/2 rounded bg-light-gray animate-pulse" />
                  </span>
                </div>
              ))}
            </div>
          ) : recent.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <span className="mx-auto mb-3 w-12 h-12 rounded-full bg-bright-yellow border-2 border-black flex items-center justify-center">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
              </span>
              <p className="text-sm font-extrabold text-black">You&apos;re all caught up</p>
              <p className="mt-1 text-xs text-dim">New announcements, invitations and update requests will show up here.</p>
            </div>
          ) : (
            <ul className="min-h-0 overflow-y-auto overscroll-contain divide-y divide-black/10">
              {recent.slice(0, RECENT_LIMIT).map(n => (
                <li key={n.id}>
                  <NotificationItem n={n} variant="menu" onOpen={openItem} />
                </li>
              ))}
            </ul>
          )}

          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="shrink-0 block px-4 py-3 border-t-2 border-black text-center text-sm font-extrabold text-black hover:bg-bright-yellow focus-visible:outline-none focus-visible:bg-bright-yellow transition-colors"
          >
            View all notifications
          </Link>
        </div>
      )}
    </div>
  )
}
