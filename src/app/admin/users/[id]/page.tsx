'use client'

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { selectedWindow, type StatsRange } from '@/lib/admin-ranges'
import Loading from '@/components/ui/Loading'
import {
  JobRow,
  groupByJob,
  STATUS_LABEL,
  type CallRow,
  type JobStatus,
} from '@/components/admin/JobsTable'

type Range = StatsRange

function fmtDateInput(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// Most calls one load returns; the detail page is for triage, not export.
const MAX_CALLS = 2000

interface UserInfo {
  id: string
  email: string | null
  display_name: string | null
  avatar_url: string | null
  deleted?: boolean
}

const RANGES: { value: Range; label: string }[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '14d', label: 'Last 14 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'lifetime', label: 'Lifetime' },
]

export default function AdminUserDetailPage() {
  const params = useParams<{ id: string }>()
  const { user: authUser, profile, loading: authLoading } = useAuth()
  const router = useRouter()
  const [range, setRange] = useState<Range>('30d')
  const [customStart, setCustomStart] = useState<string>(
    fmtDateInput(new Date(Date.now() - 30 * 24 * 3600 * 1000)),
  )
  const [customEnd, setCustomEnd] = useState<string>(fmtDateInput(new Date()))
  const [user, setUser] = useState<UserInfo | null>(null)
  const [calls, setCalls] = useState<CallRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Filters — applied client-side to the already-loaded jobs list.
  const [filterTask, setFilterTask] = useState<'all' | 'task1' | 'task2'>('all')
  const [filterHigh, setFilterHigh] = useState<'all' | 'yes' | 'no'>('all')
  const [filterStatus, setFilterStatus] = useState<'all' | JobStatus>('all')
  const [filterProvider, setFilterProvider] = useState<string>('all')
  const [filterDurMin, setFilterDurMin] = useState<string>('')
  const [filterDurMax, setFilterDurMax] = useState<string>('')

  useEffect(() => {
    if (authLoading) return
    // profile can still be loading after authLoading clears — gate on `authUser`.
    if (!authUser) { router.replace('/'); return }
    if (profile && !profile.is_admin) router.replace('/dashboard')
  }, [authLoading, authUser, profile, router])

  // One direct call: admin_calls checks admin rights itself and, given a
  // user, returns who they are along with their calls (migration 059). A
  // newer load supersedes an older one still in flight.
  const loadRequest = useRef(0)
  const load = useCallback(async () => {
    const request = ++loadRequest.current
    setLoading(true)
    setError(null)
    const w = selectedWindow(range, customStart, customEnd)
    const { data, error } = await createClient().rpc('admin_calls', {
      p_start: w.start.toISOString(),
      p_end: w.end.toISOString(),
      p_user_id: params.id,
      p_limit: MAX_CALLS,
    })
    if (request !== loadRequest.current) return
    if (error || !data) {
      setError(error?.message ?? 'Failed to load')
    } else {
      setUser(data.user)
      setCalls(data.calls ?? [])
    }
    setLoading(false)
  }, [params.id, range, customStart, customEnd])

  // Load as soon as someone is signed in; the database checks admin rights
  // itself, and non-admins are redirected once their profile arrives.
  const authUserId = authUser?.id
  useEffect(() => {
    if (authUserId) load()
  }, [authUserId, load])

  // Group calls by job_id so each job is one row that expands to its 1-2
  // child calls. This is the only sane way to read the round-2-fallback
  // story — separate rows for each round hide the fact that a job's
  // round 2 errored but the user still got a round-1 review.
  const jobs = useMemo(() => groupByJob(calls), [calls])

  const availableProviders = useMemo(() => {
    const s = new Set<string>()
    for (const j of jobs) for (const p of j.providers) s.add(p)
    return Array.from(s).sort()
  }, [jobs])

  const availableStatuses = useMemo(() => {
    const s = new Set<JobStatus>()
    for (const j of jobs) s.add(j.status)
    return Array.from(s).sort()
  }, [jobs])

  const filteredJobs = useMemo(() => {
    const minMs = filterDurMin.trim() === '' ? null : Number(filterDurMin) * 1000
    const maxMs = filterDurMax.trim() === '' ? null : Number(filterDurMax) * 1000
    return jobs.filter((j) => {
      if (filterTask !== 'all' && j.task_type !== filterTask) return false
      if (filterHigh === 'yes' && !j.is_high_thinking) return false
      if (filterHigh === 'no' && j.is_high_thinking) return false
      if (filterStatus !== 'all' && j.status !== filterStatus) return false
      if (filterProvider !== 'all' && !j.providers.includes(filterProvider)) return false
      if (minMs !== null && Number.isFinite(minMs) && j.duration_ms < minMs) return false
      if (maxMs !== null && Number.isFinite(maxMs) && j.duration_ms > maxMs) return false
      return true
    })
  }, [jobs, filterTask, filterHigh, filterStatus, filterProvider, filterDurMin, filterDurMax])

  const filtersActive =
    filterTask !== 'all' ||
    filterHigh !== 'all' ||
    filterStatus !== 'all' ||
    filterProvider !== 'all' ||
    filterDurMin.trim() !== '' ||
    filterDurMax.trim() !== ''

  const resetFilters = () => {
    setFilterTask('all')
    setFilterHigh('all')
    setFilterStatus('all')
    setFilterProvider('all')
    setFilterDurMin('')
    setFilterDurMax('')
  }

  if (authLoading || !authUser) return <Loading text="Loading…" />
  if (profile && !profile.is_admin) return <Loading text="Loading…" />   // being redirected

  const selectCls = 'bg-white border-2 border-black rounded-lg px-2 py-1 text-xs font-bold text-black'

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-6">
      <Link href="/admin" className="inline-block text-sm font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow">← Back to stats</Link>

      <header className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-black">
            {user?.display_name || user?.email || 'Unknown user'}
          </h1>
          <p className="text-sm font-semibold text-dark-gray mt-1.5">
            {user?.email}
            {user?.deleted && <span className="ml-2 font-extrabold text-red">(profile deleted)</span>}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex border-2 border-black rounded-lg overflow-hidden shadow-nb-sm">
            {RANGES.map((r) => (
              <button
                key={r.value}
                onClick={() => setRange(r.value)}
                className={`px-3 py-2 text-xs font-extrabold uppercase tracking-wide border-l-2 border-black first:border-l-0 transition-colors ${
                  range === r.value
                    ? 'bg-pink text-black'
                    : 'bg-white text-black hover:bg-bright-yellow'
                }`}
              >
                {r.label}
              </button>
            ))}
            <button
              onClick={() => setRange('custom')}
              className={`px-3 py-2 text-xs font-extrabold uppercase tracking-wide border-l-2 border-black transition-colors ${
                range === 'custom'
                  ? 'bg-pink text-black'
                  : 'bg-white text-black hover:bg-bright-yellow'
              }`}
            >
              Custom
            </button>
          </div>
          {range === 'custom' && (
            <div className="flex items-center gap-2 text-sm font-bold text-black">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="bg-white border-2 border-black rounded-lg px-2.5 py-1 text-sm font-semibold text-black"
              />
              <span>→</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="bg-white border-2 border-black rounded-lg px-2.5 py-1 text-sm font-semibold text-black"
              />
            </div>
          )}
        </div>
      </header>

      {error && (
        <div className="px-4 py-3 rounded-lg border-2 border-black bg-red text-sm font-bold text-white">
          {error}
        </div>
      )}

      {loading ? (
        <Loading text="Loading calls…" />
      ) : jobs.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm font-bold text-dim border-2 border-dashed border-black rounded-xl bg-white">
          No requests in this range.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 px-4 py-4 bg-white border-2 border-black rounded-xl shadow-nb">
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
            <FilterField label="Provider">
              <select
                value={filterProvider}
                onChange={(e) => setFilterProvider(e.target.value)}
                className={selectCls}
              >
                <option value="all">All</option>
                {availableProviders.map((p) => (
                  <option key={p} value={p}>{p}</option>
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

          {filteredJobs.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm font-bold text-dim border-2 border-dashed border-black rounded-xl bg-white">
              No requests match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto border-2 border-black rounded-xl bg-white shadow-nb">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider bg-black text-white">
                    <th className="text-left  font-extrabold px-3 py-2.5">Time</th>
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
                  {filteredJobs.map((j) => (
                    <JobRow key={j.id} job={j} />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-end text-sm font-bold text-dark-gray px-1">
            {filtersActive ? (
              <span>
                <span className="text-black font-extrabold tabular-nums">{filteredJobs.length.toLocaleString()}</span>
                {' '}of{' '}
                <span className="tabular-nums">{jobs.length.toLocaleString()}</span> requests
              </span>
            ) : (
              <span>
                <span className="text-black font-extrabold tabular-nums">{jobs.length.toLocaleString()}</span> requests total
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-dim">{label}</span>
      {children}
    </label>
  )
}

