'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { useCreditsToast } from '@/components/ui/CreditsToast'
import { ConfirmModal } from '@/components/ui/Modal'
import Loading from '@/components/ui/Loading'
import Segmented from '@/components/ui/Segmented'
import RecipientPicker, { type Recipient } from '@/components/admin/RecipientPicker'
import AnnouncementEditor from '@/components/admin/AnnouncementEditor'
import SpecialMessages from '@/components/admin/SpecialMessages'

// Admins write an announcement to everyone or to chosen people; it arrives
// as a notification from Admin and has its own page. Below, the special
// messages the app sends by itself, then every announcement sent so far and
// how many recipients have read it. All through database functions that
// check admin rights themselves (migrations 063, 064).

const HISTORY_PAGE = 20
const DRAFT_KEY = 'aieo.announcementDraft'

interface SentAnnouncement {
  id: string
  title: string
  audience: 'all' | 'users'
  recipient_count: number
  read_count: number
  created_at: string
  excerpt: string
  author_name: string | null
  recipients: string[] | null
}

interface History {
  total: number
  everyone: number
  items: SentAnnouncement[]
}

function readDraft(): { title: string; body: string } {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
    if (draft && typeof draft.title === 'string' && typeof draft.body === 'string') return draft
  } catch {}
  return { title: '', body: '' }
}

function people(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? 'person' : 'people'}`
}

export default function AdminAnnouncementsPage() {
  const { user, profile, loading: authLoading } = useAuth()
  const router = useRouter()
  const { showSuccess } = useCreditsToast()

  const [audience, setAudience] = useState<'all' | 'users'>('all')
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  // Bumped on each send, to start the editor afresh.
  const [sentCount, setSentCount] = useState(0)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [tried, setTried] = useState(false)

  const [history, setHistory] = useState<History | null>(null)
  const [historyError, setHistoryError] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => {
    if (authLoading) return
    if (!user) { router.replace('/'); return }
    if (profile && !profile.is_admin) router.replace('/dashboard')
  }, [authLoading, user, profile, router])

  // An unsent draft survives a reload.
  const draftLoaded = useRef(false)
  useEffect(() => {
    const draft = readDraft()
    setTitle(draft.title)
    setBody(draft.body)
    draftLoaded.current = true
  }, [])
  useEffect(() => {
    if (!draftLoaded.current) return
    const timer = setTimeout(() => {
      try {
        if (title || body) localStorage.setItem(DRAFT_KEY, JSON.stringify({ title, body }))
        else localStorage.removeItem(DRAFT_KEY)
      } catch {}
    }, 400)
    return () => clearTimeout(timer)
  }, [title, body])

  const isAdmin = !!profile?.is_admin

  const loadHistory = useCallback(async (offset = 0) => {
    const { data, error } = await createClient().rpc('admin_announcements', { p_limit: HISTORY_PAGE, p_offset: offset })
    if (error || !data) { setHistoryError(true); return }
    setHistoryError(false)
    const page = data as History
    setHistory(prev => (offset === 0 || !prev ? page : { ...page, items: [...prev.items, ...page.items] }))
  }, [])

  useEffect(() => { if (isAdmin) loadHistory(0) }, [isAdmin, loadHistory])

  const titleText = title.trim()
  const bodyText = body.trim()
  const problems = [
    !titleText && 'Add a title.',
    !bodyText && 'Write a message.',
    audience === 'users' && recipients.length === 0 && 'Choose at least one recipient.',
  ].filter(Boolean) as string[]
  const reach = audience === 'all' ? history?.everyone ?? null : recipients.length

  const askToSend = () => {
    setTried(true)
    setError(null)
    if (problems.length === 0) setConfirming(true)
  }

  const send = async () => {
    setSending(true)
    setError(null)
    const { data, error } = await createClient().rpc('admin_send_announcement', {
      p_title: titleText,
      p_body: bodyText,
      p_recipient_ids: audience === 'all' ? null : recipients.map(r => r.id),
    })
    setSending(false)
    if (error) {
      setError(error.message || 'The announcement wasn’t sent. Try again.')
      return
    }
    const count = (data as { recipient_count: number }).recipient_count
    showSuccess({ title: 'Announcement sent', body: `Delivered to ${people(count)}.` })
    setTitle('')
    setBody('')
    setRecipients([])
    setSentCount(c => c + 1)
    setTried(false)
    loadHistory(0)
  }

  if (authLoading || !user || !profile || !isAdmin) return <Loading text="Loading…" />

  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-6 py-10 space-y-10">
      <h1 className="text-3xl font-extrabold text-black">Admin · Announcements</h1>

      {/* ── Composer ── */}
      <section className="bg-white border-2 border-black rounded-2xl shadow-nb p-5 sm:p-7 space-y-6" aria-label="New announcement">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[1.5px] text-black mb-2">To</p>
          <Segmented
            size="md"
            label="Audience"
            value={audience}
            options={[{ value: 'all', label: `Everyone${history ? ` · ${history.everyone.toLocaleString()}` : ''}` }, { value: 'users', label: 'Specific people' }]}
            onChange={setAudience}
          />
          {audience === 'users' && (
            <div className="mt-3">
              <RecipientPicker value={recipients} onChange={setRecipients} disabled={sending} />
              {recipients.length > 0 && (
                <div className="mt-1.5 flex items-center justify-between text-xs font-semibold text-dim">
                  <span>{people(recipients.length)} chosen</span>
                  <button type="button" onClick={() => setRecipients([])} className="font-bold underline underline-offset-2 hover:text-black">Clear all</button>
                </div>
              )}
            </div>
          )}
        </div>

        <AnnouncementEditor
          key={sentCount}
          id="announcement"
          title={title}
          body={body}
          onTitle={setTitle}
          onBody={setBody}
          disabled={sending}
          titlePlaceholder="e.g. New Task 1 charts are live"
          bodyPlaceholder="Write your announcement…"
        />

        <div className="flex items-center justify-between flex-wrap gap-3 pt-2 border-t-2 border-black/10">
          <p className={`text-sm font-semibold ${error || (tried && problems.length) ? 'text-red' : 'text-dim'}`} role="status">
            {error
              ?? (tried && problems.length ? problems.join(' ') : null)
              ?? (reach == null ? '' : audience === 'all'
                ? `Goes to everyone: ${people(reach)}.`
                : reach ? `Goes to ${people(reach)}.` : 'Choose who gets it.')}
          </p>
          <button type="button" onClick={askToSend} disabled={sending} className="btn-primary text-sm !py-2.5 !px-6">
            {sending ? 'Sending…' : 'Send announcement'}
          </button>
        </div>
      </section>

      <ConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={send}
        title={audience === 'all' ? 'Send to everyone?' : `Send to ${people(recipients.length)}?`}
        message={`“${titleText}” will arrive as a notification for ${
          audience === 'all' ? `all ${people(history?.everyone ?? 0)}` : people(recipients.length)
        }. Announcements can’t be unsent.`}
        confirmText="Send"
      />

      <SpecialMessages />

      {/* ── Sent ── */}
      <section aria-label="Sent announcements">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-xl font-extrabold text-black">Sent</h2>
          {history && history.total > 0 && <span className="text-sm font-semibold text-dim tabular-nums">{history.total.toLocaleString()} total</span>}
        </div>

        {!history ? (
          historyError ? (
            <div className="bg-white border-2 border-black rounded-xl px-6 py-10 text-center">
              <p className="text-sm font-extrabold text-black">Couldn’t load sent announcements</p>
              <button type="button" onClick={() => loadHistory(0)} className="mt-2 text-sm font-bold underline underline-offset-2 decoration-2 hover:text-teal">Try again</button>
            </div>
          ) : <Loading />
        ) : history.items.length === 0 ? (
          <div className="bg-white border-2 border-black rounded-xl px-6 py-10 text-center">
            <p className="text-sm font-extrabold text-black">Nothing sent yet</p>
            <p className="mt-1 text-sm text-dim">Announcements you send will be listed here with how many people have read them.</p>
          </div>
        ) : (
          <>
            <ul className="bg-white border-2 border-black rounded-xl shadow-nb overflow-hidden divide-y divide-black/10">
              {history.items.map(a => {
                const readShare = a.recipient_count ? a.read_count / a.recipient_count : 0
                return (
                  <li key={a.id} className="px-5 py-4">
                    <div className="flex items-start justify-between gap-4">
                      <Link href={`/announcements/${a.id}`} className="text-base font-extrabold text-black hover:underline underline-offset-2 decoration-2 break-words min-w-0">
                        {a.title}
                      </Link>
                      <time dateTime={a.created_at} className="shrink-0 text-xs font-bold text-dim whitespace-nowrap pt-1" title={new Date(a.created_at).toLocaleString()}>
                        {new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </time>
                    </div>
                    {a.excerpt && <p className="mt-1 text-sm text-dark-gray line-clamp-2">{a.excerpt}</p>}
                    <div className="mt-3 flex items-center flex-wrap gap-x-4 gap-y-2 text-xs font-bold text-dark-gray">
                      {a.audience === 'all' ? (
                        <span className="px-2 py-0.5 rounded-md border-2 border-black bg-golden-yellow text-black">Everyone</span>
                      ) : (
                        <details className="group">
                          <summary className="list-none cursor-pointer inline-flex items-center gap-1 px-2 py-0.5 rounded-md border-2 border-black bg-lavender text-black">
                            {people(a.recipient_count)}
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" className="transition-transform group-open:rotate-180"><polyline points="6 9 12 15 18 9"/></svg>
                          </summary>
                          <p className="mt-2 text-xs font-medium text-dark-gray break-words">{(a.recipients ?? []).join(', ')}</p>
                        </details>
                      )}
                      <span className="inline-flex items-center gap-2" title={`${a.read_count} of ${a.recipient_count} have opened it`}>
                        <span className="w-20 h-2 rounded-full bg-light-gray border border-black overflow-hidden" aria-hidden="true">
                          <span className="block h-full bg-teal" style={{ width: `${Math.round(readShare * 100)}%` }} />
                        </span>
                        Read by {a.read_count.toLocaleString()} of {a.recipient_count.toLocaleString()}
                      </span>
                      {a.author_name && <span className="text-dim">by {a.author_name}</span>}
                    </div>
                  </li>
                )
              })}
            </ul>
            {history.items.length < history.total && (
              <div className="mt-5 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={async () => { setLoadingMore(true); await loadHistory(history.items.length); setLoadingMore(false) }}
                  className="btn-secondary text-sm !py-2 !px-5"
                >
                  {loadingMore ? 'Loading…' : 'Show more'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
