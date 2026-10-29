'use client'

import type { ReactNode } from 'react'
import { AlertModal } from '@/components/ui/Modal'

// Why AI feedback couldn't run, or didn't finish. A writing box shows one
// at a time.
export type AiNotice =
  | { kind: 'empty' }
  | { kind: 'word-limit'; words: number }
  | { kind: 'invite-only' }
  | { kind: 'rate-limited'; message: string }
  | { kind: 'credits'; credits: number; required: number; taskType: 'task1' | 'task2' | null }
  | { kind: 'wrong-task' }
  | { kind: 'busy' }
  | { kind: 'worker-died' }
  | { kind: 'timed-out' }
  | { kind: 'failed'; message?: string }

// Markers at the start of ai_feedback_jobs.error_message saying why a job
// failed. Keep in sync with src/lib/ai-feedback/worker.ts and
// src/app/api/ai-feedback/check-stuck/route.ts.
const JOB_ERROR_NOTICES: [marker: string, notice: AiNotice][] = [
  // The submission isn't a Task 1 report / Task 2 essay: off-topic, a
  // prompt-injection attempt, blank or garbage text, the other task type.
  ['[NOT_TASK_1]', { kind: 'wrong-task' }],
  ['[NOT_TASK_2]', { kind: 'wrong-task' }],
  // The AI provider was rate-limited, out of balance or unavailable.
  ['[SYSTEM_BUSY]', { kind: 'busy' }],
  // The worker died mid-job (server restart, out of memory); written by
  // check-stuck once its heartbeat went stale.
  ['[WORKER_TIMEOUT]', { kind: 'worker-died' }],
  // Round 2 used up its retries before the job's time budget ran out.
  ['[AI_TIMEOUT]', { kind: 'timed-out' }],
]

// The notice for a failed job, or null when its error carries no marker.
export function noticeForJobError(message: string | null | undefined): AiNotice | null {
  if (!message) return null
  return JOB_ERROR_NOTICES.find(([marker]) => message.startsWith(marker))?.[1] ?? null
}

function content(notice: AiNotice, taskType: 'task1' | 'task2' | null, wordLimit: number): {
  title: string
  body: ReactNode
  button?: string
} {
  switch (notice.kind) {
    case 'empty':
      return {
        title: 'Nothing to review yet',
        body: <p>This writing box is empty. Write your response first, then run AI feedback.</p>,
      }
    case 'word-limit':
      return {
        title: 'Word limit exceeded',
        body: (
          <p>
            AI feedback works on up to {wordLimit} words. This box has {notice.words}{' '}
            {notice.words === 1 ? 'word' : 'words'}. Please shorten your text and try again.
          </p>
        ),
      }
    case 'invite-only':
      return {
        title: 'AI feedback is invite-only for now',
        button: 'Got it',
        body: (
          <p>
            We&apos;re rolling AI feedback out gradually: it&apos;s available by invite and needs a credit
            top-up. If you&apos;re interested, please fill out{' '}
            <a href="https://tally.so/r/aQKGR9" target="_blank" rel="noopener noreferrer" className="font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow">
              this form
            </a>
            .
          </p>
        ),
      }
    case 'rate-limited':
      return { title: 'Too many requests', body: <p>{notice.message}</p> }
    case 'credits':
      return {
        title: 'Not enough credits for AI feedback',
        button: 'Got it',
        body: (
          <>
            <p>
              {notice.taskType === 'task2' ? 'Task 2 essays' : 'Task 1 reports'} need at least{' '}
              <strong>{notice.required.toLocaleString()}</strong> credits for AI feedback. You have{' '}
              <strong>{notice.credits.toLocaleString()}</strong>.
            </p>
            <p>
              You can check your balance and request a top-up on the{' '}
              <a href="/usage" className="font-extrabold text-black underline decoration-2 underline-offset-2 hover:bg-bright-yellow">AI usage</a> page.
            </p>
          </>
        ),
      }
    case 'wrong-task':
      return taskType === 'task2'
        ? {
            title: 'This doesn’t look like a Task 2 essay',
            body: <p>AI feedback is only available for IELTS Academic Task 2 essays: argumentative or discursive responses to a Task 2 prompt. Please paste a Task 2 response and try again.</p>,
          }
        : {
            title: 'This doesn’t look like a Task 1 report',
            body: <p>AI feedback is only available for IELTS Academic Task 1 reports: descriptions of charts, tables, graphs, maps, processes or diagrams. Please paste a Task 1 response and try again.</p>,
          }
    case 'busy':
      return {
        title: 'AI service is busy',
        body: <p>Our AI provider is overloaded right now. This is on our end, not yours. Please try again in a few minutes.</p>,
      }
    case 'worker-died':
      return {
        title: 'AI feedback didn’t finish',
        body: <p>The AI worker stopped before it could return a result. This happens occasionally when the server restarts or runs out of memory mid-job. Please try again; if it keeps happening on a long passage, split it into a smaller box.</p>,
      }
    case 'timed-out':
      return {
        title: 'AI feedback timed out',
        body: <p>We tried a few times and the AI couldn’t finish your review in time. This is on our side, and your writing is fine. Please try again in a moment.</p>,
      }
    case 'failed':
      return {
        title: 'AI feedback couldn’t run',
        body: <p>{notice.message || 'Something went wrong. Please try again.'}</p>,
      }
  }
}

export default function AiNoticeModal({ notice, taskType, wordLimit, onClose }: {
  notice: AiNotice | null
  taskType: 'task1' | 'task2' | null
  wordLimit: number
  onClose: () => void
}) {
  if (!notice) return null
  const { title, body, button } = content(notice, taskType, wordLimit)
  return (
    <AlertModal open title={title} buttonText={button} onClose={onClose}>
      {body}
    </AlertModal>
  )
}
