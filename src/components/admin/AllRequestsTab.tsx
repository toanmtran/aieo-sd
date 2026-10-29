'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { selectedWindow, type StatsRange } from '@/lib/admin-ranges'
import {
  JobRow,
  groupByJob,
  PROVIDER_LABEL,
  STATUS_LABEL,
  type CallRow,
  type JobStatus,
} from './JobsTable'

type Range = StatsRange
type Provider = NonNullable<CallRow['ai_provider']>

interface UserSuggestion {
  id: string
  email: string | null
  display_name: string | null
}

interface SelectedUser {
  id: string
  email: string | null
}

const PAGE_SIZE = 100
// Most calls one load returns (admin_calls). Typical ranges are far below
// it; past it the tab shows a banner asking to narrow the range.
const MAX_CALLS = 5000

export default function AllRequestsTab({
  range,
  customStart,
  customEnd,
}: {
  range: Range
  customStart: string
  customEnd: string
}) {
  // ─── Filters ──────────────────────────────────────────────────────
  const [selectedUser, setSelectedUser] = useState<SelectedUser | null>(null)
  const [filterTask, setFilterTask] = useState<'all' | 'task1' | 'task2'>('all')
  const [filterHigh, setFilterHigh] = useState<'all' | 'yes' | 'no'>('all')
  const [filterProvider, setFilterProvider] = useState<'all' | Provider>('all')
  const [filterStatus, setFilterStatus] = useState<'all' | JobStatus>('all')
  const [filterDurMin, setFilterDurMin] = useState<string>('')
  const [filterDurMax, setFilterDurMax] = useState<string>('')

  // ─── Data ─────────────────────────────────────────────────────────
  const [calls, setCalls] = useState<CallRow[]>([])
  const [capped, setCapped] = useState(false)
  const [cap, setCap] = useState(MAX_CALLS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(0)

  // admin_calls checks admin rights itself (migration 059). Filters that
  // live on the call rows are applied there; job-level ones (status, total
  // duration) below, after grouping. A newer load supersedes an older one
  // still in flight.
  const loadRequest = useRef(0)
  const load = useCallback(async () => {
    const request = ++loadRequest.current
    setLoading(true)
    setError(null)
    const w = selectedWindow(range, customStart, customEnd)
    const { data, error } = await createClient().rpc('admin_calls', {
      p_start: w.start.toISOString(),
      p_end: w.end.toISOString(),
      p_user_id: selectedUser?.id ?? null,
      p_task: filterTask === 'all' ? null : filterTask,
      p_high: filterHigh === 'all' ? null : filterHigh === 'yes',
      p_provider: filterProvider === 'all' ? null : filterProvider,
      p_limit: MAX_CALLS,
    })
    if (request !== loadRequest.current) return
    if (error || !data) {
      setError(error?.message ?? 'Failed to load')
    } else {
      setCalls(data.calls ?? [])
      setCapped(!!data.capped)
      setCap(data.cap ?? MAX_CALLS)
      setPage(0)
    }
    setLoading(false)
  }, [range, customStart, customEnd, selectedUser, filterTask, filterHigh, filterProvider])

  useEffect(() => {
    load()
  }, [load])

  // ─── Derived ──────────────────────────────────────────────────────
  const jobs = useMemo(() => groupByJob(calls), [calls])

  const availableStatuses = useMemo(() => {
    const s = new Set<JobStatus>()
    for (const j of jobs) s.add(j.status)
    return Array.from(s).sort()
  }, [jobs])

  const filteredJobs = useMemo(() => {
    const minMs = filterDurMin.trim() === '' ? null : Number(filterDurMin) * 1000
    const maxMs = filterDurMax.trim() === '' ? null : Number(filterDurMax) * 1000
    return jobs.filter((j) => {
      if (filterStatus !== 'all' && j.status !== filterStatus) return false
      if (minMs !== null && Number.isFinite(minMs) && j.duration_ms < minMs) return false
      if (maxMs !== null && Number.isFinite(maxMs) && j.duration_ms > maxMs) return false
      return true
    })
  }, [jobs, filterStatus, filterDurMin, filterDurMax])

  const filtersActive =
    selectedUser !== null ||
    filterTask !== 'all' ||
    filterHigh !== 'all' ||
    filterProvider !== 'all' ||
    filterStatus !== 'all' ||
    filterDurMin.trim() !== '' ||
    filterDurMax.trim() !== ''

  const resetFilters = () => {
    setSelectedUser(null)
    setFilterTask('all')
    setFilterHigh('all')
    setFilterProvider('all')
    setFilterStatus('all')
    setFilterDurMin('')
    setFilterDurMax('')
  }

  // Reset to page 0 whenever the filter set changes the result list.
  useEffect(() => { setPage(0) }, [filterStatus, filterDurMin, filterDurMax])

  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages - 1)
  const pageJobs = filteredJobs.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)

  const selectCls = 'bg-white border-2 border-black rounded-lg px-2 py-1 text-xs font-bold text-black'

  return (
    <div className="space-y-4">
      {error && (
        <div className="px-4 py-3 rounded-lg border-2 border-black bg-red text-sm font-bold text-white">
          {error}
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-end gap-3 px-4 py-4 bg-white border-2 border-black rounded-xl shadow-nb">
        <FilterField label="Email">
          <UserAutocomplete value={selectedUser} onChange={setSelectedUser} />
        </FilterField>
        <FilterField label="Task">
          <select
            value={filterTask}
            onChange={(e) => setFilterTask(e.target.value as typeof filterTask)}
            className={selectCls}
          >
            <option value="all">All</option>
            <option value="task1">Task 1</option>
            <option value="task2">Task 2</option>
          </select>
        </FilterField>
        <FilterField label="High thinking">
          <select
            value={filterHigh}
            onChange={(e) => setFilterHigh(e.target.value as typeof filterHigh)}
            className={selectCls}
          >
            <option value="all">All</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </FilterField>
        <FilterField label="Provider">
          <select
            value={filterProvider}
            onChange={(e) => setFilterProvider(e.target.value as typeof filterProvider)}
            className={selectCls}
          >
            <option value="all">All</option>
            {(Object.keys(PROVIDER_LABEL) as Provider[]).map((p) => (
              <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Status">
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as 'all' | JobStatus)}
            className={selectCls}
          >
            <option value="all">All</option>
            {availableStatuses.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Duration (seconds)">
          <div className="flex items-center gap-1">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="min"
              value={filterDurMin}
              onChange={(e) => setFilterDurMin(e.target.value)}
              className="w-16 bg-white border-2 border-black rounded-lg px-2 py-1 text-xs font-bold text-black"
            />
            <span className="text-black text-xs font-bold">→</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="max"
              value={filterDurMax}
              onChange={(e) => setFilterDurMax(e.target.value)}
              className="w-16 bg-white border-2 border-black rounded-lg px-2 py-1 text-xs font-bold text-black"
            />
          </div>
        </FilterField>
        {filtersActive && (
          <button
            onClick={resetFilters}
            className="ml-auto text-xs font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow transition-colors"
          >
            Reset filters
          </button>
        )}
      </div>

      {capped && (
        <div className="px-4 py-2.5 rounded-lg border-2 border-black bg-golden-yellow text-xs font-bold text-black">
          Showing the most recent {cap.toLocaleString()} calls in this range. Narrow the date range or
          add a server-side filter (email, task, high thinking, provider) to see older activity.
        </div>
      )}

      {loading ? (
        <div className="px-4 py-10 text-center text-sm font-bold text-dim">Loading…</div>
      ) : filteredJobs.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm font-bold text-dim border-2 border-dashed border-black rounded-xl bg-white">
          No requests match the current filters.
        </div>
      ) : (
        <div className="overflow-x-auto border-2 border-black rounded-xl bg-white shadow-nb">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider bg-black text-white">
                <th className="text-left  font-extrabold px-3 py-2.5">Time</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Email</th>
                <th className="text-right font-extrabold px-3 py-2.5">Duration</th>
                <th className="text-right font-extrabold px-3 py-2.5">Input tok</th>
                <th className="text-right font-extrabold px-3 py-2.5">Output tok</th>
                <th className="text-center font-extrabold px-3 py-2.5">High thinking</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Round 1</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Round 2</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Round 3</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Status</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Provider</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Task</th>
                <th className="text-left  font-extrabold px-3 py-2.5">Workspace</th>
              </tr>
            </thead>
            <tbody>
              {pageJobs.map((j) => (
                <JobRow key={j.id} job={j} showEmail />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Footer: pagination + total count */}
      <div className="flex items-center justify-between text-xs font-bold text-dim px-1">
        <div className="flex items-center gap-2">
          <button
            disabled={currentPage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1.5 rounded-lg border-2 border-black bg-white font-extrabold text-black disabled:opacity-40 disabled:cursor-not-allowed enabled:hover:bg-bright-yellow transition-colors"
          >
            ← Prev
          </button>
          <span className="tabular-nums text-black">
            Page {currentPage + 1} of {totalPages}
          </span>
          <button
            disabled={currentPage >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="px-3 py-1.5 rounded-lg border-2 border-black bg-white font-extrabold text-black disabled:opacity-40 disabled:cursor-not-allowed enabled:hover:bg-bright-yellow transition-colors"
          >
            Next →
          </button>
        </div>
        <span>
          <span className="text-black font-extrabold tabular-nums">{filteredJobs.length.toLocaleString()}</span>
          {filtersActive && jobs.length !== filteredJobs.length && (
            <> of <span className="tabular-nums">{jobs.length.toLocaleString()}</span></>
          )}
          {' '}requests{capped ? ' (capped)' : ''}
        </span>
      </div>
    </div>
  )
}

// ─── FilterField ──────────────────────────────────────────────────────

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-dim">{label}</span>
      {children}
    </label>
  )
}

// ─── UserAutocomplete ─────────────────────────────────────────────────
// Email-or-name autocomplete. Mirrors the tag-filter pattern on the
// landing page: typed query → debounced API call → suggestion dropdown.

function UserAutocomplete({
  value,
  onChange,
}: {
  value: SelectedUser | null
  onChange: (u: SelectedUser | null) => void
}) {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([])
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
      const { data, error } = await createClient().rpc('admin_search_users', { p_query: input.trim() })
      // A failed lookup just shows no suggestions.
      if (!error && data) {
        setSuggestions(data)
        setIsOpen(true)
        setFocusedIdx(-1)
      }
      setLoading(false)
    }, 200)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [input])

  function select(u: UserSuggestion) {
    onChange({ id: u.id, email: u.email })
    setInput('')
    setSuggestions([])
    setIsOpen(false)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setFocusedIdx(i => Math.min(i + 1, suggestions.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFocusedIdx(i => Math.max(i - 1, -1)) }
    else if (e.key === 'Enter' && focusedIdx >= 0 && focusedIdx < suggestions.length) {
      e.preventDefault(); select(suggestions[focusedIdx])
    }
    else if (e.key === 'Escape') setIsOpen(false)
  }

  if (value) {
    return (
      <div className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-teal border-2 border-black text-white text-xs font-extrabold">
        <span>{value.email ?? value.id.slice(0, 8)}</span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-white/70 hover:text-white ml-0.5"
          aria-label="Clear email filter"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    )
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => { if (suggestions.length > 0) setIsOpen(true) }}
        placeholder="Type email…"
        className="w-56 bg-white border-2 border-black rounded-lg px-2 py-1 text-xs font-bold text-black placeholder:text-dim outline-none"
        autoComplete="off"
        spellCheck={false}
      />
      {loading && (
        <div className="absolute right-2 top-1/2 -translate-y-1/2">
          <div className="w-3 h-3 border-2 border-black border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute top-full left-0 mt-2 py-1 z-50 min-w-[240px] max-h-64 overflow-y-auto rounded-lg bg-white border-2 border-black shadow-nb">
          {suggestions.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); select(s) }}
              onMouseEnter={() => setFocusedIdx(i)}
              className={`w-full text-left px-3 py-1.5 flex flex-col text-xs transition-colors ${i === focusedIdx ? 'bg-bright-yellow' : 'hover:bg-off-white'}`}
            >
              <span className="text-black font-bold">{s.email ?? '(no email)'}</span>
              {s.display_name && (
                <span className="text-[10px] font-semibold text-dim">{s.display_name}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
