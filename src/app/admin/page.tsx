'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/components/auth/AuthProvider'
import { createClient } from '@/lib/supabase/client'
import { selectedWindow, type StatsRange } from '@/lib/admin-ranges'
import Loading from '@/components/ui/Loading'
import TimeseriesChart, { formatTimeseriesValue, type TimeseriesPoint, type TimeseriesHoverInfo } from '@/components/admin/TimeseriesChart'
import AllRequestsTab from '@/components/admin/AllRequestsTab'

type Range = StatsRange
type Tab = 'summary' | 'all-requests'

interface SummaryRow {
  scope: 'provider' | 'user'
  entity_id: string | null
  entity_label: string
  total_requests: number
  total_input_tokens: number
  total_output_tokens: number
  peak_req_per_minute: number
  peak_input_tokens_per_minute: number
  peak_req_per_day: number
  errors: number
  failure_rate: number
  failure_level: 'none' | 'mild' | 'high'
}

// One bucket from admin_failure_breakdown — failure_reason if the call
// row had one set, otherwise the legacy status (so historical rows
// without failure_reason still appear, grouped by status).
interface FailureBreakdownRow {
  category: string
  count: number
}

// Friendly label + colour swatch for each known failure category.
// stuck_thinking is the priority signal — that's the failure mode this
// whole subsystem was rebuilt to detect.
const FAILURE_CATEGORY_META: Record<string, { label: string; tint: string }> = {
  stuck_thinking:         { label: 'Stuck thinking',          tint: 'text-red' },
  empty_response:         { label: 'Empty response',          tint: 'text-black' },
  max_tokens:             { label: 'Hit token cap',           tint: 'text-black' },
  safety_block:           { label: 'Safety block',            tint: 'text-black' },
  upstream_busy:          { label: 'Upstream busy (429/503)', tint: 'text-red' },
  network_error:          { label: 'Network error',           tint: 'text-red' },
  per_attempt_timeout:    { label: 'Attempt timeout',         tint: 'text-red' },
  total_budget_exhausted: { label: 'Budget exhausted',        tint: 'text-red' },
  aborted:                { label: 'Aborted by user',         tint: 'text-dim' },
  unknown:                { label: 'Unknown',                 tint: 'text-dim' },
  // Legacy status fallthroughs for rows without failure_reason set.
  error:                  { label: 'Error (uncategorised)',   tint: 'text-dim' },
  timeout:                { label: 'Timeout (legacy)',        tint: 'text-dim' },
  refusal:                { label: 'Refusal (not Task X)',    tint: 'text-dim' },
  killed:                 { label: 'Worker killed',           tint: 'text-red' },
}
function failureLabel(category: string): { label: string; tint: string } {
  return FAILURE_CATEGORY_META[category] ?? { label: category, tint: 'text-dim' }
}

const RANGES: { value: Range; label: string }[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '14d', label: 'Last 14 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'lifetime', label: 'Lifetime' },
]

// Format a Date as YYYY-MM-DD in local time, suitable for an
// <input type="date"> value attribute. Avoids the UTC shift that
// .toISOString().slice(0,10) introduces near midnight.
function fmtDateInput(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const severityRank = (level: SummaryRow['failure_level']) =>
  level === 'high' ? 2 : level === 'mild' ? 1 : 0

// Providers by volume; users with the worst failures first.
function splitSummary(rows: SummaryRow[]): { providers: SummaryRow[]; users: SummaryRow[] } {
  return {
    providers: rows.filter((r) => r.scope === 'provider')
      .sort((a, b) => b.total_requests - a.total_requests),
    users: rows.filter((r) => r.scope === 'user')
      .sort((a, b) =>
        severityRank(b.failure_level) - severityRank(a.failure_level)
        || b.failure_rate - a.failure_rate
        || b.errors - a.errors
        || b.total_requests - a.total_requests),
  }
}

type ChartData = { points: TimeseriesPoint[]; bucket: 'hour' | 'day' }

export default function AdminStatsPage() {
  const { user, profile, loading: authLoading } = useAuth()
  const router = useRouter()
  const [range, setRange] = useState<Range>('30d')
  // Custom date inputs. Default to (today-30d) → today so flipping to
  // Custom doesn't show empty inputs. Stored as YYYY-MM-DD strings to
  // match <input type="date"> semantics.
  const [customStart, setCustomStart] = useState<string>(
    fmtDateInput(new Date(Date.now() - 30 * 24 * 3600 * 1000)),
  )
  const [customEnd, setCustomEnd] = useState<string>(fmtDateInput(new Date()))
  const [summary, setSummary] = useState<{ providers: SummaryRow[]; users: SummaryRow[] } | null>(null)
  const [failureBreakdown, setFailureBreakdown] = useState<FailureBreakdownRow[]>([])
  // The all-activity chart comes with the stats; narrowing it to one
  // provider or user loads that series on its own.
  const [allChart, setAllChart] = useState<ChartData | null>(null)
  const [scopedChart, setScopedChart] = useState<ChartData | null>(null)
  const [chartScope, setChartScope] = useState<{ scope: 'all' | 'provider' | 'user'; id: string | null; label: string }>(
    { scope: 'all', id: null, label: 'All activity' },
  )
  const [loading, setLoading] = useState(true)
  const [chartLoading, setChartLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [chartHover, setChartHover] = useState<TimeseriesHoverInfo | null>(null)
  const [tab, setTab] = useState<Tab>('summary')

  // Bounce non-admins. Wait for auth + profile to load before deciding so
  // we don't briefly redirect signed-in admins on a slow profile fetch.
  useEffect(() => {
    if (authLoading) return
    // Not signed in at all → home. (profile may still be loading even
    // after authLoading clears, so gate the redirect on `user`, not `profile`.)
    if (!user) {
      router.replace('/')
      return
    }
    if (profile && !profile.is_admin) router.replace('/dashboard')
  }, [authLoading, user, profile, router])

  // The page asks the database directly: admin_usage_stats checks admin
  // rights itself and returns the summary, failure breakdown and chart in
  // one round trip (migration 058). A newer request supersedes an older one
  // still in flight, so quick range changes can't show stale numbers.
  const supabase = createClient()
  const statsRequest = useRef(0)
  const loadSummary = useCallback(async () => {
    const request = ++statsRequest.current
    setLoading(true)
    setError(null)
    const w = selectedWindow(range, customStart, customEnd)
    const { data, error } = await supabase.rpc('admin_usage_stats', {
      p_start: w.start.toISOString(), p_end: w.end.toISOString(), p_bucket: w.bucket,
    })
    if (request !== statsRequest.current) return
    if (error || !data) {
      setError(`Stats: ${error?.message ?? 'no data'}`)
    } else {
      setSummary(splitSummary(data.summary ?? []))
      setFailureBreakdown(data.failure_breakdown ?? [])
      setAllChart({ points: data.timeseries ?? [], bucket: w.bucket })
    }
    setLoading(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, customStart, customEnd])

  const chartRequest = useRef(0)
  const loadScopedChart = useCallback(async () => {
    if (chartScope.scope === 'all') return
    const request = ++chartRequest.current
    setChartLoading(true)
    const w = selectedWindow(range, customStart, customEnd)
    const { data, error } = await supabase.rpc('admin_usage_timeseries', {
      p_start: w.start.toISOString(), p_end: w.end.toISOString(), p_bucket: w.bucket,
      p_scope: chartScope.scope, p_entity_id: chartScope.id,
    })
    if (request !== chartRequest.current) return
    setScopedChart({ points: error || !data ? [] : data, bucket: w.bucket })
    setChartLoading(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, customStart, customEnd, chartScope])

  // Start loading as soon as someone is signed in rather than waiting for
  // their profile: the database checks admin rights itself ('Forbidden'), and
  // the effect above redirects non-admins once the profile arrives. Keyed
  // on the user id, not the profile object, which is re-fetched (as a new
  // object) every time the tab regains focus.
  const userId = user?.id
  useEffect(() => {
    if (userId) loadSummary()
  }, [userId, loadSummary])

  useEffect(() => {
    if (userId) loadScopedChart()
  }, [userId, loadScopedChart])

  const chart = chartScope.scope === 'all' ? allChart : scopedChart
  const chartBusy = chartScope.scope === 'all' ? loading : chartLoading

  if (authLoading || !user) return <Loading text="Loading…" />
  if (profile && !profile.is_admin) return <Loading text="Loading…" />   // being redirected

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-8">
      <header className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-black">Admin · Usage Stats</h1>
          <p className="text-sm font-medium text-dark-gray mt-1.5">
            Per-call telemetry from <code className="text-xs font-bold bg-gray border-2 border-black rounded px-1.5 py-0.5">ai_feedback_calls</code>.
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

      {/* Tabs */}
      <div className="flex gap-2">
        {([
          { value: 'summary', label: 'Summary' },
          { value: 'all-requests', label: 'All requests' },
        ] as const).map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`px-4 py-2 text-sm font-extrabold rounded-lg border-2 border-black transition-all ${
              tab === t.value
                ? 'bg-pink text-black shadow-nb-sm'
                : 'bg-white text-black hover:bg-bright-yellow'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'all-requests' ? (
        <AllRequestsTab
          range={range}
          customStart={customStart}
          customEnd={customEnd}
        />
      ) : (
      <>
      {/* Chart */}
      <section className="nb-card-flat p-5">
        <div className="flex items-start justify-between mb-4 flex-wrap gap-2">
          <h2 className="text-base font-extrabold text-black">{chartScope.label}</h2>
          <div className="flex items-center gap-4 min-h-[1.25rem]">
            {chartHover ? (
              <div className="flex items-center gap-3 text-xs font-bold">
                <span className="text-black">{chartHover.bucketLabel}</span>
                {chartHover.entries.length === 0 ? (
                  <span className="text-dim italic">(toggle a series)</span>
                ) : (
                  chartHover.entries.map((e) => (
                    <span key={e.key} className="flex items-center gap-1.5">
                      <span style={{ color: e.color }}>{e.label}</span>
                      <span className="tabular-nums text-black">{formatTimeseriesValue(e.value)}</span>
                    </span>
                  ))
                )}
              </div>
            ) : null}
            {chartScope.scope !== 'all' && (
              <button
                onClick={() => setChartScope({ scope: 'all', id: null, label: 'All activity' })}
                className="text-xs font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow transition-colors"
              >
                ← Back to all activity
              </button>
            )}
          </div>
        </div>
        {chartBusy || !chart ? (
          <div className="h-60 flex items-center justify-center text-dim text-sm font-bold">Loading…</div>
        ) : (
          <TimeseriesChart points={chart.points} bucket={chart.bucket} onHoverChange={setChartHover} />
        )}
      </section>

      {loading || !summary ? (
        <Loading text="Loading stats…" />
      ) : (
        <>
          {/* Errors by category — driven by ai_feedback_calls.failure_reason
              (with a fallback to status for legacy rows). Lets an admin
              spot a stuck_thinking spike without scrolling individual
              call rows. Hidden when the window had zero failures. */}
          {failureBreakdown.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-extrabold text-black uppercase tracking-wide">Errors by Category</h2>
                <span className="text-sm font-bold text-dark-gray">
                  {failureBreakdown.reduce((s, r) => s + (r.count ?? 0), 0).toLocaleString()} total
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {failureBreakdown.map((row) => {
                  const meta = failureLabel(row.category)
                  return (
                    <div
                      key={row.category}
                      className="flex items-center justify-between px-3 py-2.5 rounded-lg border-2 border-black bg-white shadow-nb-sm"
                      title={row.category}
                    >
                      <span className={`text-xs font-bold ${meta.tint}`}>{meta.label}</span>
                      <span className="text-sm tabular-nums text-black font-extrabold">
                        {row.count.toLocaleString()}
                      </span>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {/* Providers table */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-extrabold text-black uppercase tracking-wide">AI Providers</h2>
              <span className="text-sm font-bold text-dark-gray">
                {summary.providers.length} provider{summary.providers.length === 1 ? '' : 's'}
              </span>
            </div>
            <StatsTable
              rows={summary.providers}
              onClickRow={(row) =>
                setChartScope({
                  scope: 'provider',
                  id: row.entity_id,
                  label: `Provider: ${row.entity_label}`,
                })
              }
              entityKind="provider"
            />
          </section>

          {/* Users table */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-extrabold text-black uppercase tracking-wide">Subscribed Users</h2>
              <span className="text-sm font-bold text-dark-gray">
                {summary.users.length} user{summary.users.length === 1 ? '' : 's'}
              </span>
            </div>
            <StatsTable
              rows={summary.users}
              onClickRow={(row) => {
                if (!row.entity_id) return
                setChartScope({
                  scope: 'user',
                  id: row.entity_id,
                  label: `User: ${row.entity_label}`,
                })
              }}
              renderEntityLink={(row) =>
                row.entity_id ? (
                  <Link
                    href={`/admin/users/${row.entity_id}`}
                    className="font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow"
                    onClick={(e) => e.stopPropagation()}
                  >
                    Detail →
                  </Link>
                ) : null
              }
              entityKind="user"
            />
          </section>
        </>
      )}
      </>
      )}
    </div>
  )
}

function StatsTable(props: {
  rows: SummaryRow[]
  onClickRow?: (row: SummaryRow) => void
  renderEntityLink?: (row: SummaryRow) => React.ReactNode
  entityKind: 'provider' | 'user'
}) {
  const { rows, onClickRow, renderEntityLink, entityKind } = props
  if (rows.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-sm font-bold text-dim border-2 border-dashed border-black rounded-xl bg-white">
        No activity in this range.
      </div>
    )
  }
  return (
    <div className="overflow-x-auto border-2 border-black rounded-xl bg-white shadow-nb">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider bg-black text-white">
            <th className="text-left font-extrabold px-3 py-2.5">{entityKind === 'provider' ? 'Provider' : 'User'}</th>
            <th className="text-right font-extrabold px-3 py-2.5">Requests</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Peak requests in any one minute">Peak/min</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Peak requests in any one day">Peak/day</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Peak input tokens in any one minute">Peak in/min</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Chargeable input tokens; failed/wasted attempts excluded">Input tokens</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Chargeable output tokens; failed/wasted attempts excluded">Output tokens</th>
            <th className="text-right font-extrabold px-3 py-2.5">Errors</th>
            <th className="text-right font-extrabold px-3 py-2.5" title="Failed calls divided by completed calls in this range">Failure rate</th>
            <th className="text-right font-extrabold px-3 py-2.5"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.scope}-${row.entity_id ?? 'none'}`}
              onClick={() => onClickRow?.(row)}
              className="border-t-2 border-black hover:bg-bright-yellow cursor-pointer"
            >
              <td className="px-3 py-2.5 text-black">
                <span className="font-extrabold">{row.entity_label}</span>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-black">{fmt(row.total_requests)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-dim">{fmt(row.peak_req_per_minute)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-dim">{fmt(row.peak_req_per_day)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-dim">{fmt(row.peak_input_tokens_per_minute)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-black">{fmt(row.total_input_tokens)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-black">{fmt(row.total_output_tokens)}</td>
              <td className={`px-3 py-2.5 text-right tabular-nums font-bold ${row.errors > 0 ? 'text-red' : 'text-dim'}`}>
                {row.errors > 0 ? fmt(row.errors) : '·'}
              </td>
              <td className="px-3 py-2.5 text-right">
                <FailureRateBadge row={row} />
              </td>
              <td className="px-3 py-2.5 text-right">
                {renderEntityLink?.(row)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FailureRateBadge({ row }: { row: SummaryRow }) {
  const pct = `${Math.round((row.failure_rate ?? 0) * 100)}%`
  if (row.failure_level === 'high') {
    return (
      <span
        className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold bg-red text-white border-2 border-black"
        title={`${row.errors} failed of ${row.total_requests} completed calls`}
      >
        High {pct}
      </span>
    )
  }
  if (row.failure_level === 'mild') {
    return (
      <span
        className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold bg-golden-yellow text-black border-2 border-black"
        title={`${row.errors} failed of ${row.total_requests} completed calls`}
      >
        Mild {pct}
      </span>
    )
  }
  return (
    <span
      className="text-dim font-bold tabular-nums"
      title={`${row.errors} failed of ${row.total_requests} completed calls`}
    >
      {pct}
    </span>
  )
}

function fmt(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 2) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 10_000 ? 0 : 1) + 'k'
  return n.toLocaleString()
}
