'use client'

import { useState, useEffect, useRef } from 'react'
import { searchVocabTags } from '@/lib/tag-search'

export interface VocabTagValue {
  id?: string
  name: string
}

interface VocabTagSuggestion {
  id: string
  name: string
}

const OFFENSIVE_TERMS = [
  'fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'fag', 'kike',
  'spic', 'chink', 'wetback', 'retard', 'bitch', 'whore', 'slut',
  'bastard', 'asshole', 'dickhead', 'motherfucker',
]

function containsOffensiveTerm(text: string): boolean {
  const lower = text.toLowerCase().replace(/[^a-z\s]/g, '')
  return OFFENSIVE_TERMS.some(w => lower.split(/\s+/).includes(w) || lower.includes(w))
}

function validateVocabTag(raw: string): { ok: false; error: string } | { ok: true; name: string } {
  const name = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!name) return { ok: false, error: 'Tag cannot be empty' }
  if (name.split(' ').length > 3) return { ok: false, error: 'A tag must be 3 words or fewer' }
  if (containsOffensiveTerm(name)) return { ok: false, error: 'This tag contains an unallowed term' }
  return { ok: true, name }
}

interface VocabTagInputProps {
  value: VocabTagValue[]
  onChange: (tags: VocabTagValue[]) => void
  maxTags?: number
  placeholder?: string
  /** If true, only allows selecting existing tags (no new creation) */
  selectOnly?: boolean
}

export default function VocabTagInput({
  value,
  onChange,
  maxTags = 5,
  placeholder = 'Add a tag…',
  selectOnly = false,
}: VocabTagInputProps) {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<VocabTagSuggestion[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [focusedIdx, setFocusedIdx] = useState(-1)
  const [loading, setLoading] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setIsOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!input.trim()) { setSuggestions([]); setIsOpen(false); return }
    debounceRef.current = setTimeout(async () => {
      setLoading(true)
      try {
        const data = await searchVocabTags(input.trim())
        if (data) {
          const selectedNames = new Set(value.map(t => t.name))
          setSuggestions(data.filter(s => !selectedNames.has(s.name)))
          setIsOpen(true)
          setFocusedIdx(-1)
        }
      } catch { /* silently ignore */ }
      setLoading(false)
    }, 200)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [input, value])

  function showError(msg: string) {
    setErrorMsg(msg)
    if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current)
    errorTimeoutRef.current = setTimeout(() => setErrorMsg(null), 3000)
  }

  function commitTag(raw: string) {
    if (value.length >= maxTags) { showError(`Max ${maxTags} tags per phrase`); return }
    const result = validateVocabTag(raw)
    if (!result.ok) { showError(result.error); return }
    const { name } = result
    if (value.some(t => t.name === name)) { showError('Tag already added'); return }
    const existing = suggestions.find(s => s.name === name)
    onChange([...value, existing ? { id: existing.id, name: existing.name } : { name }])
    setInput('')
    setSuggestions([])
    setIsOpen(false)
    setErrorMsg(null)
    inputRef.current?.focus()
  }

  function selectSuggestion(s: VocabTagSuggestion) {
    if (value.length >= maxTags) { showError(`Max ${maxTags} tags per phrase`); return }
    if (value.some(t => t.name === s.name)) { showError('Tag already added'); return }
    onChange([...value, { id: s.id, name: s.name }])
    setInput('')
    setSuggestions([])
    setIsOpen(false)
    setErrorMsg(null)
    inputRef.current?.focus()
  }

  function removeTag(name: string) {
    onChange(value.filter(t => t.name !== name))
  }

  const trimmedInput = input.trim().toLowerCase().replace(/\s+/g, ' ')
  const canCreate = !selectOnly && trimmedInput.length > 0 && !suggestions.some(s => s.name === trimmedInput) && value.length < maxTags
  const totalOptions = suggestions.length + (canCreate ? 1 : 0)

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'Enter' || e.key === ',') && isOpen) {
      e.preventDefault()
      if (focusedIdx >= 0 && focusedIdx < suggestions.length) selectSuggestion(suggestions[focusedIdx])
      else if (canCreate && focusedIdx === suggestions.length) commitTag(input)
      else if (input.trim() && !selectOnly) commitTag(input)
    } else if (e.key === 'Enter' && !isOpen && input.trim() && !selectOnly) {
      e.preventDefault()
      commitTag(input)
    } else if (e.key === 'Backspace' && !input && value.length > 0) {
      removeTag(value[value.length - 1].name)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setFocusedIdx(i => Math.min(i + 1, totalOptions - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setFocusedIdx(i => Math.max(i - 1, -1))
    } else if (e.key === 'Escape') {
      setIsOpen(false)
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <div
        className="input-field flex flex-wrap gap-1.5 cursor-text min-h-[44px] py-2"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map(tag => (
          <span
            key={tag.name}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[rgba(69,188,169,0.15)] border border-[rgba(69,188,169,0.3)] text-teal text-xs font-medium shrink-0"
          >
            {tag.name}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); removeTag(tag.name) }}
              className="text-teal/50 hover:text-teal transition-colors ml-0.5 leading-none"
              aria-label={`Remove tag ${tag.name}`}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => { setInput(e.target.value); setErrorMsg(null) }}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (suggestions.length > 0) setIsOpen(true) }}
          placeholder={value.length === 0 ? placeholder : ''}
          className="flex-1 bg-transparent outline-none text-sm min-w-[100px] text-text placeholder:text-dim"
          autoComplete="off"
          spellCheck={false}
        />
        {loading && (
          <div className="flex items-center self-center">
            <div className="w-3 h-3 border-2 border-dim border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>

      {errorMsg && <p className="text-xs text-red mt-1">{errorMsg}</p>}

      {isOpen && totalOptions > 0 && (
        <div className="nb-scroll absolute top-full left-0 right-0 mt-1 glass-card-flat py-1 z-50 max-h-52 overflow-y-auto shadow-lg">
          {suggestions.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onMouseDown={e => { e.preventDefault(); selectSuggestion(s) }}
              onMouseEnter={() => setFocusedIdx(i)}
              className={`w-full text-left px-3 py-2 text-sm transition-colors ${i === focusedIdx ? 'bg-[rgba(255,255,255,0.08)]' : 'hover:bg-[rgba(255,255,255,0.05)]'}`}
            >
              <span className="text-text/80">{s.name}</span>
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              onMouseDown={e => { e.preventDefault(); commitTag(input) }}
              onMouseEnter={() => setFocusedIdx(suggestions.length)}
              className={`w-full text-left px-3 py-2 flex items-center gap-2 text-sm transition-colors ${suggestions.length > 0 ? 'border-t border-[rgba(255,255,255,0.06)]' : ''} ${focusedIdx === suggestions.length ? 'bg-[rgba(255,255,255,0.08)]' : 'hover:bg-[rgba(255,255,255,0.05)]'}`}
            >
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[rgba(255,255,255,0.07)] border border-[rgba(255,255,255,0.12)] text-dim uppercase tracking-wide shrink-0">New</span>
              <span className="text-dim">{trimmedInput}</span>
            </button>
          )}
        </div>
      )}

      {!selectOnly && (
        <p className="text-[11px] text-dim/60 mt-1.5">
          Press <kbd className="px-1 py-0.5 rounded bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.1)] text-[10px]">Enter</kbd> to add · max {maxTags} tags · 3 words each
        </p>
      )}
    </div>
  )
}
