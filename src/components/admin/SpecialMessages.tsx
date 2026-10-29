'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { plainExcerpt } from '@/lib/notifications'
import Loading from '@/components/ui/Loading'
import AnnouncementEditor from './AnnouncementEditor'

// Special messages: announcements the app sends by itself when something
// happens (migration 064). Each can be switched on or off and reworded;
// new words go to whoever gets it next, and people who already got it keep
// what they were sent.

interface SpecialMessage {
  key: string
  enabled: boolean
  announcement_id: string | null
  title: string | null
  body: string | null
  sent_count: number
  read_count: number
}

const ABOUT: Record<string, { name: string; when: string }> = {
  welcome: { name: 'Welcome message', when: 'Sent once to each new account at its first sign-in.' },
}

function MessageCard({ message, onSaved }: { message: SpecialMessage; onSaved: (all: SpecialMessage[]) => void }) {
  const about = ABOUT[message.key] ?? { name: message.key, when: '' }
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(message.title ?? '')
  const [body, setBody] = useState(message.body ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const save = async (next: { title: string; body: string; enabled: boolean }) => {
    setSaving(true)
    setError(null)
    const { data, error } = await createClient().rpc('admin_save_special_message', {
      p_key: message.key,
      p_title: next.title.trim(),
      p_body: next.body.trim(),
      p_enabled: next.enabled,
    })
    setSaving(false)
    if (error) { setError(error.message || 'That didn’t save. Try again.'); return false }
    onSaved(data as SpecialMessage[])
    return true
  }

  const toggle = async () => {
    const enabled = !message.enabled
    if (await save({ title: message.title ?? '', body: message.body ?? '', enabled })) {
      setNotice(enabled ? 'On. Accounts created from now on will get it.' : 'Off. No one gets it until it’s switched back on.')
    }
  }

  const startEditing = () => {
    setTitle(message.title ?? '')
    setBody(message.body ?? '')
    setError(null)
    setNotice(null)
    setEditing(true)
  }

  const saveWords = async () => {
    if (await save({ title, body, enabled: message.enabled })) {
      setEditing(false)
      setNotice('Saved. The next account to get it gets these words.')
    }
  }

  const changed = title.trim() !== (message.title ?? '') || body.trim() !== (message.body ?? '')
  const valid = title.trim() !== '' && body.trim() !== ''

  return (
    <div className="bg-white border-2 border-black rounded-xl shadow-nb overflow-hidden">
      <div className="flex items-start justify-between gap-4 px-5 py-4 border-b-2 border-black/10">
        <div className="min-w-0">
          <p className="text-base font-extrabold text-black">{about.name}</p>
          <p className="mt-0.5 text-sm text-dark-gray">{about.when}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={message.enabled}
          aria-label={`${about.name}: ${message.enabled ? 'on' : 'off'}`}
          onClick={toggle}
          disabled={saving}
          className="shrink-0 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-black disabled:opacity-50"
        >
          {message.enabled ? 'On' : 'Off'}
          <span className={`relative w-11 h-6 rounded-full border-2 border-black transition-colors ${message.enabled ? 'bg-teal' : 'bg-light-gray'}`}>
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white border-2 border-black transition-transform ${message.enabled ? 'translate-x-5' : ''}`} />
          </span>
        </button>
      </div>

      <div className="px-5 py-4">
        {editing ? (
          <>
            <AnnouncementEditor
              id={`special-${message.key}`}
              title={title}
              body={body}
              onTitle={setTitle}
              onBody={setBody}
              disabled={saving}
            />
            <div className="mt-5 flex items-center justify-between flex-wrap gap-3 pt-4 border-t-2 border-black/10">
              <p className={`text-sm font-semibold ${error ? 'text-red' : 'text-dim'}`} role="status">
                {error ?? (message.sent_count > 0 ? 'People who already got it keep the words they were sent.' : '')}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setEditing(false)} disabled={saving} className="btn-ghost text-sm !py-2 !px-4">Cancel</button>
                <button type="button" onClick={saveWords} disabled={saving || !changed || !valid} className="btn-primary text-sm !py-2 !px-5">
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm font-extrabold text-black break-words">{message.title}</p>
            <p className="mt-1 text-sm text-dark-gray line-clamp-2">{plainExcerpt(message.body ?? '', 220)}</p>
            <div className="mt-3 flex items-center justify-between flex-wrap gap-3">
              <p className="text-xs font-bold text-dark-gray tabular-nums">
                Sent to {message.sent_count.toLocaleString()} · Read by {message.read_count.toLocaleString()}
              </p>
              <div className="flex items-center gap-2">
                {message.announcement_id && (
                  <Link href={`/announcements/${message.announcement_id}`} className="btn-ghost text-sm !py-1.5 !px-4">View</Link>
                )}
                <button type="button" onClick={startEditing} className="btn-secondary text-sm !py-1.5 !px-4">Edit</button>
              </div>
            </div>
            {(notice || error) && (
              <p className={`mt-3 text-sm font-semibold ${error ? 'text-red' : 'text-teal'}`} role="status">{error ?? notice}</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default function SpecialMessages() {
  const [messages, setMessages] = useState<SpecialMessage[] | null>(null)
  const [failed, setFailed] = useState(false)

  const load = async () => {
    setFailed(false)
    const { data, error } = await createClient().rpc('admin_special_messages')
    if (error || !data) { setFailed(true); return }
    setMessages(data as SpecialMessage[])
  }

  useEffect(() => { load() }, [])

  return (
    <section aria-label="Special messages">
      <div className="mb-3">
        <h2 className="text-xl font-extrabold text-black">Special messages</h2>
        <p className="mt-0.5 text-sm text-dim">Sent automatically when something happens.</p>
      </div>
      {messages ? (
        <div className="space-y-4">
          {messages.map(m => <MessageCard key={m.key} message={m} onSaved={setMessages} />)}
        </div>
      ) : failed ? (
        <div className="bg-white border-2 border-black rounded-xl px-6 py-10 text-center">
          <p className="text-sm font-extrabold text-black">Couldn’t load special messages</p>
          <button type="button" onClick={load} className="mt-2 text-sm font-bold underline underline-offset-2 decoration-2 hover:text-teal">Try again</button>
        </div>
      ) : <Loading />}
    </section>
  )
}
