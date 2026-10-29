'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import Avatar from '@/components/ui/Avatar'

export interface UserResult {
  id: string
  email: string
  display_name: string
  avatar_url: string
}

// Finds the person with exactly the email typed, for inviting them. There is
// deliberately no partial search: matching any part of an email used to let
// anyone signed in list other users' addresses (see migration 060).
const looksLikeEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)

interface UserSearchInputProps {
  /** IDs to exclude from suggestions (already-added members) */
  excludeIds?: string[]
  placeholder?: string
  onSelect: (user: UserResult) => void
  disabled?: boolean
  /** 'modal' = dark inline-style input matching existing modals
   *  'field' = Tailwind .input-field class (class pages, forms) */
  variant?: 'modal' | 'field'
}

export default function UserSearchInput({
  excludeIds = [],
  placeholder = 'Their full email address…',
  onSelect,
  disabled = false,
  variant = 'modal',
}: UserSearchInputProps) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<UserResult[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [focusedIdx, setFocusedIdx] = useState(-1)
  const [alreadyMember, setAlreadyMember] = useState(false)

  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Look the address up once it's complete (debounced 200ms). An answer for
  // text that has since changed is dropped.
  const latestQueryRef = useRef('')
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const q = query.trim()
    latestQueryRef.current = q
    setAlreadyMember(false)
    if (!looksLikeEmail(q)) { setSuggestions([]); setOpen(false); setLoading(false); return }

    debounceRef.current = setTimeout(async () => {
      setLoading(true)
      const { data } = await createClient().rpc('find_user_by_email', { p_email: q })
      if (latestQueryRef.current !== q) return
      const member = !!data && excludeIds.includes(data.id)
      const found = (data && !member ? [data] : []) as UserResult[]
      setAlreadyMember(member)
      setSuggestions(found)
      setOpen(found.length > 0)
      setFocusedIdx(-1)
      setLoading(false)
    }, 200)

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  // Re-filter already-shown suggestions when excludeIds changes (e.g. after a member loads)
  useEffect(() => {
    setSuggestions(prev => {
      const next = prev.filter(u => !excludeIds.includes(u.id))
      if (next.length === 0) setOpen(false)
      return next
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excludeIds.join(',')])

  function handleSelect(user: UserResult) {
    onSelect(user)
    setQuery('')
    setSuggestions([])
    setOpen(false)
    setFocusedIdx(-1)
    inputRef.current?.focus()
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setFocusedIdx(i => Math.min(i + 1, suggestions.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setFocusedIdx(i => Math.max(i - 1, -1))
    } else if (e.key === 'Enter' && focusedIdx >= 0) {
      e.preventDefault()
      handleSelect(suggestions[focusedIdx])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  const inputStyle: React.CSSProperties = variant === 'modal' ? {
    width: '100%',
    boxSizing: 'border-box',
    background: 'var(--color-white)',
    border: '2px solid var(--color-black)',
    borderRadius: 8,
    padding: '10px 36px 10px 13px',
    color: 'var(--color-black)',
    fontFamily: 'Manrope,sans-serif',
    fontSize: 14,
    fontWeight: 600,
    outline: 'none',
  } : {}

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <div style={{ position: 'relative' }}>
        <input
          ref={inputRef}
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (suggestions.length > 0) setOpen(true) }}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          style={variant === 'modal' ? inputStyle : undefined}
          className={variant === 'field' ? 'input-field' : undefined}
        />
        {/* Spinner */}
        {loading && (
          <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
            <div style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid var(--color-black)', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite' }} />
          </div>
        )}
      </div>

      {/* Dropdown */}
      {open && suggestions.length > 0 && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          right: 0,
          marginTop: 6,
          background: 'var(--color-white)',
          border: '2px solid var(--color-black)',
          borderRadius: 8,
          overflow: 'hidden',
          zIndex: 200,
          boxShadow: 'var(--nb-shadow)',
        }}>
          {suggestions.map((u, i) => (
            <button
              key={u.id}
              type="button"
              onMouseDown={e => { e.preventDefault(); handleSelect(u) }}
              onMouseEnter={() => setFocusedIdx(i)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                width: '100%',
                padding: '9px 12px',
                background: i === focusedIdx ? 'var(--color-bright-yellow)' : 'var(--color-white)',
                border: 'none',
                borderBottom: i < suggestions.length - 1 ? '2px solid var(--color-black)' : 'none',
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'background 0.1s',
                fontFamily: 'Manrope,sans-serif',
              }}
            >
              {/* Avatar */}
              <Avatar name={u.display_name || u.email} src={u.avatar_url} size={30} color="var(--color-teal)" textColor="var(--color-white)" />
              {/* Name + email */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, color: 'var(--color-black)', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {u.display_name || u.email}
                </div>
                <div style={{ fontSize: 12, color: 'var(--dim)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {u.email}
                </div>
              </div>
              {/* Indicator */}
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="3" strokeLinecap="round" style={{ flexShrink: 0, opacity: i === focusedIdx ? 1 : 0.3 }}>
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </button>
          ))}
        </div>
      )}

      {/* Hint */}
      {query.trim() && !loading && suggestions.length === 0 && (
        <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', marginTop: 7, paddingLeft: 2 }}>
          {!looksLikeEmail(query.trim())
            ? 'Type their full email address.'
            : alreadyMember
              ? 'They’re already a member.'
              : 'No account with that email — they must have signed in at least once.'}
        </p>
      )}
    </div>
  )
}
