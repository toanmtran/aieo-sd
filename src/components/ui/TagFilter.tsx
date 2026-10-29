'use client'

import { useEffect, useRef, useState } from 'react'

export interface TagOption {
  id: string
  name: string
  /** How many items have it, shown beside the name when given. */
  count?: number
}

// Picks tags to filter a list by. Only existing tags can be picked: typing
// asks `search` for the ones whose names contain the text; the arrow keys
// and Enter pick one, and each picked tag shows as a chip with a remove
// button.
export default function TagFilter({ selected, onAdd, onRemove, search, placeholder, inputClassName = 'w-full sm:w-48', inputFirst = false }: {
  selected: string[]
  onAdd: (name: string) => void
  onRemove: (name: string) => void
  search: (text: string) => Promise<TagOption[] | null>
  placeholder: string
  /** The input's width. */
  inputClassName?: string
  /** The input before the chips rather than after them. */
  inputFirst?: boolean
}) {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<TagOption[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [focusedIdx, setFocusedIdx] = useState(-1)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setIsOpen(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!input.trim()) { setSuggestions([]); setIsOpen(false); return }
    debounceRef.current = setTimeout(async () => {
      setLoading(true)
      try {
        const found = await search(input.trim())
        if (found) {
          setSuggestions(found.filter(s => !selected.includes(s.name)))
          setIsOpen(true)
          setFocusedIdx(-1)
        }
      } catch { /* no suggestions this time */ }
      setLoading(false)
    }, 200)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [input, selected, search])

  function select(name: string) {
    onAdd(name)
    setInput('')
    setSuggestions([])
    setIsOpen(false)
    inputRef.current?.focus()
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setFocusedIdx(i => Math.min(i + 1, suggestions.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFocusedIdx(i => Math.max(i - 1, -1)) }
    else if (e.key === 'Enter' && focusedIdx >= 0 && focusedIdx < suggestions.length) {
      e.preventDefault(); select(suggestions[focusedIdx].name)
    }
    else if (e.key === 'Escape') setIsOpen(false)
  }

  return (
    <div ref={wrapRef} className="relative flex flex-wrap items-center gap-1.5">
      {selected.map(tag => (
        <span key={tag} className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-teal border-2 border-black text-white text-xs font-extrabold shrink-0">
          {tag}
          <button type="button" onClick={() => onRemove(tag)} aria-label={`Remove ${tag}`} className="text-white/70 hover:text-white transition-colors ml-0.5">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </span>
      ))}
      <div className={`relative${inputFirst ? ' order-first' : ''}`}>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (suggestions.length > 0) setIsOpen(true) }}
          placeholder={placeholder}
          className={`h-9 px-3 rounded-lg bg-white border-2 border-black text-sm font-medium text-black placeholder:text-dim outline-none focus:shadow-nb-sm transition-shadow ${inputClassName}`}
          autoComplete="off"
          spellCheck={false}
        />
        {loading && (
          <div className="absolute right-2 top-1/2 -translate-y-1/2">
            <div className="w-3.5 h-3.5 border-2 border-black border-t-transparent rounded-full animate-spin" />
          </div>
        )}
        {isOpen && suggestions.length > 0 && (
          <div className="absolute top-full left-0 mt-2 bg-white border-2 border-black rounded-lg shadow-nb py-1 z-50 min-w-[180px] max-h-52 overflow-y-auto">
            {suggestions.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onMouseDown={e => { e.preventDefault(); select(s.name) }}
                onMouseEnter={() => setFocusedIdx(i)}
                className={`w-full text-left px-3 py-2 flex items-center justify-between text-sm font-bold transition-colors ${i === focusedIdx ? 'bg-bright-yellow' : 'hover:bg-off-white'}`}
              >
                <span className="text-black">{s.name}</span>
                {s.count !== undefined && (
                  <span className="text-[10px] font-extrabold text-white bg-black rounded px-1.5 py-0.5 ml-2 shrink-0 tabular-nums">{s.count}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
