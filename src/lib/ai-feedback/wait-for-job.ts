/**
 * Client-side helper for waiting on an `ai_feedback_jobs` row to reach a
 * terminal status (`done`, `error`, or `aborted`).
 *
 * Why both Realtime AND polling?
 *   - Realtime is fast (~ms latency) and the primary signal.
 *   - But Realtime can miss updates: subscription ramps up after we POST,
 *     so the UPDATE event might fire before we've subscribed; or the
 *     channel disconnects mid-stream. A periodic SELECT poll covers both
 *     gaps without making the happy path slower.
 *
 * The promise resolves with the terminal row state. The supplied
 * `onCleanup` is called once with a function that tears down both the
 * subscription and the polling timer — call it from the consumer's
 * `finally` block to guarantee no leaks if the consumer aborts mid-wait.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface AiJobResult {
  status: 'done' | 'error' | 'aborted' | 'detached'
  html?: string | null
  error_message?: string | null
  credits_used?: number | null
  credits_remaining?: number | null
}

// Mid-stream progress signal sent to the optional onProgress callback
// each time the AI worker writes a new phase/attempt to the job row.
// Phase strings come straight from src/lib/ai-feedback/worker.ts
// (see ProgressPhase). attempt is the round-2 attempt counter — 0 before
// the second pass, 1 on its first attempt, ≥2 after a retry.
export interface AiJobProgress {
  phase: string | null
  attempt: number
}

/** Statuses that mean "stop waiting and resolve". */
const TERMINAL = new Set(['done', 'error', 'aborted'])

/** How often to fall back to a SELECT poll if Realtime hasn't fired. */
const POLL_INTERVAL_MS = 5_000

/** How often to ask the server "did the AI worker die?" (via
 *  /api/ai-feedback/check-stuck). The server checks heartbeat_at — if the
 *  worker hasn't bumped it in 30s, the row is finalised with [WORKER_TIMEOUT]
 *  and the next realtime/poll tick resolves us. */
const STUCK_POLL_INTERVAL_MS = 10_000

/** Wait this long before the FIRST stuck-check. Brand-new jobs may not
 *  have sent their first heartbeat yet; the server will refuse to flag
 *  anything younger than 30s anyway, but skipping the early calls saves
 *  round-trips. */
const STUCK_POLL_DELAY_MS = 30_000

export function waitForAiJob(
  jobId: string,
  supabase: SupabaseClient,
  onCleanup: (cleanup: () => void) => void,
  onProgress?: (progress: AiJobProgress) => void,
): Promise<AiJobResult> {
  return new Promise<AiJobResult>((resolve) => {
    let done = false
    let firstPoll: ReturnType<typeof setTimeout> | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let stuckTimer: ReturnType<typeof setInterval> | null = null
    let stuckTimerStart: ReturnType<typeof setTimeout> | null = null
    let channel: ReturnType<SupabaseClient['channel']> | null = null
    // Dedupe progress callbacks — Realtime + polling can both fire on
    // the same row, and we don't want the consumer to re-render twice
    // for an unchanged phase. Compare phase + attempt as a single key.
    let lastProgressKey: string | null = null

    const cleanup = () => {
      if (firstPoll) { clearTimeout(firstPoll); firstPoll = null }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      if (stuckTimer) { clearInterval(stuckTimer); stuckTimer = null }
      if (stuckTimerStart) { clearTimeout(stuckTimerStart); stuckTimerStart = null }
      if (channel) {
        try { supabase.removeChannel(channel) } catch { /* ignore */ }
        channel = null
      }
    }

    const finish = (result: AiJobResult) => {
      if (done) return
      done = true
      cleanup()
      resolve(result)
    }

    const adoptProgress = (row: any) => {
      if (done || !onProgress) return
      const phase = (row?.progress_phase ?? null) as string | null
      const attempt = Number(row?.progress_attempt ?? 0) || 0
      const key = `${phase ?? '∅'}|${attempt}`
      if (key === lastProgressKey) return
      lastProgressKey = key
      try { onProgress({ phase, attempt }) } catch { /* swallow */ }
    }

    const tryAdoptRow = (row: any): boolean => {
      if (done || !row) return false
      // Always feed progress fields to the consumer even if the row hasn't
      // hit a terminal state yet — that's the whole point of the channel.
      adoptProgress(row)
      if (!TERMINAL.has(row.status)) return false
      finish({
        status: row.status,
        html: row.result_html ?? null,
        error_message: row.error_message ?? null,
        credits_used: typeof row.credits_used === 'number' ? row.credits_used : null,
        credits_remaining: typeof row.credits_remaining === 'number' ? row.credits_remaining : null,
      })
      return true
    }

    // ── Realtime: primary signal ─────────────────────────────────────
    channel = supabase
      .channel(`ai-feedback-job-${jobId}`)
      .on(
        'postgres_changes' as any,
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'ai_feedback_jobs',
          filter: `id=eq.${jobId}`,
        },
        (payload: any) => {
          tryAdoptRow(payload?.new)
        },
      )
      .subscribe()

    // ── Polling: fallback for missed Realtime events ─────────────────
    const pollOnce = async () => {
      if (done) return
      const { data } = await supabase
        .from('ai_feedback_jobs')
        .select('status, result_html, error_message, progress_phase, progress_attempt, credits_used, credits_remaining')
        .eq('id', jobId)
        .maybeSingle()
      if (!data) return // job row not visible yet — shouldn't happen
      tryAdoptRow(data)
    }

    // First poll runs once after a short delay (covers the race where
    // the job already finished before our subscription was established).
    firstPoll = setTimeout(() => { firstPoll = null; void pollOnce() }, 600)
    pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS)

    // ── Stuck-job detection ────────────────────────────────────────────
    // Periodically POST /api/ai-feedback/check-stuck. The endpoint flips
    // any job whose heartbeat_at is older than the server staleness threshold into status='error'
    // with the [WORKER_TIMEOUT] sentinel — the regular pollOnce / Realtime
    // path then resolves us a moment later. Cuts the worst-case wait
    // to the server-controlled stale-job threshold after the worker dies.
    const stuckPoll = async () => {
      if (done) return
      try {
        await fetch('/api/ai-feedback/check-stuck', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ job_id: jobId }),
        })
      } catch { /* network blips are fine — we'll try again next tick */ }
    }
    stuckTimerStart = setTimeout(() => {
      stuckTimerStart = null
      stuckPoll()
      stuckTimer = setInterval(stuckPoll, STUCK_POLL_INTERVAL_MS)
    }, STUCK_POLL_DELAY_MS)

    // No client-side hard cap: the worker's TOTAL_JOB_BUDGET_MS plus
    // /api/ai-feedback/check-stuck are the source of truth for when a
    // job is finished or dead. Letting the browser wait avoids the
    // "client says timeout, server still running" mismatch.

    // Hand the cleanup function back so the caller can tear us down on
    // their own abort path.
    onCleanup(() => finish({ status: 'detached' }))
  })
}
