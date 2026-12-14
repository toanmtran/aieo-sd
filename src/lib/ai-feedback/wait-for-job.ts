// Listen for live changes and read the job periodically to recover any
// updates missed during subscription setup or a dropped connection.
// Detaching closes this view. Only the Stop action cancels a review.

import type { SupabaseClient } from '@supabase/supabase-js'

export interface AiJobResult {
  status: 'done' | 'error' | 'aborted' | 'detached'
  html?: string | null
  error_message?: string | null
  credits_used?: number | null
  credits_remaining?: number | null
}

// Attempt numbers restart at one for each pass.
export interface AiJobProgress {
  phase: string | null
  attempt: number
}

type TerminalStatus = Exclude<AiJobResult['status'], 'detached'>
type JobRow = {
  status: 'pending' | 'running' | TerminalStatus
  progress_phase: string | null
  progress_attempt: number | null
  result_html: string | null
  error_message: string | null
  credits_used: number | null
  credits_remaining: number | null
}

function isTerminal(status: string): status is TerminalStatus {
  return status === 'done' || status === 'error' || status === 'aborted'
}

// Poll even while subscribed so missed updates can be recovered.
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
    let revision = 0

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

    const adoptProgress = (row: JobRow) => {
      if (done || !onProgress) return
      const phase = row.progress_phase ?? null
      const attempt = Number(row.progress_attempt ?? 0) || 0
      const key = `${phase ?? '∅'}|${attempt}`
      if (key === lastProgressKey) return
      lastProgressKey = key
      try { onProgress({ phase, attempt }) } catch { /* swallow */ }
    }

    const tryAdoptRow = (row: JobRow) => {
      if (done || !row) return
      revision++
      adoptProgress(row)
      if (!isTerminal(row.status)) return
      finish({
        status: row.status,
        html: row.result_html ?? null,
        error_message: row.error_message ?? null,
        credits_used: typeof row.credits_used === 'number' ? row.credits_used : null,
        credits_remaining: typeof row.credits_remaining === 'number' ? row.credits_remaining : null,
      })
    }

    // ── Realtime: primary signal ─────────────────────────────────────
    channel = supabase
      .channel(`ai-feedback-job-${jobId}`)
      .on<JobRow>(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'ai_feedback_jobs',
          filter: `id=eq.${jobId}`,
        },
        payload => {
          tryAdoptRow(payload.new)
        },
      )
      .subscribe()

    // ── Polling: fallback for missed Realtime events ─────────────────
    const pollOnce = async () => {
      if (done) return
      const atStart = revision
      try {
        const { data } = await supabase
          .from('ai_feedback_jobs')
          .select('status, result_html, error_message, progress_phase, progress_attempt, credits_used, credits_remaining')
          .eq('id', jobId)
          .maybeSingle()
        if (!data || done) return
        // A live update or another poll may have reached us during this read.
        // A terminal result is final even if we missed its live event.
        if (atStart !== revision && !isTerminal(data.status)) return
        tryAdoptRow(data)
      } catch {
        // A transient connection failure leaves the subscription and next poll active.
      }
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

    onCleanup(() => finish({ status: 'detached' }))
  })
}
