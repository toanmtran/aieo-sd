'use client'

import { useAuth } from '@/components/auth/AuthProvider'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useIsSubscribed } from '@/lib/use-subscription'
import { readAhead, whenIdle, type MyPage } from '@/lib/my-data'

export default function Sidebar() {
  const { user, profile } = useAuth()
  const pathname = usePathname()
  const [isOpen, setIsOpen] = useState(false)
  const isSubscribed = useIsSubscribed(user?.id)
  const userId = user?.id

  // The pages linked here open at once: their data is read once this page
  // is idle, and again (if it's getting old) when the pointer rests on a link.
  useEffect(() => {
    if (!userId) return
    return whenIdle(() => readAhead(userId, isSubscribed ? ['dashboard', 'usage'] : ['dashboard']))
  }, [userId, isSubscribed])
  const readAheadOn = (page: MyPage) => ({
    onPointerEnter: () => userId && readAhead(userId, [page]),
    onFocus: () => userId && readAhead(userId, [page]),
  })

  if (!user) return null

  const isActive = (path: string) => pathname === path || pathname?.startsWith(path + '/')

  return (
    <>
      {/* Mobile toggle */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="fixed bottom-6 left-6 z-40 lg:hidden w-12 h-12 rounded-lg bg-golden-yellow text-black border-2 border-black shadow-nb flex items-center justify-center active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          {isOpen ? (
            <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>
          ) : (
            <><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></>
          )}
        </svg>
      </button>

      {/* Overlay on mobile */}
      {isOpen && (
        <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setIsOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed top-20 left-0 bottom-0 w-64 z-30
        bg-lavender
        border-r-[3px] border-black
        flex flex-col overflow-hidden
        transition-transform duration-300
        lg:translate-x-0
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
        <div className="p-4 space-y-1 flex-1 overflow-y-auto overflow-x-hidden">
          <Link
            href="/dashboard"
            className={`sidebar-link ${isActive('/dashboard') ? 'active' : ''}`}
            onClick={() => setIsOpen(false)}
            {...readAheadOn('dashboard')}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
            </svg>
            Dashboard
          </Link>

          {isSubscribed && (
            <Link
              href="/usage"
              className={`sidebar-link ${isActive('/usage') ? 'active' : ''}`}
              onClick={() => setIsOpen(false)}
              {...readAheadOn('usage')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v5l3 2"/>
              </svg>
              AI usage
            </Link>
          )}

          {/* Admin Section — only rendered when profile.is_admin is true.
              The admin pages read through database functions that check
              is_admin themselves, so a tampered client gets nothing. */}
          {profile?.is_admin && (
            <div className="pt-4">
              <div className="px-3 mb-2 text-xs font-extrabold tracking-[1.5px] uppercase text-black">
                Admin
              </div>
              <Link
                href="/admin"
                className={`sidebar-link ${pathname === '/admin' || isActive('/admin/users') ? 'active' : ''}`}
                onClick={() => setIsOpen(false)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M3 3v18h18"/><path d="M7 14l4-4 4 4 6-6"/>
                </svg>
                <span className="truncate">Usage stats</span>
              </Link>
              <Link
                href="/admin/announcements"
                className={`sidebar-link ${isActive('/admin/announcements') ? 'active' : ''}`}
                onClick={() => setIsOpen(false)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a3 3 0 0 1 0 6"/><path d="M19 6a7 7 0 0 1 0 12"/>
                </svg>
                <span className="truncate">Announcements</span>
              </Link>
            </div>
          )}
        </div>
        <div className="border-t-2 border-black py-5 text-center flex-shrink-0 bg-lavender">
          <p className="text-xs font-semibold text-black flex items-center justify-center gap-1.5">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
            aieo.space.info@gmail.com
          </p>
        </div>
      </aside>
    </>
  )
}
