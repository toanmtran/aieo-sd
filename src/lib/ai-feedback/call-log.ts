// One ai_feedback_calls row per upstream call, for the admin stats.
import { supabase } from '@/lib/ai-feedback/db'
import type { AiProvider } from '@/lib/ai-feedback/providers'
import { truncate } from '@/lib/utils'

/* eslint-disable @typescript-eslint/no-explicit-any */
// ─── Per-call telemetry (admin stats) ──────────────────────────────────
// One row per upstream provider call, written into ai_feedback_calls.
// Lifecycle: insert at round START with status='in_progress', then UPDATE
// at round END with the final outcome. This guarantees a row exists even
// when the worker process dies mid-stream (server restart, out of
// memory) — the row stays 'in_progress' and a tiny
// sweeper (admin_finalize_killed_calls) flips it to 'killed' before the
// admin sees it. Without this pattern, killed rounds vanished entirely.
export type CallStatus =
  | 'in_progress'   // row inserted, call hasn't returned yet
  | 'success'
  | 'error'
  | 'aborted'       // user clicked Stop
  | 'refusal'       // model emitted [NOT_TASK_X]
  | 'timeout'       // provider hung past hardTimeoutMs (our fetch AbortController)
  | 'fallback_used' // round 2 produced unusable output, round 1 kept
  | 'killed'        // sweeper-set: was 'in_progress' for >10 min

export interface RecordCallStartOpts {
  jobId: string
  projectId: string | null
  userId: string
  parentCallId: string | null
  aiProvider: AiProvider
  roundIndex: number
  isHighThinking: boolean
  taskType: 'task1' | 'task2'
  model: string
  startedAt: number
}

// Structured failure tag, parallel to status. Most callers only set this
// when the call did not succeed — see ai_feedback_calls_failure_reason_check
// in migrations/038_failure_reason_and_progress.sql for the full list.
export type FailureReason =
  | 'stuck_thinking'
  | 'empty_response'
  | 'max_tokens'
  | 'safety_block'
  | 'upstream_busy'
  | 'network_error'
  | 'per_attempt_timeout'
  | 'total_budget_exhausted'
  | 'aborted'
  | 'unknown'

export interface UpdateCallEndOpts {
  startedAt: number               // for duration computation
  completedAt: number
  inputTokens: number
  outputTextTokens: number
  outputThoughtsTokens: number
  status: Exclude<CallStatus, 'in_progress' | 'killed'>
  errorMessage?: string | null
  failureReason?: FailureReason | null
  // The actual upstream host that served the call. Null when the call
  // failed before the first SSE chunk arrived.
  upstreamProvider?: string | null
}

// Insert the row up-front with status='in_progress'. Returns the row id
// the caller will pass to updateCallEnd later. Returns null on insert
// failure — callers should still proceed (telemetry is best-effort) but
// won't be able to update if id is null.
export async function recordCallStart(opts: RecordCallStartOpts): Promise<string | null> {
  try {
    // Snapshot the user identity so the call row stays meaningful even if
    // the profile is later deleted (FK is ON DELETE SET NULL).
    let emailSnapshot: string | null = null
    let nameSnapshot: string | null = null
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('email, display_name')
        .eq('id', opts.userId)
        .maybeSingle()
      emailSnapshot = profile?.email ?? null
      nameSnapshot = profile?.display_name ?? null
    } catch {
      /* best-effort */
    }

    const { data, error } = await supabase
      .from('ai_feedback_calls')
      .insert({
        job_id: opts.jobId,
        project_id_snapshot: opts.projectId,
        parent_call_id: opts.parentCallId,
        user_id: opts.userId,
        user_email_snapshot: emailSnapshot,
        user_name_snapshot: nameSnapshot,
        ai_provider: opts.aiProvider,
        round_index: opts.roundIndex,
        is_high_thinking: opts.isHighThinking,
        task_type: opts.taskType,
        model: opts.model,
        started_at: new Date(opts.startedAt).toISOString(),
        status: 'in_progress',
        // Token counts and completed_at fill in via updateCallEnd.
        input_tokens: 0,
        output_text_tokens: 0,
        output_thoughts_tokens: 0,
      })
      .select('id')
      .maybeSingle()
    if (error) {
      console.warn('[ai-feedback] recordCallStart insert failed', error.message)
      return null
    }
    return (data?.id as string) ?? null
  } catch (err: any) {
    console.warn('[ai-feedback] recordCallStart threw', err?.message ?? err)
    return null
  }
}

// Finalize the call row inserted by recordCallStart. No-op if callId is
// null (the start insert failed). Telemetry is best-effort so a failure
// here is logged and swallowed.
export async function updateCallEnd(callId: string | null, opts: UpdateCallEndOpts): Promise<void> {
  if (!callId) return
  try {
    const updates: Record<string, unknown> = {
      completed_at: new Date(opts.completedAt).toISOString(),
      duration_ms: Math.max(0, opts.completedAt - opts.startedAt),
      input_tokens: opts.inputTokens,
      output_text_tokens: opts.outputTextTokens,
      output_thoughts_tokens: opts.outputThoughtsTokens,
      status: opts.status,
      error_message: opts.errorMessage ? truncate(opts.errorMessage, 500) : null,
      failure_reason: opts.failureReason ?? null,
    }
    // Only patch upstream_provider when the caller explicitly supplied
    // one — leaving the column untouched preserves a value captured by an
    // earlier in_progress → success path against later best-effort updates.
    if (opts.upstreamProvider !== undefined) {
      updates.upstream_provider = opts.upstreamProvider
    }
    const { error } = await supabase
      .from('ai_feedback_calls')
      .update(updates)
      .eq('id', callId)
    if (error) {
      console.warn('[ai-feedback] updateCallEnd failed', error.message)
    }
  } catch (err: any) {
    console.warn('[ai-feedback] updateCallEnd threw', err?.message ?? err)
  }
}
