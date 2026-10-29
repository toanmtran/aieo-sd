/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * AI feedback worker.
 *
 * The /api/ai-feedback route inserts a pending ai_feedback_jobs row and
 * then calls runProcessJob(jobId) — exported below — to fire-and-forget
 * the long-running AI provider call in this same Node.js process. The
 * route returns 202 immediately; this worker continues running for up
 * to TOTAL_JOB_BUDGET_MS (10 min by default) and pushes progress to the
 * jobs table where the client picks it up via Supabase Realtime.
 *
 * The background worker:
 *   1. Fetches the job row, marks it `running`.
 *   2. Streams the provider response (with periodic abort polling so the
 *      user's "Stop" button can interrupt the call mid-flight).
 *   3. Parses the AI markup, renders to editor HTML, persists the new
 *      writing-box content + comments, marks the job `done`.
 *   4. Updates the job row at every state transition so the client's
 *      Realtime subscription sees status changes immediately.
 *
 * Auth model:
 *   - The worker is not an HTTP endpoint. runProcessJob is only called
 *     from the /api/ai-feedback route, which validates the user's auth,
 *     subscription, credits, project membership, and rate limits before
 *     inserting the job row.
 *   - The worker only processes jobs that exist in `ai_feedback_jobs` in
 *     `pending` state, and the atomic `pending → running` claim in
 *     processJob() makes processing idempotent: a duplicate call for the
 *     same job can't duplicate work.
 *
 * CPU use is minimal — the work is mostly waiting on the network stream.
 */

import {
  NOT_TASK_1_SENTINEL, NOT_TASK_2_SENTINEL, buildRound1Input, buildRound2Input,
} from '@/lib/ai-feedback/review-input'
import { loadPrompts, type PromptKey } from '@/lib/ai-prompts'
import { isFeedbackConfigured } from '@/lib/ai-config'
import { supabase } from '@/lib/ai-feedback/db'
import {
  StuckThinkingError, SystemBusyError, callAiProviderOnce,
  extractTokens, isAbortLike, pickAiProviderAttempt, type AiProvider, type AiProviderAttempt,
} from '@/lib/ai-feedback/providers'
import {
  chargeCreditsForJob, isAborted, markAbortedComplete, markError, writeProgress,
} from '@/lib/ai-feedback/job-store'
import {
  recordCallStart, updateCallEnd, type CallStatus, type FailureReason,
} from '@/lib/ai-feedback/call-log'
import { extractOverallRemark, parseAiReview, renderAiReviewToHtml } from '@/lib/ai-feedback/parser'
import { truncate } from '@/lib/utils'

// Sentinel prefix written to ai_feedback_jobs.error_message when the job
// fails because the upstream AI provider is rate-limited / unavailable.
// The client matches on this exact prefix — keep it in sync with the
// matching in src/components/workspace/AiNotice.tsx.
const SYSTEM_BUSY_SENTINEL = '[SYSTEM_BUSY]'

// Sentinel written to ai_feedback_jobs.error_message when the round-2
// retry loop runs out of wall-clock budget without producing a usable
// review. Distinct from SYSTEM_BUSY (one upstream provider rate-limit)
// and WORKER_TIMEOUT (worker process died mid-job) so the client can
// show a tailored "we tried multiple times and ran out of time" modal.
// Keep in sync with src/components/workspace/AiNotice.tsx.
const AI_TIMEOUT_SENTINEL = '[AI_TIMEOUT]'

// Per-round cap: how long any single attempt at a round may run before
// we abort it. Sized for Render Web Service (no platform wall-clock).
// 10 minutes per spec; override via AI_ROUND_BUDGET_MS env if needed.
const PER_ROUND_BUDGET_MS = Number(process.env.AI_ROUND_BUDGET_MS) || 600_000

// Total wall-clock budget for the whole job. Generous enough that
// 2 rounds (Task 1) or 3 rounds (Task 2) can each use the full per-round
// budget plus one retry. Override via AI_JOB_BUDGET_MS env.
const TOTAL_JOB_BUDGET_MS = Number(process.env.AI_JOB_BUDGET_MS) || 1_800_000

// Don't start a new retry attempt if there's barely any time left.
// Kept small so retries fire whenever there's room for a meaningful
// attempt, not just a guaranteed-full one. The same threshold is fine
// for every round and provider.
const RETRY_MIN_BUDGET_MS = 60_000
const getRound1RetryMinBudgetMs = (_aiProvider: AiProvider, _taskType: string): number =>
  RETRY_MIN_BUDGET_MS
const getRound2RetryMinBudgetMs = (_aiProvider: AiProvider, _taskType: string): number =>
  RETRY_MIN_BUDGET_MS
const getRound3RetryMinBudgetMs = (_aiProvider: AiProvider): number =>
  RETRY_MIN_BUDGET_MS

// In-process dispatcher. The /api/ai-feedback route calls this after it
// has authenticated the caller, validated the request, and inserted the
// pending ai_feedback_jobs row. We fire-and-forget the work so the route
// can return 202 immediately while the AI run continues in the same
// Node.js process. The returned promise is parked in `inFlight` to keep
// it referenced (so V8 doesn't GC the async stack mid-run) and removed
// when it settles.
const inFlight = new Map<string, Promise<void>>()

export function runProcessJob(jobId: string): void {
  if (!jobId) return
  if (inFlight.has(jobId)) return
  const p = processJob(jobId)
    .catch(async (err) => {
      console.error('[ai-feedback] worker crash', jobId, err)
      try {
        await markError(jobId, `Worker crashed: ${truncate(String(err), 300)}`)
      } catch {
        /* swallow */
      }
    })
    .finally(() => {
      inFlight.delete(jobId)
    })
  inFlight.set(jobId, p)
}

export function inflightCount(): number {
  return inFlight.size
}

/**
 * True iff the given jobId has an active worker in THIS Node process.
 * /api/ai-feedback/check-stuck uses this to skip the heartbeat-
 * staleness check entirely — if we know the worker is alive locally
 * there is no point inferring liveness from a DB column we control.
 * Eliminates the false-positive [WORKER_TIMEOUT] that fires when the
 * heartbeat write briefly hiccups while the worker is still chugging.
 */
export function isInflight(jobId: string): boolean {
  return inFlight.has(jobId)
}

// ─── Worker ─────────────────────────────────────────────────────────────

async function processJob(jobId: string): Promise<void> {
  // 1. Load job, ensure it's pending, claim it.
  const { data: job, error: loadErr } = await supabase
    .from('ai_feedback_jobs')
    .select('id, user_id, writing_box_id, accepted_text, status, high_thinking, include_prompt, ai_provider')
    .eq('id', jobId)
    .maybeSingle()

  if (loadErr || !job) {
    console.error('[ai-feedback] job not found', jobId, loadErr?.message)
    return
  }
  if (job.status !== 'pending') {
    console.log('[ai-feedback] job already in state', jobId, job.status)
    return
  }
  // Venice is the default; its retry loop already falls back to OpenRouter.
  const aiProvider: AiProvider =
    job.ai_provider === 'openrouter' ? 'openrouter' : 'venice'
  if (!isFeedbackConfigured(aiProvider)) {
    await markError(jobId, 'AI feedback is not configured. No credits were charged.')
    return
  }

  // 1a. Resolve the originating task's prompt + type so the model has
  //     the question text as reference context and we can pick the right
  //     system prompt. Prefer the workspace's question_snapshot because
  //     it is the immutable task state the user sees in the workspace.
  //     Fall back to the live task row for legacy workspaces without a
  //     snapshot.
  //
  //     The job's `include_prompt` flag (default true) lets the user
  //     opt out of forwarding the prompt — we still need to look up
  //     `type` and `tags_snapshot` to pick the right system prompt, but we drop
  //     the prompt body before sending it to the model.
  const includePrompt = job.include_prompt !== false
  let taskPrompt: string | null = null
  let isDiagramTask = false
  let taskType: 'task1' | 'task2' | null = null
  let projectId: string | null = null   // captured from the writing_box lookup below; snapshotted into ai_feedback_calls
  const setDiagramFlag = (tags: unknown) => {
    if (!Array.isArray(tags)) return
    const diagWords = ['map', 'maps', 'plan', 'plans', 'process', 'processes']
    isDiagramTask = tags.some((tag: string) =>
      diagWords.some(w => String(tag).trim().toLowerCase().includes(w))
    )
  }
  try {
    const { data: wb } = await supabase
      .from('writing_boxes')
      .select('project_id')
      .eq('id', job.writing_box_id)
      .maybeSingle()
    if (wb?.project_id) {
      projectId = wb.project_id
      const { data: proj } = await supabase
        .from('projects')
        .select('source_task_id, question_snapshot')
        .eq('id', wb.project_id)
        .maybeSingle()

      const snapshot = proj?.question_snapshot as any
      if (snapshot?.type === 'task1' || snapshot?.type === 'task2') {
        taskType = snapshot.type
        if (includePrompt && typeof snapshot.prompt === 'string') {
          taskPrompt = snapshot.prompt
        }
        if (snapshot.type === 'task1') {
          setDiagramFlag(snapshot.tags_snapshot)
        }
      } else if (proj?.source_task_id) {
        const { data: taskRow, error: taskErr } = await supabase
          .from('tasks')
          .select('prompt, type, tags_snapshot')
          .eq('id', proj.source_task_id)
          .maybeSingle()
        if (taskErr) throw taskErr
        if (includePrompt && typeof taskRow?.prompt === 'string') {
          taskPrompt = taskRow.prompt
        }
        if (taskRow?.type === 'task2') {
          taskType = 'task2'
        } else if (taskRow?.type === 'task1') {
          taskType = 'task1'
          setDiagramFlag(taskRow.tags_snapshot)
        }
      }
    }
  } catch (e) {
    console.warn('[ai-feedback] task lookup failed', jobId, (e as any)?.message)
  }

  if (!taskType) {
    await markError(jobId, 'AI feedback could not determine whether this workspace is Task 1 or Task 2. Please try again.')
    return
  }

  // Pick the round-1 / round-2 / round-3 system prompts based on task
  // type. Task 2 splits refinement into two passes: round 2 for content
  // (catch missed issues, improve phrasing) and round 3 for formatting
  // (fix markup syntax errors). Task 1 keeps the existing 2-round
  // chart-vs-diagram routing with no round 3. The prompts are private and
  // read from the database (src/lib/ai-prompts.ts).
  const task1Kind = isDiagramTask ? 'task1_diagram' : 'task1_chart'
  const promptKeys: [PromptKey, PromptKey, PromptKey | null] = taskType === 'task2'
    ? ['task2_review', 'task2_refine', 'task2_format']
    : [`${task1Kind}_review`, `${task1Kind}_refine`, null]  // Task 1 has no round 3
  let prompts: Partial<Record<PromptKey, string>>
  try {
    prompts = await loadPrompts(promptKeys.filter((k): k is PromptKey => k !== null))
  } catch (err) {
    console.error('[ai-feedback] prompts unavailable', jobId, (err as Error)?.message)
    await markError(jobId, 'AI feedback isn’t available right now (it isn’t fully set up on the server). No credits were charged — please try again later.')
    return
  }
  const round1SystemPrompt = prompts[promptKeys[0]]!
  const round2SystemPrompt = prompts[promptKeys[1]]!
  const round3SystemPrompt = promptKeys[2] ? prompts[promptKeys[2]]! : null
  // Off-topic / out-of-scope sentinel the chosen prompt asks the model to
  // emit. Distinct token per task type so the client can show a targeted
  // "this isn't a Task X" modal.
  const refusalSentinel = taskType === 'task2' ? NOT_TASK_2_SENTINEL : NOT_TASK_1_SENTINEL
  const refusalLabel = taskType === 'task2' ? 'Task 2 essay' : 'Task 1 report'

  // Atomic claim — only flip to running if still pending. If another
  // invocation beat us to it, abort. Seed heartbeat_at so the client's
  // stuck-job check has a fresh value to compare against from the moment
  // the worker takes ownership.
  const claimNow = new Date().toISOString()
  const { data: claimed, error: claimErr } = await supabase
    .from('ai_feedback_jobs')
    .update({ status: 'running', started_at: claimNow, heartbeat_at: claimNow })
    .eq('id', jobId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (claimErr || !claimed) {
    console.log('[ai-feedback] could not claim job', jobId, claimErr?.message)
    return
  }

  // Heartbeat ticker — bump heartbeat_at every ~10s for the lifetime of
  // this worker. Previously, heartbeat was only bumped inside the
  // streaming abort-poll, which doesn't fire while the upstream is
  // silent (a model thinking for 60s with no SSE events). That made the
  // /api/ai-feedback/check-stuck endpoint flip healthy jobs to error.
  // A standalone ticker decouples "worker process alive" from "stream
  // emitting tokens".
  const heartbeatTimer = setInterval(() => {
    supabase
      .from('ai_feedback_jobs')
      .update({ heartbeat_at: new Date().toISOString() })
      .eq('id', jobId)
      .in('status', ['pending', 'running'])
      .then((res: any) => {
        if (res?.error) {
          console.warn('[ai-feedback] heartbeat update failed', jobId, res.error.message)
        }
      })
  }, 10_000)

  try {
    if (await isAborted(jobId)) {
      await markAbortedComplete(jobId)
      return
    }

    // Per-attempt hard timeout. On Render there is no platform wall-clock
    // limit, so every round gets the same generous PER_ROUND_BUDGET_MS
    // cap (default 10 min). The dynamic budget calc below trims it down
    // only when the remaining job budget is genuinely tight.
    const round1Timeout = PER_ROUND_BUDGET_MS
    const round2Timeout = PER_ROUND_BUDGET_MS
    const round3Timeout = PER_ROUND_BUDGET_MS

    // ─── Round 1 ─────────────────────────────────────────────────────
    const r1TriedAttempts = new Set<number>()
    let r1Attempt = 0
    let round1Text = ''
    let r1Success = false
    let r1Refusal = false
    let r1LastFailureReason: FailureReason | null = null
    let round1CallId: string | null = null

    const r1StartTimer = Date.now()

    while (true) {
      const remainingTotal = TOTAL_JOB_BUDGET_MS - (Date.now() - r1StartTimer)
      if (r1Attempt > 0 && remainingTotal < getRound1RetryMinBudgetMs(aiProvider, taskType)) {
        r1LastFailureReason = r1LastFailureReason ?? 'total_budget_exhausted'
        break
      }

      let pick: AiProviderAttempt
      try {
        pick = pickAiProviderAttempt(aiProvider, r1TriedAttempts)
      } catch {
        r1LastFailureReason = r1LastFailureReason ?? 'total_budget_exhausted'
        break
      }
      r1TriedAttempts.add(pick.attemptIndex)
      r1Attempt++

      await writeProgress(
        jobId,
        r1Attempt === 1 ? 'pass1_starting' : 'retrying',
        r1Attempt,
      )

      const perAttemptBudget = Math.min(
        round1Timeout,
        Math.max(30_000, remainingTotal - 20_000),
      )

      const attemptStart = Date.now()
      const callId = await recordCallStart({
        jobId, projectId, userId: job.user_id, parentCallId: null,
        aiProvider: pick.provider,
        roundIndex: 0, isHighThinking: !!job.high_thinking, taskType, model: pick.model,
        startedAt: attemptStart,
      })

      try {
        const result = await callAiProviderOnce(
          pick.provider,
          buildRound1Input(taskPrompt, job.accepted_text),
          pick.apiKey, pick.attemptIndex, pick.attemptCount,
          jobId, 0, round1SystemPrompt,
          perAttemptBudget,
          'HIGH',
          () => writeProgress(jobId, 'pass1_writing', r1Attempt),
        )
        const attemptEnd = Date.now()
        const tok = extractTokens(result.usageMetadata)
        console.log(`[Job ${jobId}] [Round 1 attempt ${r1Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | upstream: ${result.upstreamProvider ?? 'n/a'} | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

        const trimmed = result.reviewText.trim()

        if (trimmed === refusalSentinel) {
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'refusal',
            errorMessage: `${refusalSentinel} not a valid ${taskType}`,
            upstreamProvider: result.upstreamProvider,
          })
          r1Refusal = true
          break
        }

        if (trimmed.length === 0) {
          let failureReason: FailureReason = 'empty_response'
          if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
          else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
          const msg = `empty round-1 (finishReason=${result.finishReason ?? 'null'})`
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'error', errorMessage: msg, failureReason,
            upstreamProvider: result.upstreamProvider,
          })
          console.warn(`[ai-feedback] round-1 attempt ${r1Attempt} empty: ${failureReason}`, jobId)
          r1LastFailureReason = failureReason
          continue
        }

        // Real success.
        await updateCallEnd(callId, {
          startedAt: attemptStart, completedAt: attemptEnd,
          inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
          status: 'success',
          upstreamProvider: result.upstreamProvider,
        })
        round1Text = result.reviewText
        round1CallId = callId
        r1Success = true
        break

      } catch (err) {
        const attemptEnd = Date.now()
        let failureReason: FailureReason = 'unknown'
        let errMsg = err instanceof Error ? err.message : String(err)
        if (err instanceof SystemBusyError) {
          failureReason = 'upstream_busy'
        } else if (err instanceof StuckThinkingError) {
          failureReason = 'stuck_thinking'
          errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
        } else if (isAbortLike(err)) {
          if (await isAborted(jobId)) {
            failureReason = 'aborted'
            errMsg = 'aborted by user'
          } else {
            failureReason = 'per_attempt_timeout'
            errMsg = 'timed out waiting for AI provider'
          }
        } else {
          failureReason = 'network_error'
        }

        await updateCallEnd(callId, {
          startedAt: attemptStart, completedAt: attemptEnd,
          inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
          status: failureReason === 'aborted' ? 'aborted' : 'error',
          errorMessage: errMsg, failureReason,
        })

        if (failureReason === 'aborted') {
          await markAbortedComplete(jobId)
          return
        }

        console.warn(`[ai-feedback] round-1 attempt ${r1Attempt} failed: ${failureReason} — ${errMsg}`, jobId)
        r1LastFailureReason = failureReason
        // Loop and try next key.
      }
    }

    if (!r1Success) {
      if (r1Refusal) {
        await markError(
          jobId,
          `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
        )
      } else {
        if (r1LastFailureReason === 'upstream_busy') {
          await markError(jobId, `${SYSTEM_BUSY_SENTINEL} AI service is currently busy. Please try again in a few minutes.`)
        } else if (
          r1LastFailureReason === 'per_attempt_timeout' ||
          r1LastFailureReason === 'total_budget_exhausted'
        ) {
          await markError(jobId, `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`)
        } else {
          await markError(jobId, `AI returned an empty response after multiple attempts`)
        }
      }
      return
    }

    // ─── Round 2 (high_thinking, content refinement) ─────────────────
    // For Task 2, this round focuses exclusively on content: catching
    // missed issues, improving phrasing, strengthening arguments. All
    // formatting/syntax rules are handled in Round 3. For Task 1, this
    // is the only refinement pass (no round 3).
    //
    // No fallback: if round 2 exhausts retries, the job fails with
    // [AI_TIMEOUT]. Each attempt creates its own ai_feedback_calls row
    // and moves on to the next provider attempt (see pickAiProviderAttempt)
    // on any failure that isn't a user abort.
    let reviewText = round1Text
    if (job.high_thinking) {
      const r2TriedAttempts = new Set<number>()
      let r2Attempt = 0
      let round2Text = ''
      let r2Success = false
      let r2LastFailureReason: FailureReason | null = null
      let r2LastErrMsg: string | null = null

      while (true) {
        const totalElapsed = Date.now() - r1StartTimer
        const remainingTotal = TOTAL_JOB_BUDGET_MS - totalElapsed
        if (r2Attempt > 0 && remainingTotal < getRound2RetryMinBudgetMs(aiProvider, taskType)) {
          r2LastFailureReason = r2LastFailureReason ?? 'total_budget_exhausted'
          break
        }

        let pick: AiProviderAttempt
        try {
          pick = pickAiProviderAttempt(aiProvider, r2TriedAttempts)
        } catch {
          r2LastFailureReason = r2LastFailureReason ?? 'total_budget_exhausted'
          break
        }
        r2TriedAttempts.add(pick.attemptIndex)
        r2Attempt++

        await writeProgress(
          jobId,
          r2Attempt === 1 ? 'pass2_starting' : 'retrying',
          r2Attempt,
        )

        const perAttemptBudget = Math.min(
          round2Timeout,
          Math.max(30_000, remainingTotal - 20_000),
        )

        const attemptStart = Date.now()
        const callId = await recordCallStart({
          jobId, projectId, userId: job.user_id, parentCallId: round1CallId,
          aiProvider: pick.provider,
          roundIndex: 1, isHighThinking: true, taskType, model: pick.model,
          startedAt: attemptStart,
        })

        try {
          const result = await callAiProviderOnce(
            pick.provider,
            buildRound2Input(round1Text),
            pick.apiKey, pick.attemptIndex, pick.attemptCount,
            jobId, 1, round2SystemPrompt,
            perAttemptBudget,
            'HIGH',
            () => writeProgress(jobId, 'pass2_writing', r2Attempt),
          )
          const attemptEnd = Date.now()
          const tok = extractTokens(result.usageMetadata)
          console.log(`[Job ${jobId}] [Round 2 attempt ${r2Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | upstream: ${result.upstreamProvider ?? 'n/a'} | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

          const trimmed = result.reviewText.trim()

          if (trimmed === refusalSentinel) {
            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'refusal',
              errorMessage: `${refusalSentinel} not a valid ${taskType}`,
              upstreamProvider: result.upstreamProvider,
            })
            await markError(
              jobId,
              `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
            )
            return
          }

          if (trimmed.length === 0) {
            let failureReason: FailureReason = 'empty_response'
            if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
            else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
            const msg = `empty round-2 (finishReason=${result.finishReason ?? 'null'})`
            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'error', errorMessage: msg, failureReason,
              upstreamProvider: result.upstreamProvider,
            })
            console.warn(`[ai-feedback] round-2 attempt ${r2Attempt} empty: ${failureReason}`, jobId)
            r2LastFailureReason = failureReason
            r2LastErrMsg = msg
            continue
          }

          // Real success.
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'success',
            upstreamProvider: result.upstreamProvider,
          })
          round2Text = result.reviewText
          r2Success = true
          break
        } catch (err) {
          const attemptEnd = Date.now()
          let status: Exclude<CallStatus, 'in_progress' | 'killed'> = 'error'
          let failureReason: FailureReason = 'unknown'
          let errMsg: string | null = null

          if (isAbortLike(err)) {
            if (await isAborted(jobId)) {
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
                status: 'aborted', failureReason: 'aborted',
                errorMessage: 'aborted by user',
              })
              await markAbortedComplete(jobId)
              return
            }
            status = 'timeout'
            failureReason = 'per_attempt_timeout'
            errMsg = 'per-attempt timeout (AbortController)'
          } else if (err instanceof StuckThinkingError) {
            status = 'error'
            failureReason = 'stuck_thinking'
            errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
          } else if (err instanceof SystemBusyError) {
            status = 'error'
            failureReason = 'upstream_busy'
            errMsg = `${SYSTEM_BUSY_SENTINEL} ${err.upstream}`
          } else {
            status = 'error'
            failureReason = 'network_error'
            errMsg = err instanceof Error ? err.message : String(err)
          }

          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
            status, errorMessage: errMsg, failureReason,
          })
          console.warn(`[ai-feedback] round-2 attempt ${r2Attempt} failed: ${failureReason} (${errMsg ?? ''})`, jobId)
          r2LastFailureReason = failureReason
          r2LastErrMsg = errMsg
          continue
        }
      }

      if (!r2Success) {
        console.warn(`[ai-feedback] round-2 exhausted (${r2LastFailureReason ?? 'no_attempts'}: ${r2LastErrMsg ?? ''})`, jobId)
        await markError(
          jobId,
          `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`,
        )
        return
      }

      // Round 2 succeeded — adopt its output as the current best review.
      // Round 3 (Task 2 only) will overwrite this below; for Task 1 this
      // is the final value used at render time.
      reviewText = round2Text

      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
        return
      }

      // ─── Round 3 (Task 2 only — formatting/syntax fixer) ────────────
      // Fixes markup formatting errors (merged brackets, non-canonical
      // comment shapes, uncapitalised starts, etc.) using the dedicated
      // TASK2_FORMAT_FIXER_PROMPT. Same retry-with-key-rotation pattern
      // as round 2. No fallback — if round 3 exhausts retries, the job
      // fails with [AI_TIMEOUT].
      let r3Attempt = 0
      let r3Success = !round3SystemPrompt  // Task 1 skips round 3
      if (round3SystemPrompt) {
        const r3TriedAttempts = new Set<number>()
        let round3Text = ''
        let r3LastFailureReason: FailureReason | null = null
        let r3LastErrMsg: string | null = null

        while (true) {
          const totalElapsed = Date.now() - r1StartTimer
          const remainingTotal = TOTAL_JOB_BUDGET_MS - totalElapsed
          if (r3Attempt > 0 && remainingTotal < getRound3RetryMinBudgetMs(aiProvider)) {
            r3LastFailureReason = r3LastFailureReason ?? 'total_budget_exhausted'
            break
          }

          let pick: AiProviderAttempt
          try {
            pick = pickAiProviderAttempt(aiProvider, r3TriedAttempts)
          } catch {
            r3LastFailureReason = r3LastFailureReason ?? 'total_budget_exhausted'
            break
          }
          r3TriedAttempts.add(pick.attemptIndex)
          r3Attempt++

          await writeProgress(
            jobId,
            r3Attempt === 1 ? 'pass3_starting' : 'retrying',
            r3Attempt,
          )

          const perAttemptBudget = Math.min(
            round3Timeout,
            Math.max(30_000, remainingTotal - 20_000),
          )
          const attemptStart = Date.now()
          const callId = await recordCallStart({
            jobId, projectId, userId: job.user_id, parentCallId: round1CallId,
            aiProvider: pick.provider,
            roundIndex: 2, isHighThinking: true, taskType, model: pick.model,
            startedAt: attemptStart,
          })

          try {
            const result = await callAiProviderOnce(
              pick.provider,
              buildRound2Input(round2Text),
              pick.apiKey, pick.attemptIndex, pick.attemptCount,
              jobId, 2, round3SystemPrompt,
              perAttemptBudget,
              'HIGH',
              () => writeProgress(jobId, 'pass3_writing', r3Attempt),
            )
            const attemptEnd = Date.now()
            const tok = extractTokens(result.usageMetadata)
            console.log(`[Job ${jobId}] [Round 3 attempt ${r3Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | upstream: ${result.upstreamProvider ?? 'n/a'} | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

            const trimmed = result.reviewText.trim()

            if (trimmed === refusalSentinel) {
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
                status: 'refusal',
                errorMessage: `${refusalSentinel} not a valid ${taskType}`,
                upstreamProvider: result.upstreamProvider,
              })
              await markError(
                jobId,
                `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
              )
              return
            }

            if (trimmed.length === 0) {
              let failureReason: FailureReason = 'empty_response'
              if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
              else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
              const msg = `empty round-3 (finishReason=${result.finishReason ?? 'null'})`
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
                status: 'error', errorMessage: msg, failureReason,
                upstreamProvider: result.upstreamProvider,
              })
              console.warn(`[ai-feedback] round-3 attempt ${r3Attempt} empty: ${failureReason}`, jobId)
              r3LastFailureReason = failureReason
              r3LastErrMsg = msg
              continue
            }

            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'success',
              upstreamProvider: result.upstreamProvider,
            })
            round3Text = result.reviewText
            r3Success = true
            break
          } catch (err) {
            const attemptEnd = Date.now()
            let status: Exclude<CallStatus, 'in_progress' | 'killed'> = 'error'
            let failureReason: FailureReason = 'unknown'
            let errMsg: string | null = null

            if (isAbortLike(err)) {
              if (await isAborted(jobId)) {
                await updateCallEnd(callId, {
                  startedAt: attemptStart, completedAt: attemptEnd,
                  inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
                  status: 'aborted', failureReason: 'aborted',
                  errorMessage: 'aborted by user',
                })
                await markAbortedComplete(jobId)
                return
              }
              status = 'timeout'
              failureReason = 'per_attempt_timeout'
              errMsg = 'per-attempt timeout (AbortController)'
            } else if (err instanceof StuckThinkingError) {
              status = 'error'
              failureReason = 'stuck_thinking'
              errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
            } else if (err instanceof SystemBusyError) {
              status = 'error'
              failureReason = 'upstream_busy'
              errMsg = `${SYSTEM_BUSY_SENTINEL} ${err.upstream}`
            } else {
              status = 'error'
              failureReason = 'network_error'
              errMsg = err instanceof Error ? err.message : String(err)
            }

            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
              status, errorMessage: errMsg, failureReason,
            })
            console.warn(`[ai-feedback] round-3 attempt ${r3Attempt} failed: ${failureReason} (${errMsg ?? ''})`, jobId)
            r3LastFailureReason = failureReason
            r3LastErrMsg = errMsg
            continue
          }
        }

        if (!r3Success) {
          console.warn(`[ai-feedback] round-3 exhausted (${r3LastFailureReason ?? 'no_attempts'}: ${r3LastErrMsg ?? ''})`, jobId)
          await markError(
            jobId,
            `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`,
          )
          return
        }

        // Round 3 succeeded — its output is the final review text.
        reviewText = round3Text
      }

      const totalElapsed = Date.now() - r1StartTimer
      console.log(`[Job ${jobId}] [TOTAL] Time: ${((totalElapsed) / 1000).toFixed(1)}s | r2 attempts: ${r2Attempt} | r2 success: ${r2Success} | r3 attempts: ${r3Attempt} | r3 success: ${r3Success}`)

      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
        return
      }
    }

    // Pull out any <remark>...</remark> block(s) the model appended for
    // overall feedback (word count, structure, next-step advice — anything
    // that doesn't anchor to a quotable span). These get persisted into
    // writing_box_remarks below; the rest of the review is parsed as
    // markup and rendered into the writing box.
    const { reviewText: cleanedReviewText, remark: overallRemark } =
      extractOverallRemark(reviewText)

    // Parse + render. Both Task 1 and Task 2 use the paren-style comment
    // shape |quoted|(N:comment); the leading numeric index is stripped on
    // parse. (Task 1 previously used the tilde shape |quoted|~comment~,
    // which the model frequently mangled into a paren shape anyway.)
    const tokens = parseAiReview(cleanedReviewText, 'paren')
    const { html, comments } = renderAiReviewToHtml(tokens, {
      authorId: job.user_id,
      authorName: 'AI reviewer',
    })

    // Persist: replace comments + box content. Wrap in a sequence with
    // best-effort cleanup — if any single step fails, we still mark the
    // job as error so the client doesn't hang.
    const wbId = job.writing_box_id

    const { error: delCmtErr } = await supabase
      .from('comments').delete().eq('writing_box_id', wbId)
    if (delCmtErr) throw new Error(`delete comments: ${delCmtErr.message}`)

    const { error: delRmErr } = await supabase
      .from('writing_box_remarks').delete().eq('writing_box_id', wbId)
    if (delRmErr) throw new Error(`delete remarks: ${delRmErr.message}`)

    if (comments.length > 0) {
      const rows = comments.map(c => ({
        id: c.id,
        writing_box_id: wbId,
        author_id: job.user_id,
        text: c.text,
        quoted_text: c.quoted_text,
        comment_type: 'comment' as const,
        span_data: { ai: true, ai_name: 'AI reviewer' },
      }))
      const { error: cmtErr } = await supabase.from('comments').insert(rows)
      if (cmtErr) throw new Error(`insert comments: ${cmtErr.message}`)
    }

    const { error: wbErr } = await supabase
      .from('writing_boxes')
      .update({ content_html: html, ai_review_dirty: false, had_ai_review: true })
      .eq('id', wbId)
    if (wbErr) throw new Error(`update writing_box: ${wbErr.message}`)

    // Persist the overall remark (if any) into the box's remark slot. The
    // delete-all above already cleared any prior remark, so the unique
    // (writing_box_id, author_id) constraint is satisfied. Best-effort: a
    // remark insert failure should not fail the whole job — the marked-up
    // review is the primary payload.
    if (overallRemark) {
      const { error: rmInsErr } = await supabase
        .from('writing_box_remarks')
        .insert({
          writing_box_id: wbId,
          author_id: job.user_id,
          text: overallRemark.slice(0, 4000),
        })
      if (rmInsErr) {
        console.warn('[ai-feedback] insert overall remark failed', jobId, rmInsErr.message)
      }
    }

    // 2. Mark done. Include result_html so the client can pick it up
    //    via a single SELECT once the realtime UPDATE fires.
    await supabase
      .from('ai_feedback_jobs')
      .update({
        status: 'done',
        review_text: reviewText.slice(0, 60_000),
        result_html: html,
        completed_at: new Date().toISOString(),
      })
      .eq('id', jobId)

    // 3. Charge the user for this job. Must run AFTER the status flip so
    //    the chargeable-token rules (which look at job.status) see the
    //    final 'done' state. Best-effort: a charge failure logs but
    //    doesn't undo the AI work — the row is still 'done' for the user.
    await chargeCreditsForJob(jobId, job.user_id, 'done')
  } catch (err) {
    if (isAbortLike(err)) {
      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
      } else {
        await markError(jobId, 'AI feedback timed out while waiting for the AI provider. Please try again.')
      }
      return
    }
    if (err instanceof SystemBusyError) {
      // Upstream rate-limited or unavailable. Log the real upstream message
      // for ops visibility, but write a sentinel-prefixed message so the
      // client surfaces a friendly "service busy" modal instead of leaking
      // provider details into an alert.
      console.warn('[ai-feedback] upstream busy', jobId, err.upstream)
      await markError(jobId, `${SYSTEM_BUSY_SENTINEL} AI service is currently busy. Please try again in a few minutes.`)
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[ai-feedback] worker error', jobId, msg)
    await markError(jobId, truncate(msg, 500))
  } finally {
    clearInterval(heartbeatTimer)
  }
}
