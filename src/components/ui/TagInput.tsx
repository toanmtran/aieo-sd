'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getTagKind, tagKindChipClass } from '@/lib/tag-kinds'

export interface TagValue {
  id?: string
  name: string
}

interface TagSuggestion {
  id: string
  name: string
  task_count: number
}

// ─── Simple profanity guard ───────────────────────────────────────────────────
// A lightweight check on the most common offensive terms. Fast O(n) scan.
const OFFENSIVE_TERMS = [
  'fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'fag', 'kike',
  'spic', 'chink', 'wetback', 'retard', 'bitch', 'whore', 'slut',
  'bastard', 'asshole', 'dickhead', 'motherfucker',
]

// Tags that are not meaningful as topic/type descriptors
const DISALLOWED_TAGS = ['task 1', 'task 2', 'task1', 'task2']

function containsOffensiveTerm(text: string): boolean {
  const lower = text.toLowerCase().replace(/[^a-z\s]/g, '')
  return OFFENSIVE_TERMS.some(w => lower.split(/\s+/).includes(w) || lower.includes(w))
}

function validateTagName(raw: string): { ok: false; error: string } | { ok: true; name: string } {
  const name = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s+$/, '')
  if (!name) return { ok: false, error: 'Tag cannot be empty' }
  const words = name.split(' ')
  if (words.length > 3) return { ok: false, error: 'A tag must be 3 words or fewer' }
  if (DISALLOWED_TAGS.includes(name)) return { ok: false, error: '"Task 1" and "Task 2" are not valid tags — use topic or chart type tags instead' }
  if (containsOffensiveTerm(name)) return { ok: false, error: 'This tag contains an unallowed term' }
  return { ok: true, name }
}

// ─── TagInput ─────────────────────────────────────────────────────────────────

interface TagInputProps {
  value: TagValue[]
  onChange: (tags: TagValue[]) => void
  placeholder?: string
  /** If true, only allows selecting existing tags (no new tag creation) */
  selectOnly?: boolean
}

export default function TagInput({
  value,
  onChange,
  placeholder = 'Add a tag…',
  selectOnly = false,
}: TagInputProps) {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [focusedIdx, setFocusedIdx] = useState(-1)
  const [loading, setLoading] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout>>()

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Fetch suggestions when input changes (query Supabase directly — no API route needed)
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!input.trim()) {
      setSuggestions([])
      setIsOpen(false)
      return
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true)
      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('tags')
          .select('id, name, task_count')
          .ilike('name', `%${input.trim()}%`)
          .order('task_count', { ascending: false })
          .limit(8)
        if (data) {
          const selectedNames = new Set(value.map(t => t.name))
          setSuggestions(data.filter((s: TagSuggestion) => !selectedNames.has(s.name)))
          setIsOpen(true)
          setFocusedIdx(-1)
        }
      } catch {
        // silently ignore
      }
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
    const result = validateTagName(raw)
    if (!result.ok) { showError(result.error); return }
    const { name } = result

    if (value.some(t => t.name === name)) {
      showError('Tag already added')
      return
    }

    // Find matching suggestion (exact name match)
    const existing = suggestions.find(s => s.name === name)
    onChange([...value, existing ? { id: existing.id, name: existing.name } : { name }])
    setInput('')
    setSuggestions([])
    setIsOpen(false)
    setErrorMsg(null)
    inputRef.current?.focus()
  }

  function selectSuggestion(s: TagSuggestion) {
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

  // Whether "create new" row should appear
  const trimmedInput = input.trim().toLowerCase().replace(/\s+/g, ' ')
  const canCreate = !selectOnly && trimmedInput.length > 0 && !suggestions.some(s => s.name === trimmedInput)

  // Total options (suggestions + optional create-new row)
  const totalOptions = suggestions.length + (canCreate ? 1 : 0)

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'Enter' || e.key === ',') && isOpen) {
      e.preventDefault()
      if (focusedIdx >= 0 && focusedIdx < suggestions.length) {
        selectSuggestion(suggestions[focusedIdx])
      } else if (canCreate && focusedIdx === suggestions.length) {
        commitTag(input)
      } else if (input.trim()) {
        // Nothing focused: commit what's typed (if select-only, ignore)
        if (!selectOnly) commitTag(input)
      }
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
      {/* Input area with tag chips */}
      <div
        className="input-field flex flex-wrap gap-1.5 cursor-text min-h-[48px] py-2"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map(tag => (
          <span
            key={tag.name}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border-2 text-sm font-bold shrink-0 ${tagKindChipClass(getTagKind(tag.name))}`}
          >
            {tag.name}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); removeTag(tag.name) }}
              className="opacity-60 hover:opacity-100 transition-opacity ml-0.5 leading-none"
              aria-label={`Remove tag ${tag.name}`}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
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
          className="flex-1 bg-transparent outline-none text-base font-medium min-w-[100px] text-black placeholder:text-dim"
          autoComplete="off"
          spellCheck={false}
        />
        {loading && (
          <div className="flex items-center self-center">
            <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>

      {errorMsg && (
        <p className="text-sm font-bold text-red mt-1.5">{errorMsg}</p>
      )}

      {/* Suggestions dropdown */}
      {isOpen && totalOptions > 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 border-2 border-black bg-white shadow-nb py-1 z-50 max-h-60 overflow-y-auto">
          {suggestions.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onMouseDown={e => { e.preventDefault(); selectSuggestion(s) }}
              onMouseEnter={() => setFocusedIdx(i)}
              className={`w-full text-left px-3 py-2.5 flex items-center justify-between text-base font-medium transition-colors ${
                i === focusedIdx ? 'bg-bright-yellow' : 'hover:bg-off-white'
              }`}
            >
              <span className="text-black">{s.name}</span>
              <span className="text-xs font-bold text-dim ml-2 shrink-0 tabular-nums">{s.task_count} task{s.task_count !== 1 ? 's' : ''}</span>
            </button>
          ))}

          {/* Create new tag row */}
          {canCreate && (
            <button
              type="button"
              onMouseDown={e => { e.preventDefault(); commitTag(input) }}
              onMouseEnter={() => setFocusedIdx(suggestions.length)}
              className={`w-full text-left px-3 py-2.5 flex items-center gap-2 text-base font-medium transition-colors ${
                suggestions.length > 0 ? 'border-t-2 border-black' : ''
              } ${focusedIdx === suggestions.length ? 'bg-bright-yellow' : 'hover:bg-off-white'}`}
            >
              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded border-2 border-black bg-pink text-black uppercase tracking-wide shrink-0">
                New
              </span>
              <span className="text-black">{trimmedInput}</span>
            </button>
          )}
        </div>
      )}

      {!selectOnly && (
        <p className="text-sm font-medium text-dim mt-2">
          Multiple tags allowed · each tag must be 3 words or fewer
        </p>
      )}
    </div>
  )
}
