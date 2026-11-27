import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { isInflight } from '@/lib/ai-feedback/worker'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const maxDuration = 10
export const dynamic = 'force-dynamic'

// Sentinel prefix that the workspace client recognises and renders as a
// styled "AI feedback timed out" modal (vs the generic alert path).
// Keep in sync with the constant in src/app/write/[projectId]/page.tsx.
const WORKER_TIMEOUT_SENTINEL = '[WORKER_TIMEOUT]'

// How stale heartbeat_at must be before we declare the worker dead.
// The worker runs a dedicated heartbeat ticker every ~10s for the
// lifetime of processJob. 180s gives plenty of slack for transient DB
// hiccups (the previous 90s value occasionally produced false-positive
// kills when a single heartbeat write got delayed). This is now the
// fallback path — for jobs whose worker is in THIS Node process we
// short-circuit on isInflight(jobId) before ever looking at heartbeat.
const STALE_THRESHOLD_MS = 180_000

// Don't even attempt the staleness check until the job has been running
// long enough that a heartbeat *should* have fired. Prevents racing
// brand-new jobs that haven't sent their first heartbeat yet.
const MIN_AGE_MS = 60_000

/**
 * POST /api/ai-feedback/check-stuck { job_id }
 *
 * Detects jobs whose worker has actually died (Render restart, OOM,
 * crash) and finalises them with the [WORKER_TIMEOUT] sentinel so the
 * client can stop waiting and show a styled modal.
 *
 * Detection has two layers, cheapest first:
 *   1. In-process probe — if isInflight(jobId) is true, the worker is
 *      alive in *this* Node process. Skip the DB roundtrip entirely.
 *      This eliminates false positives caused by transient heartbeat-
 *      write failures.
 *   2. Heartbeat staleness — the original mechanism, kept as a fallback
 *      for the case where the worker was alive but the process died
 *      (e.g., Render restart). With the in-process probe in place this
 *      path only fires on genuinely-dead workers.
 *
 * Idempotent: safe for the client to call repeatedly while polling. The
 * `.in('status', ['pending', 'running'])` filter ensures we never
 * rewrite an already-terminal row.
 *
 * Auth: only the job owner can probe. The `.eq('user_id', user.id)`
 * filter is defence-in-depth alongside RLS.
 */
export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await readJsonObject(request)
  const jobId = typeof body.job_id === 'string' ? body.job_id : ''
  if (!jobId) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })

  // (1) Cheap in-process probe. If the worker is running here, the
  //     heartbeat-stale path below would be a false positive — skip it.
  if (isInflight(jobId)) {
    return NextResponse.json({ flagged: false, reason: 'inflight' })
  }

  const service = createServiceRoleClient()
  const now = Date.now()
  const staleBefore = new Date(now - STALE_THRESHOLD_MS).toISOString()
  const minStartedBefore = new Date(now - MIN_AGE_MS).toISOString()

  // (2) Service-role UPDATE: flip rows whose worker has actually died.
  //     The worker is NOT in this process (otherwise we'd have
  //     returned above), so either it's in a different Render instance
  //     (rare on free tier — single worker) or the process died.
  //     Filters guarantee we only touch a job that is:
  //       a. Owned by the calling user (defence-in-depth alongside RLS)
  //       b. Still in a non-terminal state
  //       c. Old enough that a heartbeat *should* have fired
  //       d. Has a heartbeat genuinely stale (3 min+)
  const { data, error } = await service
    .from('ai_feedback_jobs')
    .update({
      status: 'error',
      error_message: `${WORKER_TIMEOUT_SENTINEL} The AI worker process died before it could finish. Please try again.`,
      completed_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .eq('user_id', user.id)
    .in('status', ['pending', 'running'])
    .lt('heartbeat_at', staleBefore)
    .lt('created_at', minStartedBefore)
    .select('id, status')
    .maybeSingle()

  if (error) {
    console.error('[ai-feedback/check-stuck] update error', error)
    return NextResponse.json({ error: 'check failed' }, { status: 500 })
  }

  return NextResponse.json({ flagged: !!data })
}
