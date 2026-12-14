import { recordCallStart, updateCallEnd, type FailureReason, type UpdateCallEndOpts } from '@/lib/ai-feedback/call-log'
import { isAborted, writeProgress } from '@/lib/ai-feedback/job-store'
import { isAbortLike, SystemBusyError, type FeedbackAdapter, type ReviewResult } from './providers'

const ATTEMPT_LIMIT_MS = Number(process.env.AI_ROUND_BUDGET_MS) || 600_000
const MIN_RETRY_MS = 60_000

interface ReviewRound {
  jobId: string
  projectId: string | null
  userId: string
  isHighThinking: boolean
  taskType: 'task1' | 'task2'
  parentCallId: string | null
  pass: 1 | 2 | 3
  text: string
  systemPrompt: string
  refusalSentinel: string
  deadline: number
}

type RoundOutcome =
  | { kind: 'success'; text: string; callId: string | null }
  | { kind: 'refusal' }
  | { kind: 'aborted' }
  | { kind: 'failed'; reason: FailureReason }

function emptyReason(finish: string | null): FailureReason {
  if (finish === 'MAX_TOKENS') return 'max_tokens'
  if (finish === 'SAFETY' || finish === 'PROHIBITED_CONTENT') return 'safety_block'
  return 'empty_response'
}

async function callFailure(error: unknown, round: ReviewRound): Promise<{
  status: UpdateCallEndOpts['status']
  failureReason: FailureReason
  errorMessage: string
}> {
  if (isAbortLike(error)) {
    if (await isAborted(round.jobId)) {
      return { status: 'aborted', failureReason: 'aborted', errorMessage: 'aborted by user' }
    }
    // Preserve the historical distinction in the admin report for first-pass timeouts.
    return {
      status: round.pass === 1 ? 'error' : 'timeout',
      failureReason: 'per_attempt_timeout',
      errorMessage: 'timed out waiting for AI provider',
    }
  }
  if (error instanceof SystemBusyError) {
    return { status: 'error', failureReason: 'upstream_busy', errorMessage: error.upstream }
  }
  return {
    status: 'error', failureReason: 'network_error',
    errorMessage: error instanceof Error ? error.message : String(error),
  }
}

// A pass may retry with a different adapter. Only a successful pass supplies
// the next one's input. The worker alone decides when to finish the job.
export async function runFeedbackRound(round: ReviewRound, attempts: readonly FeedbackAdapter[]): Promise<RoundOutcome> {
  const { jobId, pass, deadline } = round
  let lastFailure: FailureReason = 'total_budget_exhausted'

  for (let index = 0; index < attempts.length; index++) {
    const adapter = attempts[index]
    const remaining = deadline - Date.now()
    if (index > 0 && remaining < MIN_RETRY_MS) break
    const attempt = index + 1
    await writeProgress(jobId, index === 0 ? `pass${pass}_starting` : 'retrying', attempt)
    const startedAt = Date.now()
    const callId = await recordCallStart({
      jobId, projectId: round.projectId, userId: round.userId, parentCallId: round.parentCallId,
      taskType: round.taskType, isHighThinking: round.isHighThinking, roundIndex: pass - 1,
      aiProvider: adapter.provider, model: adapter.model, startedAt,
    })

    let result: ReviewResult
    try {
      result = await adapter.review({
        text: round.text,
        systemPrompt: round.systemPrompt,
        hardTimeoutMs: Math.min(ATTEMPT_LIMIT_MS, Math.max(30_000, remaining - 20_000)),
        shouldStop: () => isAborted(jobId),
        onFirstText: () => writeProgress(jobId, `pass${pass}_writing`, attempt),
      })
    } catch (error) {
      const completedAt = Date.now()
      const failure = await callFailure(error, round)
      await updateCallEnd(callId, {
        startedAt, completedAt, inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0, ...failure,
      })
      if (failure.failureReason === 'aborted') return { kind: 'aborted' }
      lastFailure = failure.failureReason
      continue
    }

    const { reviewText, finishReason, ...usage } = result
    const record = { ...usage, startedAt, completedAt: Date.now() }
    const trimmed = reviewText.trim()
    if (trimmed === round.refusalSentinel) {
      await updateCallEnd(callId, {
        ...record, status: 'refusal', errorMessage: `${round.refusalSentinel} not a valid ${round.taskType}`,
      })
      return { kind: 'refusal' }
    }
    if (!trimmed) {
      lastFailure = emptyReason(finishReason)
      await updateCallEnd(callId, {
        ...record, status: 'error', failureReason: lastFailure,
        errorMessage: `empty round-${pass} (finishReason=${finishReason ?? 'null'})`,
      })
      continue
    }
    await updateCallEnd(callId, { ...record, status: 'success' })
    return { kind: 'success', text: reviewText, callId }
  }
  return { kind: 'failed', reason: lastFailure }
}
