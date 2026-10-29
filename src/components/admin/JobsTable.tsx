'use client'

import Link from 'next/link'
import type { AiProvider } from '@/lib/ai-feedback/providers'

// ─── Types ────────────────────────────────────────────────────────────

export interface CallRow {
  id: string
  job_id: string | null
  parent_call_id: string | null
  round_index: number
  is_high_thinking: boolean
  task_type: 'task1' | 'task2' | null
  model: string | null
  ai_provider: AiProvider | null
  upstream_provider: string | null
  started_at: string
  completed_at: string | null
  duration_ms: number | null
  input_tokens: number | null
  output_text_tokens: number | null
  output_thoughts_tokens: number | null
  status: 'in_progress' | 'success' | 'error' | 'aborted' | 'refusal' | 'timeout' | 'fallback_used' | 'killed'
  error_message: string | null
  project_id_snapshot: string | null
  // Optional — set on cross-user fetches so we can render the email
  // column without a second profile lookup.
  user_id?: string | null
  user_email_snapshot?: string | null
  user_name_snapshot?: string | null
}

export type JobStatus =
  | 'in_progress' | 'success' | 'error' | 'aborted' | 'refusal'
  | 'timeout' | 'fallback_used' | 'killed' | 'mixed'

// One round may contain several call attempts (a failed call gets retried,
// each attempt is its own row sharing the same round_index). RoundView keeps
// every attempt so the table cell can show "<last provider>, <attempt count>"
// and list all attempts on hover.
export interface RoundView {
  calls: CallRow[]          // all attempts in this round, sorted earliest → latest
  lastCall: CallRow         // latest attempt — its provider/status drive the cell
  representative: CallRow   // first chargeable attempt, else last — used for job-level rollups
}

export interface JobView {
  id: string
  startedAt: string
  duration_ms: number
  input_tokens: number       // User (effective)
  output_tokens: number      // User (effective)
  app_input_tokens: number   // App (total including retries)
  app_output_tokens: number  // App (total including retries)
  is_high_thinking: boolean
  task_type: 'task1' | 'task2' | null
  round1: RoundView | null
  round2: RoundView | null
  round3: RoundView | null
  status: JobStatus
  providers: string[]        // gateway labels of every attempt, e.g. ['Venice', 'OpenRouter'] after a fallback
  projectId: string | null
  // Populated when grouping cross-user data; null on single-user pages.
  userId: string | null
  userEmail: string | null
  userName: string | null
}

// ─── Grouping ────────────────────────────────────────────────────────

export const PROVIDER_LABEL: Record<NonNullable<CallRow['ai_provider']>, string> = {
  venice:     'Venice',
  openrouter: 'OpenRouter',
}

const CHARGEABLE_CALL_STATUSES = new Set<CallRow['status']>(['success', 'fallback_used'])

function callStartedMs(call: CallRow): number {
  return new Date(call.started_at).getTime()
}

function buildRound(calls: CallRow[], roundIndex: number): RoundView | null {
  const roundCalls = calls
    .filter((c) => c.round_index === roundIndex)
    .sort((a, b) => callStartedMs(a) - callStartedMs(b))
  if (roundCalls.length === 0) return null
  const lastCall = roundCalls[roundCalls.length - 1]
  const representative = roundCalls.find((c) => CHARGEABLE_CALL_STATUSES.has(c.status)) ?? lastCall
  return { calls: roundCalls, lastCall, representative }
}

export function groupByJob(calls: CallRow[]): JobView[] {
  const byJob: Record<string, CallRow[]> = {}
  for (const c of calls) {
    const k = c.job_id ?? `orphan-${c.id}`
    if (!byJob[k]) byJob[k] = []
    byJob[k].push(c)
  }
  const jobs: JobView[] = []
  for (const id of Object.keys(byJob)) {
    const arr = byJob[id]
    arr.sort((a: CallRow, b: CallRow) => a.round_index - b.round_index)
    const round1 = buildRound(arr, 0)
    const round2 = buildRound(arr, 1)
    const round3 = buildRound(arr, 2)
    // Representative call per round — drives job-level status and billing
    // rollups (unchanged behaviour); the full attempt list lives on RoundView.
    const r1 = round1?.representative ?? null
    const r2 = round2?.representative ?? null
    const r3 = round3?.representative ?? null

    let status: JobStatus
    const lastRound = r3 ?? r2 ?? r1
    if (r1?.status === 'in_progress' || r2?.status === 'in_progress' || r3?.status === 'in_progress') status = 'in_progress'
    else if (lastRound?.status === 'success') status = 'success'
    else if (lastRound?.status === 'fallback_used') status = 'fallback_used'
    else if (lastRound?.status === 'refusal') status = 'refusal'
    else if (r1?.status === 'success' && lastRound?.status === 'killed') status = 'killed'
    else status = (lastRound?.status ?? r1?.status ?? 'error') as JobStatus

    const totalDur = (r1?.duration_ms ?? 0) + (r2?.duration_ms ?? 0) + (r3?.duration_ms ?? 0)
    const delivered = status === 'success' || status === 'fallback_used'
    const userStopped = status === 'aborted'
    const chargedRounds = delivered
      ? [r1, r2, r3].filter((c): c is CallRow => !!c && CHARGEABLE_CALL_STATUSES.has(c.status))
      : userStopped
        ? arr
      : []
    const totalIn  = chargedRounds.reduce((acc, c) => acc + (c.input_tokens ?? 0), 0)
    const totalOut = chargedRounds.reduce(
      (acc, c) => acc + (c.output_text_tokens ?? 0) + (c.output_thoughts_tokens ?? 0),
      0,
    )
    const appIn = arr.reduce((acc, c) => acc + (c.input_tokens ?? 0), 0)
    const appOut = arr.reduce((acc, c) => acc + (c.output_text_tokens ?? 0) + (c.output_thoughts_tokens ?? 0), 0)

    // Find a representative call for user identity. Prefer one with a
    // resolvable user_id/email; otherwise fall back to whatever round 1 had.
    const idSource = arr.find((c) => c.user_id != null) ?? r1 ?? arr[0]

    jobs.push({
      id,
      startedAt: r1?.started_at ?? r2?.started_at ?? new Date().toISOString(),
      duration_ms: totalDur,
      input_tokens: totalIn,
      output_tokens: totalOut,
      app_input_tokens: appIn,
      app_output_tokens: appOut,
      is_high_thinking: !!(r1?.is_high_thinking || r2?.is_high_thinking),
      task_type: r1?.task_type ?? r2?.task_type ?? null,
      round1,
      round2,
      round3,
      status,
      providers: Array.from(new Set(
        [...arr]
          .sort((a, b) => callStartedMs(a) - callStartedMs(b))
          .map((c) => (c.ai_provider ? PROVIDER_LABEL[c.ai_provider] : null))
          .filter((p): p is string => p !== null),
      )),
      projectId: r1?.project_id_snapshot ?? r2?.project_id_snapshot ?? null,
      userId: idSource?.user_id ?? null,
      userEmail: idSource?.user_email_snapshot ?? null,
      userName: idSource?.user_name_snapshot ?? null,
    })
  }
  jobs.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
  return jobs
}

// ─── Render helpers ───────────────────────────────────────────────────

// Visible label for each status (shown in the pill). Labels name the failure
// mode by round (R1 vs R2 vs worker) so an admin scanning the table can tell
// at a glance which subsystem to investigate.
export const STATUS_LABEL: Record<JobStatus, string> = {
  success:       'success',
  fallback_used: 'R2 exhausted',
  refusal:       'refused',
  error:         'R1 error',
  timeout:       'R1 timeout',
  aborted:       'user stopped',
  killed:        'worker killed',
  in_progress:   'running',
  mixed:         'mixed',
}

export const STATUS_TOOLTIP: Record<JobStatus, string> = {
  success:       'Both rounds completed; the refined review was delivered to the user.',
  fallback_used: 'R1 succeeded but subsequent rounds failed (empty / error / per-attempt timeout) across all retry attempts, or the total job budget was exhausted. User saw the [AI_TIMEOUT] modal.',
  refusal:       'Model returned the [NOT_TASK_X] sentinel — submission was off-topic or a prompt-injection attempt. User saw the off-topic refusal modal.',
  error:         'Round 1 raised a non-recoverable error (network, parsing, etc.). R1 has no retry path, so the job failed immediately. See error_message for details.',
  timeout:       'Round 1 hit its per-call hard timeout (provider AbortController fired). R1 has no retry, so the job failed immediately and the user saw the [AI_TIMEOUT] modal.',
  aborted:       'User clicked Stop in the workspace.',
  killed:        'The worker process died (server restart, out of memory) before the round finished. Sweeper flipped this from in_progress. User saw the [WORKER_TIMEOUT] modal.',
  in_progress:   'Call has been running for less than the sweeper grace window (~10 min). Either still active or the sweeper has not yet flipped it to killed.',
  mixed:         'Multiple rounds ended with different terminal statuses that don\'t match any standard pattern.',
}

export const STATUS_COLOR: Record<JobStatus, { bg: string; text: string }> = {
  success:        { bg: 'var(--color-teal)',          text: 'var(--color-white)' },
  fallback_used:  { bg: 'var(--color-golden-yellow)',  text: 'var(--color-black)' },
  refusal:        { bg: 'var(--color-gray)',           text: 'var(--color-black)' },
  error:          { bg: 'var(--color-red)',            text: 'var(--color-white)' },
  timeout:        { bg: 'var(--color-red)',            text: 'var(--color-white)' },
  aborted:        { bg: 'var(--color-gray)',           text: 'var(--color-black)' },
  killed:         { bg: 'var(--color-brick-red)',      text: 'var(--color-white)' },
  in_progress:    { bg: 'var(--color-light-blue)',     text: 'var(--color-black)' },
  mixed:          { bg: 'var(--color-lavender)',       text: 'var(--color-black)' },
}

export function StatusPill({ status }: { status: JobStatus }) {
  const c = STATUS_COLOR[status] ?? STATUS_COLOR.error
  const label = STATUS_LABEL[status] ?? status
  return (
    <span
      title={STATUS_TOOLTIP[status] ?? ''}
      className="inline-block text-[10px] px-2 py-0.5 rounded-md border-2 border-black font-extrabold uppercase tracking-wider"
      style={{ backgroundColor: c.bg, color: c.text }}
    >
      {label}
    </span>
  )
}

function callProviderLabel(call: CallRow): string {
  return call.upstream_provider ?? call.ai_provider ?? 'unknown'
}

export function RoundBadge({ round }: { round: RoundView }) {
  const { calls, lastCall } = round
  // Colour the cell by the last attempt's outcome — green on success,
  // red on failure — same status palette the call-id badge used before.
  const colour = STATUS_COLOR[lastCall.status as JobStatus] ?? STATUS_COLOR.error
  const tooltip = calls
    .map((c, i) => `${i + 1}. ${callProviderLabel(c)}, ${c.status}`)
    .join('\n')
  return (
    <span
      className="inline-block text-[10px] font-extrabold px-1.5 py-0.5 rounded-md border border-black"
      style={{ backgroundColor: colour.bg, color: colour.text }}
      title={tooltip}
    >
      {callProviderLabel(lastCall)}, {calls.length}
    </span>
  )
}

// ─── Row ──────────────────────────────────────────────────────────────

export function JobRow({ job, showEmail }: { job: JobView; showEmail?: boolean }) {
  return (
    <tr className="border-t-2 border-black hover:bg-bright-yellow">
      <td className="px-3 py-2 font-semibold text-dim">
        {new Date(job.startedAt).toLocaleString(undefined, {
          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
        })}
      </td>
      {showEmail && (
        <td className="px-3 py-2 text-xs">
          {job.userId ? (
            <Link
              href={`/admin/users/${job.userId}`}
              className="text-black font-extrabold underline decoration-2 underline-offset-2"
              title={job.userName ?? undefined}
            >
              {job.userEmail ?? '(unknown)'}
            </Link>
          ) : (
            <span className="text-dim italic font-semibold">(deleted)</span>
          )}
        </td>
      )}
      <td className="px-3 py-2 text-right tabular-nums font-bold text-black">{(job.duration_ms / 1000).toFixed(1)}s</td>
      <td className="px-3 py-2 text-right tabular-nums">
        <div className="flex flex-col gap-0.5">
          <span className="text-black font-bold" title="Effective tokens (billed to user)">
            {job.input_tokens.toLocaleString()}
          </span>
          {job.app_input_tokens > job.input_tokens && (
            <span className="text-[10px] font-bold text-dim" title="Total tokens (incurred by app, including retries)">
              {job.app_input_tokens.toLocaleString()}
            </span>
          )}
        </div>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        <div className="flex flex-col gap-0.5">
          <span className="text-black font-bold" title="Effective tokens (billed to user)">
            {job.output_tokens.toLocaleString()}
          </span>
          {job.app_output_tokens > job.output_tokens && (
            <span className="text-[10px] font-bold text-dim" title="Total tokens (incurred by app, including retries)">
              {job.app_output_tokens.toLocaleString()}
            </span>
          )}
        </div>
      </td>
      <td className="px-3 py-2 text-center">
        {job.is_high_thinking ? <span className="text-black text-base leading-none">●</span> : <span className="text-dim">·</span>}
      </td>
      <td className="px-3 py-2">
        {job.round1 ? <RoundBadge round={job.round1} /> : <span className="text-dim text-xs">—</span>}
      </td>
      <td className="px-3 py-2">
        {job.round2 ? <RoundBadge round={job.round2} /> : <span className="text-dim text-xs">—</span>}
      </td>
      <td className="px-3 py-2">
        {job.round3 ? <RoundBadge round={job.round3} /> : <span className="text-dim text-xs">—</span>}
      </td>
      <td className="px-3 py-2">
        <StatusPill status={job.status} />
      </td>
      <td className="px-3 py-2 text-dark-gray font-semibold text-xs">
        {job.providers.length > 0 ? job.providers.join(' → ') : '—'}
      </td>
      <td className="px-3 py-2 text-dark-gray font-semibold text-xs">{job.task_type ?? '—'}</td>
      <td className="px-3 py-2 text-xs">
        {job.projectId ? (
          <Link
            href={`/write/${job.projectId}`}
            target="_blank"
            rel="noopener"
            className="text-black font-extrabold underline decoration-2 underline-offset-2"
            title="Open workspace in admin observer mode (read-only, invisible to members)"
          >
            Open →
          </Link>
        ) : (
          <span className="text-dim">—</span>
        )}
      </td>
    </tr>
  )
}
