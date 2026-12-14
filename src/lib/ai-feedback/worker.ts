/* eslint-disable @typescript-eslint/no-explicit-any */
// The route creates a pending job and returns its ID. The worker runs in
// the same Node.js process and claims the job before calling a provider.
import {
  NOT_TASK_1_SENTINEL, NOT_TASK_2_SENTINEL, buildRound1Input, buildRound2Input,
} from '@/lib/ai-feedback/review-input'
import { loadPrompts, type PromptKey } from '@/lib/ai-prompts'
import { supabase } from '@/lib/ai-feedback/db'
import { feedbackAttempts, type FeedbackAdapter } from '@/lib/ai-feedback/providers'
import { runFeedbackRound } from '@/lib/ai-feedback/review-round'
import { completeFeedback, isAborted, markAbortedComplete, markError } from '@/lib/ai-feedback/job-store'
import { extractOverallRemark, parseAiReview, renderAiReviewToHtml } from '@/lib/ai-feedback/parser'
import { truncate } from '@/lib/utils'

// AiNotice uses these prefixes to distinguish capacity and timeout failures.
const BUSY = '[SYSTEM_BUSY] AI service is currently busy. Please try again in a few minutes.'
const TIMEOUT = "[AI_TIMEOUT] AI feedback couldn't be completed in time. Please try again."
const TOTAL_JOB_BUDGET_MS = Number(process.env.AI_JOB_BUDGET_MS) || 1_800_000

// Avoid duplicate work on one process. The conditional database update
// below handles concurrent attempts to claim the same job across processes.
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

export function isInflight(jobId: string): boolean {
  return inFlight.has(jobId)
}

// ─── Worker ─────────────────────────────────────────────────────────────

async function processJob(jobId: string): Promise<void> {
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

  let attempts: readonly FeedbackAdapter[]
  try {
    attempts = feedbackAttempts(job.ai_provider === 'openrouter' ? 'openrouter' : 'venice')
  } catch {
    await markError(jobId, 'AI feedback is not configured. No credits were charged.')
    return
  }

  // Prefer the question saved with the writing. Older projects may only
  // have a reference to the original task.
  const includePrompt = job.include_prompt !== false
  let taskPrompt: string | null = null
  let isDiagramTask = false
  let taskType: 'task1' | 'task2' | null = null
  let projectId: string | null = null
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

  const passes: { pass: 1 | 2 | 3; systemPrompt: string }[] = [
    { pass: 1, systemPrompt: prompts[promptKeys[0]]! },
  ]
  if (job.high_thinking) {
    passes.push({ pass: 2, systemPrompt: prompts[promptKeys[1]]! })
    const format = promptKeys[2] ? prompts[promptKeys[2]] : null
    if (format) passes.push({ pass: 3, systemPrompt: format })
  }
  const refusalSentinel = taskType === 'task2' ? NOT_TASK_2_SENTINEL : NOT_TASK_1_SENTINEL
  const refusalLabel = taskType === 'task2' ? 'Task 2 essay' : 'Task 1 report'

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

  // Keep the heartbeat going even when a provider has not sent a token yet.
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

    const deadline = Date.now() + TOTAL_JOB_BUDGET_MS
    let reviewText = ''
    let parentCallId: string | null = null
    for (const { pass, systemPrompt } of passes) {
      const outcome = await runFeedbackRound({
        jobId, projectId, userId: job.user_id, taskType, parentCallId,
        isHighThinking: !!job.high_thinking, pass, systemPrompt, refusalSentinel, deadline,
        text: pass === 1 ? buildRound1Input(taskPrompt, job.accepted_text) : buildRound2Input(reviewText),
      }, attempts)
      if (outcome.kind === 'aborted') {
        await markAbortedComplete(jobId)
        return
      }
      if (outcome.kind === 'refusal') {
        await markError(jobId,
          `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
        )
        return
      }
      if (outcome.kind === 'failed') {
        // A refinement failure must not publish an earlier, unfinished pass.
        if (pass > 1 || outcome.reason === 'per_attempt_timeout' || outcome.reason === 'total_budget_exhausted') {
          await markError(jobId, TIMEOUT)
        } else if (outcome.reason === 'upstream_busy') {
          await markError(jobId, BUSY)
        } else {
          await markError(jobId, 'AI returned an empty response after multiple attempts')
        }
        return
      }
      reviewText = outcome.text
      if (pass === 1) parentCallId = outcome.callId
      if (job.high_thinking && await isAborted(jobId)) {
        await markAbortedComplete(jobId)
        return
      }
    }

    const { reviewText: cleanedReviewText, remark: overallRemark } =
      extractOverallRemark(reviewText)
    const tokens = parseAiReview(cleanedReviewText, 'paren')
    const { html, comments } = renderAiReviewToHtml(tokens, {
      authorId: job.user_id,
      authorName: 'AI reviewer',
    })

    await completeFeedback(jobId, { html, comments, review: reviewText, remark: overallRemark })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[ai-feedback] worker error', jobId, msg)
    await markError(jobId, truncate(msg, 500))
  } finally {
    clearInterval(heartbeatTimer)
  }
}
