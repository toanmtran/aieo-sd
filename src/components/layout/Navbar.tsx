'use client'

import { useAuth } from '@/components/auth/AuthProvider'
import SignInButton from '@/components/auth/SignInButton'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, useRef, useEffect } from 'react'
import SearchBar from '@/components/home/SearchBar'
import NotificationBell from '@/components/notifications/NotificationBell'
import { readAhead } from '@/lib/my-data'

export default function Navbar() {
  const { user, profile, loading, signOut } = useAuth()
  // The session already carries the Google name and picture, so show those
  // until the profile row (the source of truth) has loaded.
  const displayName = profile?.display_name || user?.user_metadata?.full_name || user?.user_metadata?.name || ''
  const avatarUrl = profile?.avatar_url || user?.user_metadata?.avatar_url || user?.user_metadata?.picture || ''
  const email = profile?.email || user?.email || ''
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('click', handleClickOutside)
    return () => document.removeEventListener('click', handleClickOutside)
  }, [])

  // Standalone full-screen page — no site chrome.
  if (pathname === '/maintenance') return null

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-off-white border-b-2 border-black">
      <div className="h-20 flex items-stretch font-urbanist">
        {/* 1. Empty left margin */}
        <div className="w-8 sm:w-20 shrink-0 border-r-2 border-black" />

        {/* 2. Aieo */}
        <Link
          href="/"
          className="flex items-center px-5 sm:px-7 shrink-0 border-r-2 border-black hover:bg-bright-yellow transition-colors"
        >
          <span className="text-2xl text-black font-normal tracking-tight">Aieo</span>
        </Link>

        {/* 3. Search — longest section */}
        <div className="flex-1 min-w-0 flex items-center px-3 sm:px-5 border-r-2 border-black">
          <SearchBar compact pill />
        </div>

        {/* 4. Create a Task */}
        <Link
          href="/task/create"
          className="hidden sm:flex items-center gap-2 px-6 shrink-0 border-r-2 border-black text-black hover:bg-bright-yellow transition-colors"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span className="text-base font-medium whitespace-nowrap">Create a Task</span>
        </Link>

        {/* 5. User profile — signed-out sign-in button is hidden on mobile
            (the homepage's centre sign-in button covers mobile). */}
        <div className={`relative items-stretch shrink-0 border-r-2 border-black ${user ? 'flex' : 'hidden sm:flex'}`} ref={menuRef}>
          {user ? (
            <>
              <button
                onClick={() => {
                  // The menu leads to the dashboard: read it ahead now.
                  if (!menuOpen) readAhead(user.id, ['dashboard'])
                  setMenuOpen(!menuOpen)
                }}
                className="flex items-center gap-2.5 px-5 hover:bg-bright-yellow transition-colors"
              >
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={displayName}
                    className="w-9 h-9 rounded-full object-cover border-2 border-black"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-pink border-2 border-black flex items-center justify-center text-black text-sm font-bold">
                    {displayName[0] || '?'}
                  </div>
                )}
                <span className="hidden md:block text-base font-medium text-black max-w-[140px] truncate">
                  {displayName}
                </span>
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-full mt-2 w-56 bg-white border-2 border-black rounded-xl shadow-nb p-2 animate-slide-down z-50">
                  <div className="px-3 py-2 border-b-2 border-black mb-2">
                    <p className="text-sm font-extrabold text-black truncate">{displayName}</p>
                    <p className="text-xs text-dim truncate">{email}</p>
                  </div>
                  <Link href="/dashboard" className="sidebar-link text-sm" onClick={() => setMenuOpen(false)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" />
                    </svg>
                    Dashboard
                  </Link>
                  <Link href="/task/create" className="sidebar-link text-sm sm:hidden" onClick={() => setMenuOpen(false)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Create Task
                  </Link>
                  <button onClick={signOut} className="sidebar-link text-sm w-full text-left mt-0.5 hover:!bg-red hover:!text-white">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    Sign Out
                  </button>
                </div>
              )}
            </>
          ) : (
            !loading && (
              <div className="flex items-center px-5">
                <SignInButton className="text-sm !py-2 !px-5" />
              </div>
            )
          )}
        </div>

        {/* 6. Notifications when signed in, otherwise an empty right margin */}
        {user ? <NotificationBell /> : <div className="w-8 sm:w-20 shrink-0" />}
      </div>
    </nav>
  )
}
