// The worker's writes to its job row: the heartbeat and abort check,
// errors, progress for the client's messages, and charging credits.
import { supabase } from '@/lib/ai-feedback/db'
import { bucketCallsForCharging, tokensToCredits } from '@/lib/ai-feedback/credits'
import { truncate } from '@/lib/utils'

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function isAborted(jobId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('heartbeat_feedback_job', { p_job_id: jobId })
  if (error) throw new Error(`Could not check job status: ${error.message}`)
  // Missing and terminal jobs must stop work too; only active jobs can continue.
  return data !== 'pending' && data !== 'running'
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
  try { await settleJob(jobId, 'aborted') }
  catch (error) { console.error('[ai-feedback] abort settlement failed', jobId, error) }
}

export interface FeedbackResult {
  html: string
  review: string
  remark: string | null
  comments: Array<{ id: string; text: string; quoted_text: string }>
}

/** Content, terminal status and billing commit together. Retrying is safe. */
export async function completeFeedback(jobId: string, result: FeedbackResult): Promise<void> {
  const status = await settleJob(jobId, 'done', result)
  if (status === 'aborted') await markAbortedComplete(jobId)
}

async function settleJob(jobId: string, status: 'done' | 'aborted', result?: FeedbackResult): Promise<string> {
  const { data: calls, error } = await supabase.from('ai_feedback_calls')
    .select('status, ai_provider, input_tokens, output_text_tokens, output_thoughts_tokens').eq('job_id', jobId)
  if (error) throw new Error(`Could not load job usage: ${error.message}`)
  const bucket = bucketCallsForCharging(status, calls ?? [])
  const args = {
    p_job_id: jobId, p_status: status, p_credits: tokensToCredits(bucket),
    p_tokens: bucket, p_result: result ?? null,
  }
  // The SQL settlement marker makes a retry safe after a lost response.
  let failure: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error: settleError } = await supabase.rpc('settle_feedback_job', args)
      if (!settleError && typeof data === 'string') return data
      failure = settleError
    } catch (error) { failure = error }
  }
  console.error('[ai-feedback] settlement failed', jobId, failure)
  throw new Error('Could not save feedback. Please try again.')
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
