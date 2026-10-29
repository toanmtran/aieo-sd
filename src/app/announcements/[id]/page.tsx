'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { ADMIN_SENDER } from '@/lib/notifications'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import AnnouncementBody from '@/components/notifications/AnnouncementBody'
import Loading from '@/components/ui/Loading'
import { SignInRequired } from '@/components/ui/AccessDenied'

// One announcement, on its own: from Admin, when, and the message.
// Recipients (and admins) can read it; opening it marks it read.

interface Announcement {
  id: string
  title: string
  body: string
  created_at: string
}

export default function AnnouncementPage() {
  const { id } = useParams<{ id: string }>()
  const { user, loading: authLoading } = useAuth()
  const { markRead } = useNotifications()
  const [announcement, setAnnouncement] = useState<Announcement | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')

  useEffect(() => {
    if (!user) return
    let cancelled = false
    const supabase = createClient()
    Promise.all([
      supabase.from('announcements')
        .select('id, title, body, created_at')
        .eq('id', id).maybeSingle(),
      supabase.from('notifications').select('id, read_at')
        .eq('announcement_id', id).eq('recipient_id', user.id).maybeSingle(),
    ]).then(([a, n]) => {
      if (cancelled) return
      if (!a.data) { setState('missing'); return }
      setAnnouncement(a.data as Announcement)
      setState('ready')
      if (n.data && !n.data.read_at) markRead([n.data.id])
    })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id])

  if (authLoading) return <Loading />
  if (!user) return <SignInRequired />

  return (
    <div className="max-w-2xl mx-auto px-5 sm:px-6 py-10 sm:py-14">
      <Link
        href="/notifications"
        className="inline-flex items-center gap-1.5 text-sm font-bold text-dark-gray hover:text-black transition-colors"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
        Notifications
      </Link>

      {state === 'loading' && <Loading />}

      {state === 'missing' && (
        <div className="mt-6 bg-white border-2 border-black rounded-2xl shadow-nb px-6 py-14 text-center">
          <p className="text-lg font-extrabold text-black">This announcement isn’t available</p>
          <p className="mt-1.5 text-sm text-dim">It may have been removed, or it wasn’t sent to you.</p>
        </div>
      )}

      {state === 'ready' && announcement && (
        <article className="mt-6 bg-white border-2 border-black rounded-2xl shadow-nb p-6 sm:p-10 animate-fade-in">
          <p className="text-xs font-extrabold uppercase tracking-[1.5px] text-dim">Announcement</p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-black leading-tight break-words">{announcement.title}</h1>

          <div className="mt-5 flex items-center gap-3">
            <img src={ADMIN_SENDER.avatarUrl} alt="" className="w-10 h-10" />
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-black">{ADMIN_SENDER.name}</p>
              <time dateTime={announcement.created_at} className="block text-xs font-semibold text-dim">
                {new Date(announcement.created_at).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </time>
            </div>
          </div>

          <div className="mt-6 pt-6 border-t-2 border-black/10">
            <AnnouncementBody text={announcement.body} />
          </div>
        </article>
      )}
    </div>
  )
}
