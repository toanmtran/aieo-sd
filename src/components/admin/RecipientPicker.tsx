'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

// Choosing who gets an announcement: type part of a name or email for
// suggestions (admin_search_users), or paste a list of emails, which are
// matched exactly (find_user_by_email). Chosen people show as chips.

export interface Recipient {
  id: string
  email: string
  display_name: string | null
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/
const MAX_PASTE = 200

export default function RecipientPicker({ value, onChange, disabled }: {
  value: Recipient[]
  onChange: (next: Recipient[]) => void
  disabled?: boolean
}) {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<Recipient[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [searching, setSearching] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  // Kept current for the async lookups below, which finish after renders.
  const valueRef = useRef(value)
  valueRef.current = value

  useEffect(() => {
    const text = input.trim()
    if (!text) { setSuggestions([]); setOpen(false); return }
    let cancelled = false
    const timer = setTimeout(async () => {
      setSearching(true)
      const { data, error } = await createClient().rpc('admin_search_users', { p_query: text })
      if (cancelled) return
      setSearching(false)
      if (error || !Array.isArray(data)) return
      const chosen = new Set(valueRef.current.map(r => r.id))
      setSuggestions((data as Recipient[]).filter(u => !chosen.has(u.id)))
      setActive(0)
      setOpen(true)
    }, 200)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [input])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [open])

  const add = (people: Recipient[]) => {
    const seen = new Set(valueRef.current.map(r => r.id))
    const fresh = people.filter(p => !seen.has(p.id) && seen.add(p.id))
    if (fresh.length) onChange([...valueRef.current, ...fresh])
    return fresh.length
  }

  const choose = (u: Recipient) => {
    add([u])
    setInput('')
    setSuggestions([])
    setOpen(false)
    setNotice(null)
    inputRef.current?.focus()
  }

  // Exact emails, as pasted or typed in full.
  const resolveEmails = async (emails: string[]) => {
    const unique = Array.from(new Set(emails.map(e => e.toLowerCase()))).slice(0, MAX_PASTE)
    setSearching(true)
    const supabase = createClient()
    const found = await Promise.all(unique.map(async email => {
      const { data } = await supabase.rpc('find_user_by_email', { p_email: email })
      return { email, user: (data as Recipient | null) ?? null }
    }))
    setSearching(false)
    const added = add(found.flatMap(f => (f.user ? [f.user] : [])))
    const missing = found.filter(f => !f.user).map(f => f.email)
    const parts: string[] = []
    if (unique.length > 1 || added) parts.push(`Added ${added} ${added === 1 ? 'person' : 'people'}.`)
    if (missing.length) parts.push(`No account for ${missing.join(', ')}.`)
    setNotice(parts.join(' ') || null)
    return missing.length === 0
  }

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const tokens = e.clipboardData.getData('text').split(/[\s,;<>]+/).filter(Boolean)
    const emails = tokens.filter(t => EMAIL.test(t))
    if (emails.length < 2) return // one address: let it be typed and searched
    e.preventDefault()
    setInput('')
    setOpen(false)
    resolveEmails(emails)
  }

  const onKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault(); setOpen(true); setActive(i => Math.min(i + 1, suggestions.length - 1))
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault(); setActive(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
      const text = input.trim()
      if (!text) { if (e.key !== 'Enter') e.preventDefault(); return }
      e.preventDefault()
      if (open && suggestions[active]) { choose(suggestions[active]); return }
      if (EMAIL.test(text)) {
        if (await resolveEmails([text])) setInput('')
        setOpen(false)
      }
    } else if (e.key === 'Escape') {
      if (open) { e.stopPropagation(); setOpen(false) }
    } else if (e.key === 'Backspace' && !input && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const showList = open && input.trim() !== ''

  return (
    <div ref={rootRef} className="relative">
      <div
        onClick={() => inputRef.current?.focus()}
        className={`flex flex-wrap items-center gap-1.5 min-h-[48px] px-2.5 py-2 bg-white border-2 border-black rounded-lg cursor-text focus-within:shadow-nb-sm transition-shadow ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
      >
        {value.map(r => (
          <span
            key={r.id}
            title={r.display_name ? `${r.display_name} · ${r.email}` : r.email}
            className="inline-flex items-center gap-1 max-w-full pl-2.5 pr-1 py-1 rounded-md bg-lavender border-2 border-black text-xs font-bold text-black"
          >
            <span className="truncate">{r.email}</span>
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onChange(value.filter(v => v.id !== r.id)) }}
              aria-label={`Remove ${r.email}`}
              className="w-5 h-5 shrink-0 flex items-center justify-center rounded hover:bg-black hover:text-white transition-colors"
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={input}
          onChange={e => { setInput(e.target.value); setNotice(null) }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => { if (suggestions.length) setOpen(true) }}
          placeholder={value.length ? 'Add more…' : 'Type a name or email, or paste a list of emails'}
          disabled={disabled}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && suggestions[active] ? `${listId}-${active}` : undefined}
          aria-label="Recipients"
          className="flex-1 min-w-[12rem] px-1.5 py-1 bg-transparent text-sm font-medium text-black placeholder:text-dim focus:outline-none"
        />
        {searching && (
          <span className="w-4 h-4 mr-1 rounded-full border-2 border-black/20 border-t-black animate-spin" aria-label="Searching" />
        )}
      </div>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 max-h-72 overflow-y-auto bg-white border-2 border-black rounded-lg shadow-nb z-20 py-1 animate-slide-down"
        >
          {suggestions.length === 0 ? (
            <li className="px-3.5 py-2.5 text-sm text-dim">
              {searching ? 'Searching…' : EMAIL.test(input.trim()) ? 'Press Enter to look up this email' : 'No one matches'}
            </li>
          ) : suggestions.map((u, i) => (
            <li
              key={u.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); choose(u) }}
              onMouseEnter={() => setActive(i)}
              className={`px-3.5 py-2 cursor-pointer ${i === active ? 'bg-bright-yellow' : ''}`}
            >
              <span className="block text-sm font-bold text-black truncate">{u.display_name || u.email}</span>
              {u.display_name && <span className="block text-xs text-dim truncate">{u.email}</span>}
            </li>
          ))}
        </ul>
      )}

      {notice && <p className="mt-1.5 text-xs font-semibold text-dark-gray" role="status">{notice}</p>}
    </div>
  )
}
