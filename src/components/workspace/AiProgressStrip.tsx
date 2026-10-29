'use client'

import { useEffect, useState, useMemo } from 'react'

// ─── AI progress strip ───────────────────────────────────────────────────────
// Shown beside the Editing|Suggesting pill while a review is in flight.
// Cycles through phase-appropriate messages so the user knows the system
// is still working through their submission, not just hanging.
//
// The phase strings come from the AI worker (pass1_starting, pass1_writing,
// pass2_starting, pass2_writing, pass3_starting, pass3_writing, retrying). We
// deliberately do not surface the string itself; the user must not know about
// round 1 vs round 2 vs round 3 vs retries. The bucket determines the message
// *vibe*, not the message text.
const AI_PROGRESS_MESSAGES: Record<string, string[]> = {
  // Pass 1, just kicked off — the model is still warming up.
  pass1_starting: [
    'Looking at your writing',
    'Settling in',
    'Reading from the top',
    'Getting acquainted with it',
  ],
  // Pass 1, text is streaming — this is the long middle stretch where
  // the model is annotating and most of the wait happens. Keep the bench
  // deep so the messages don't repeat on a slow review.
  pass1_writing: [
    'Going through it sentence by sentence',
    'Catching little issues',
    'Weighing word choice',
    'Studying the structure',
    'Considering each phrase',
    'Making notes as it reads',
    'Looking for sharper wording',
    'Following the line of thought',
    'Lining up the comments',
  ],
  // Pass 2, just kicked off — content refinement starting.
  pass2_starting: [
    'Taking another careful look',
    'Going back through it',
    'Thinking it over again',
    'Reviewing what was found',
  ],
  // Pass 2, streaming — improving content and phrasing.
  pass2_writing: [
    'Refining the feedback',
    'Sharpening the comments',
    'Reading more closely now',
    'Polishing the suggestions',
    'Tightening word choice',
    'Making sure nothing was missed',
    'Smoothing things out',
    'Almost there',
  ],
  // Pass 3, just kicked off — formatting/syntax fix starting.
  pass3_starting: [
    'Doing a final check',
    'One more look',
    'Tidying things up',
  ],
  // Pass 3, streaming — fixing markup formatting.
  pass3_writing: [
    'Cleaning up the details',
    'Almost ready',
    'Final touches',
    'Wrapping up',
  ],
  // A previous attempt failed and we're rotating to retry.
  retrying: [
    'Hit a small snag — trying again',
    'Giving that another go',
    'Working through a hiccup',
    'That didn’t land — retrying',
  ],
  // Job finished, DOM is animating the diffs.
  animating: [
    'Presenting the review',
    'Applying feedback',
    'Showing suggestions',
  ],
}
const AI_PROGRESS_FALLBACK: string[] = [
  'Working on it',
  'Hold on a moment',
  'Almost there',
]

export default function AiProgressStrip({ phase, attempt }: { phase: string | null; attempt: number }) {
  const messages = useMemo(() => {
    if (!phase) return AI_PROGRESS_FALLBACK
    return AI_PROGRESS_MESSAGES[phase] ?? AI_PROGRESS_FALLBACK
  }, [phase])
  const [idx, setIdx] = useState(0)
  const [typed, setTyped] = useState('')
  const [typingMode, setTypingMode] = useState<'typing' | 'deleting'>('typing')

  // On phase change, restart from a random message so two consecutive
  // phases don't both open with the first line in the bucket.
  useEffect(() => {
    setIdx(messages.length > 0 ? Math.floor(Math.random() * messages.length) : 0)
    setTyped('')
    setTypingMode('typing')
  }, [phase, attempt, messages.length])

  const full = (messages[idx] ?? messages[0] ?? '') + ' . . .'

  // Typewriter: type the descriptor out char-by-char, hold, backspace it,
  // then move to the next descriptor. No caret.
  useEffect(() => {
    if (typingMode === 'typing') {
      if (typed.length < full.length) {
        const t = setTimeout(() => setTyped(full.slice(0, typed.length + 1)), 45)
        return () => clearTimeout(t)
      }
      if (messages.length <= 1) return
      const t = setTimeout(() => setTypingMode('deleting'), 1700)
      return () => clearTimeout(t)
    }
    if (typed.length > 0) {
      const t = setTimeout(() => setTyped(full.slice(0, typed.length - 1)), 28)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      setIdx(i => (i + 1) % messages.length)
      setTypingMode('typing')
    }, 140)
    return () => clearTimeout(t)
  }, [typingMode, typed, full, messages.length])

  return (
    <div className="ws-ai-progress-row" role="status" aria-live="polite">
      <div className="ws-ai-loader" aria-hidden="true">
        <div className="ws-ai-dot" />
        <div className="ws-ai-dot" />
        <div className="ws-ai-dot" />
        <div className="ws-ai-dot" />
      </div>
      <span className="ws-ai-desc">{typed}</span>
    </div>
  )
}
