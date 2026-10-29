'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { Task } from '@/types/database'

const PAGE_SIZE = 5

export default function SearchBar({ compact = false, dark = false, pill = false }: { compact?: boolean; dark?: boolean; pill?: boolean }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Task[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const supabase = createClient()
  const wrapRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<NodeJS.Timeout>()

  useEffect(() => {
    const h = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setIsOpen(false) }
    document.addEventListener('click', h)
    return () => document.removeEventListener('click', h)
  }, [])

  useEffect(() => { setPage(0) }, [query])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!query.trim()) { setResults([]); setIsOpen(false); setTotalCount(0); return }
    debounceRef.current = setTimeout(() => doSearch(query.trim(), 0), 300)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [query])

  useEffect(() => {
    if (query.trim() && page > 0) doSearch(query.trim(), page)
  }, [page])

  async function doSearch(q: string, pg: number) {
    setLoading(true)
    const from = pg * PAGE_SIZE
    const to = from + PAGE_SIZE - 1

    try {
      // Strategy: run two queries in parallel
      // 1) Exact short_id match
      // 2) Full-text search on prompt
      // Then merge, deduplicate, and sort

      const idQuery = supabase
        .from('tasks')
        .select('id, short_id, type, prompt, visibility, like_count, is_system', { count: 'exact' })
        .eq('visibility', 'public')
        .ilike('short_id', q) // case-insensitive exact match

      // For full-text: use ilike on prompt as fallback since textSearch can be finicky
      // with short words and generated columns
      const words = q.split(/\s+/).filter(w => w.length > 0)
      const likePattern = `%${words.join('%')}%`
      
      const textQuery = supabase
        .from('tasks')
        .select('id, short_id, type, prompt, visibility, like_count, is_system', { count: 'exact' })
        .eq('visibility', 'public')
        .ilike('prompt', likePattern)

      const [idResult, textResult] = await Promise.all([idQuery, textQuery])

      // Merge and deduplicate
      const seen = new Set<string>()
      const merged: Task[] = []

      // ID matches first (higher priority)
      for (const row of (idResult.data || [])) {
        if (!seen.has(row.id)) { seen.add(row.id); merged.push(row as Task) }
      }
      // Then text matches, sorted by like_count
      const textRows = (textResult.data || []).sort((a: any, b: any) => (b.like_count || 0) - (a.like_count || 0))
      for (const row of textRows) {
        if (!seen.has(row.id)) { seen.add(row.id); merged.push(row as Task) }
      }

      // Paginate the merged results
      const total = merged.length
      const paged = merged.slice(from, to + 1)

      setResults(paged)
      setTotalCount(total)
      setIsOpen(true)
    } catch (err) {
      console.error('[Aieo] Search error:', err)
      setResults([])
      setTotalCount(0)
      setIsOpen(true)
    }
    setLoading(false)
  }

  function highlightMatch(text: string, q: string): React.ReactNode {
    if (!q.trim()) return text
    const words = q.trim().split(/\s+/).filter(w => w.length > 1)
    if (words.length === 0) return text
    const regex = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
    const parts = text.split(regex)
    return parts.map((part, i) =>
      regex.test(part) ? <strong key={i} className="bg-bright-yellow text-black px-0.5">{part}</strong> : part
    )
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE)
  const hasMore = page < totalPages - 1
  const hasPrev = page > 0

  return (
    <div ref={wrapRef} className="relative w-full">
      <div className="relative">
        <svg className={`absolute left-3 top-1/2 -translate-y-1/2 ${dark ? 'text-white' : 'text-black'}`} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <input
          type="text" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by ID or keywords…"
          className={`input-field ${compact ? '!py-2 text-sm' : '!py-3'} ${dark ? '!bg-black !border-white !text-white placeholder:!text-white/55' : ''} ${pill ? '!rounded-full !bg-off-white !border-2 !border-black' : ''}`}
          style={{ paddingLeft: '2.5rem' }}
          onFocus={() => { if (results.length > 0) setIsOpen(true) }}
        />
        {loading && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <div className={`w-4 h-4 border-2 ${dark ? 'border-white' : 'border-black'} border-t-transparent rounded-full animate-spin`} />
          </div>
        )}
      </div>

      {isOpen && query.trim() && (
        <div className="absolute top-full left-0 right-0 mt-2 glass-card-flat p-2 max-h-[440px] overflow-y-auto z-50">
          {results.length > 0 ? (
            <>
              {results.map((task) => (
                <button
                  key={task.id}
                  onClick={() => { setIsOpen(false); setQuery(''); router.push(`/task/${task.id}`) }}
                  className="w-full text-left px-3 py-3 rounded-lg border-2 border-transparent hover:border-black hover:bg-bright-yellow transition-all group mb-0.5"
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`badge text-[10px] ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                      {task.type === 'task1' ? 'Task 1' : 'Task 2'}
                    </span>
                    <span className="text-[11px] text-dim font-mono font-bold">
                      {highlightMatch(task.short_id, query)}
                    </span>
                    {(task.like_count || 0) > 0 && (
                      <span className="flex items-center gap-0.5 text-[11px] font-bold text-dim ml-auto">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" className="text-red"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                        {task.like_count}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-dark-gray leading-relaxed line-clamp-2">
                    {highlightMatch(task.prompt.slice(0, 200), query)}
                  </p>
                </button>
              ))}

              {totalPages > 1 && (
                <div className="flex items-center justify-between px-3 pt-2 mt-1 border-t-2 border-black">
                  <span className="text-[11px] font-bold text-dim">{totalCount} result{totalCount !== 1 ? 's' : ''}</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={(e) => { e.stopPropagation(); if (hasPrev) setPage(p => p - 1) }}
                      disabled={!hasPrev}
                      className={`w-7 h-7 flex items-center justify-center rounded-md transition-all ${hasPrev ? 'text-black hover:bg-bright-yellow' : 'text-dim/30 cursor-not-allowed'}`}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
                    </button>
                    <span className="text-[11px] font-bold text-black min-w-[40px] text-center">{page + 1} / {totalPages}</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); if (hasMore) setPage(p => p + 1) }}
                      disabled={!hasMore}
                      className={`w-7 h-7 flex items-center justify-center rounded-md transition-all ${hasMore ? 'text-black hover:bg-bright-yellow' : 'text-dim/30 cursor-not-allowed'}`}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : !loading ? (
            <div className="p-6 text-center">
              <p className="text-sm text-dim">No tasks found for &ldquo;{query}&rdquo;</p>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}