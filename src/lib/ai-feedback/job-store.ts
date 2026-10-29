// The worker's writes to its job row: the heartbeat and abort check,
// errors, progress for the client's messages, and charging credits.
import { supabase } from '@/lib/ai-feedback/db'
import { bucketCallsForCharging, tokensToCredits } from '@/lib/ai-feedback/credits'
import { truncate } from '@/lib/utils'

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function isAborted(jobId: string): Promise<boolean> {
  // Bump heartbeat_at while we're polling for abort anyway. This is the
  // signal /api/ai-feedback/check-stuck uses to decide "is the worker
  // alive?" — if heartbeat hasn't moved in 30s the platform has killed
  // us mid-stream and the client can stop waiting. Folding the bump into
  // isAborted keeps the DB load identical to before (one read becomes
  // one read+update, both small) without adding a separate timer.
  const { data } = await supabase
    .from('ai_feedback_jobs')
    .update({ heartbeat_at: new Date().toISOString() })
    .eq('id', jobId)
    .in('status', ['pending', 'running'])
    .select('status')
    .maybeSingle()
  return data?.status === 'aborted'
}

export async function markError(jobId: string, message: string): Promise<void> {
  // Only flip to error if the job hasn't reached a terminal state already.
  await supabase
    .from('ai_feedback_jobs')
    .update({
      status: 'error',
      error_message: truncate(message, 500),
      completed_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .in('status', ['pending', 'running'])
}

export async function markAbortedComplete(jobId: string): Promise<void> {
  // Only stamp completed_at — status is already 'aborted'.
  await supabase
    .from('ai_feedback_jobs')
    .update({ completed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('status', 'aborted')
    .is('completed_at', null)
  // Re-load the row to get user_id (we don't always have `job` in scope
  // at the call site) and charge for tokens spent up to the abort.
  try {
    const { data } = await supabase
      .from('ai_feedback_jobs')
      .select('user_id')
      .eq('id', jobId)
      .maybeSingle()
    if (data?.user_id) {
      await chargeCreditsForJob(jobId, data.user_id, 'aborted')
    }
  } catch (err: any) {
    console.warn('[ai-feedback] post-abort charge failed', jobId, err?.message ?? err)
  }
}

/**
 * Compute and apply the credit deduction for a finished job. Idempotent
 * at the SQL level: writes one credit_transactions row per call. The
 * worker only invokes this once per job (after status reaches its final
 * value), but the late-write semantics matter if a future retry path
 * ever calls it twice — the user would be double-charged. Callers must
 * therefore guard the call site, not rely on this function to dedupe.
 *
 * Best-effort: errors are logged but never thrown. A miss here is bad
 * (lost revenue / inconsistent UI) but not as bad as failing the whole
 * job over a billing hiccup.
 */
export async function chargeCreditsForJob(
  jobId: string,
  userId: string,
  jobStatus: 'done' | 'aborted',
): Promise<void> {
  try {
    const { data: calls, error: cErr } = await supabase
      .from('ai_feedback_calls')
      .select('status, ai_provider, input_tokens, output_text_tokens, output_thoughts_tokens')
      .eq('job_id', jobId)
    if (cErr) {
      console.warn('[ai-feedback] charge: load calls failed', jobId, cErr.message)
      return
    }

    const bucket = bucketCallsForCharging(jobStatus, (calls ?? []) as any[])
    const credits = tokensToCredits(bucket)

    if (credits === 0) {
      // Nothing chargeable (e.g., aborted before any tokens flowed). Still
      // stamp credits_used = 0 on the job row so the client can show "0
      // credits used" instead of "—".
      const { data: prof } = await supabase
        .from('profiles')
        .select('credits')
        .eq('id', userId)
        .maybeSingle()
      await supabase
        .from('ai_feedback_jobs')
        .update({
          credits_used: 0,
          credits_remaining: prof?.credits ?? null,
        })
        .eq('id', jobId)
      return
    }

    // adjust_credits is service-role only and writes both profiles.credits
    // and a credit_transactions row in one statement.
    const { data: newBalance, error: rpcErr } = await supabase.rpc('adjust_credits', {
      p_user_id:  userId,
      p_amount:   -credits,
      p_type:     'usage',
      p_job_id:   jobId,
      p_user_in:  bucket.userInput,
      p_user_out: bucket.userOutput,
      p_app_in:   bucket.appInput,
      p_app_out:  bucket.appOutput,
      p_status:   'success',
      p_notes:    null,
    })
    if (rpcErr) {
      console.warn('[ai-feedback] adjust_credits failed', jobId, rpcErr.message)
      return
    }

    await supabase
      .from('ai_feedback_jobs')
      .update({
        credits_used: credits,
        credits_remaining: typeof newBalance === 'number' ? newBalance : null,
      })
      .eq('id', jobId)
  } catch (err: any) {
    console.warn('[ai-feedback] charge unexpected error', jobId, err?.message ?? err)
  }
}

// User-facing progress phase, written to ai_feedback_jobs.progress_phase
// at meaningful transitions. The client subscribes to the row via Realtime
// and uses the phase + attempt index to pick a rotating "we're working on
// it" message — the user never sees the phase string itself, just the
// matching message bucket. Best-effort: a failed write leaves the row's
// previous phase in place; the worst case is a slightly stale message.
export type ProgressPhase =
  | 'pass1_starting'
  | 'pass1_writing'
  | 'pass2_starting'
  | 'pass2_writing'
  | 'pass3_starting'
  | 'pass3_writing'
  | 'retrying'

export async function writeProgress(
  jobId: string,
  phase: ProgressPhase,
  attempt: number,
): Promise<void> {
  try {
    await supabase
      .from('ai_feedback_jobs')
      .update({ progress_phase: phase, progress_attempt: attempt })
      .eq('id', jobId)
      .in('status', ['pending', 'running'])
  } catch (err: any) {
    console.warn('[ai-feedback] writeProgress failed', err?.message ?? err)
  }
}
