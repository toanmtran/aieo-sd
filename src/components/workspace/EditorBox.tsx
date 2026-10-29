'use client'

import type { WritingBox } from '@/types/database'
import { countBoxWords } from '@/lib/word-count'
import { useEffect, useState, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import Modal, { ConfirmModal } from '@/components/ui/Modal'
import AiNoticeModal, { noticeForJobError, type AiNotice } from '@/components/workspace/AiNotice'
import { useCreditsToast } from '@/components/ui/CreditsToast'
import { attachTrackedChanges, reconstructChanges } from '@/lib/workspace/tracked-changes'
import type { TrackedChange, TrackedChangeAuthor } from '@/lib/workspace/tracked-changes'
import { animateAiReview, finalizeAll as finalizeAiReviewAnimation, preparePreEditState } from '@/lib/workspace/ai-review-animation'
import { waitForAiJob } from '@/lib/ai-feedback/wait-for-job'
import { getAiFeedbackWordLimit } from '@/lib/utils'
import { renderMarkdown } from '@/lib/markdown'
import type { BoxRemark } from '@/components/workspace/types'
import { extractAcceptedText, extractPreviewText, selectedPreviewText, acceptedWordCount } from '@/lib/workspace/editor-text'
import { countWords } from '@/lib/word-count'
import AiProgressStrip from '@/components/workspace/AiProgressStrip'
import type { AiProvider } from '@/lib/ai-feedback/providers'

// Most words a box may hold.
const MAX_WORDS = 1000

// ─── EditorBox ────────────────────────────────────────────────────────────────
export default function EditorBox({ box, index, total, mode, trackedChangesRef, isOwner, remarks, currentUserId, author, isSubscribed, isAdmin, taskType, aiHighThinking, onAiHighThinkingChange, aiIncludePrompt, onAiIncludePromptChange, aiProvider, onAiProviderChange, mayHaveAiJob, onAiBoxBusy, onAiComplete, onCreditsUpdated, onSave, onModeChange, onMoveUp, onMoveDown, onDelete, onAddAfter, onSpanClick, onRemarkSave, onRemarkUpdate, onRemarkDelete, onRegisterEditor, onRegisterFlush, onActivate, onTitleCommit }: {
  box: WritingBox; index: number; total: number; mode: 'editing' | 'suggesting'
  trackedChangesRef: React.MutableRefObject<TrackedChange[]>
  isOwner: boolean
  remarks: BoxRemark[]
  currentUserId: string
  author: TrackedChangeAuthor
  isSubscribed: boolean
  isAdmin: boolean
  taskType: 'task1' | 'task2' | null
  aiHighThinking: boolean
  onAiHighThinkingChange: (v: boolean) => void
  aiIncludePrompt: boolean
  onAiIncludePromptChange: (v: boolean) => void
  aiProvider: AiProvider
  onAiProviderChange: (v: AiProvider) => void
  /** False when this box is known to have no AI review running. */
  mayHaveAiJob: (boxId: string) => boolean
  onAiBoxBusy: (boxId: string, busy: boolean) => void
  onAiComplete: (boxId: string) => Promise<void>
  onCreditsUpdated: (newBalance: number) => void
  onSave: (id: string, html: string) => void
  onModeChange: (id: string, m: 'editing' | 'suggesting') => void
  onMoveUp: () => void; onMoveDown: () => void; onDelete: () => void; onAddAfter: () => void
  onSpanClick: (cid: string, type: 'comment' | 'tracked', candidates?: Array<{ id: string; type: 'comment' | 'tracked' }>) => void
  onRemarkSave: (text: string) => void
  onRemarkUpdate: (id: string, text: string) => void
  onRemarkDelete: (id: string) => void
  onRegisterEditor: (el: HTMLElement | null) => void
  onRegisterFlush: (flush: () => void) => () => void
  onActivate: () => void
  onTitleCommit: (id: string, nextTitle: string) => Promise<boolean>
}) {
  const edRef = useRef<HTMLDivElement>(null)
  const holesRef = useRef<HTMLDivElement>(null)
  const nbRef = useRef<HTMLDivElement>(null)
  const wcRef = useRef<HTMLSpanElement>(null)
  const saveTimer = useRef<number | null>(null)
  const modeRef = useRef(mode)
  const detachRef = useRef<(() => void) | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  // Becomes true once the user clicks a mode button — gates the liquid-fill
  // animation so it never replays on page load / remount.
  const [modeInteracted, setModeInteracted] = useState(false)
  const [preview, setPreview] = useState<'accepted' | 'rejected' | null>(null)
  const [title, setTitle] = useState(box.title || '')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleVal, setTitleVal] = useState('')
  // Mirror `box.title` from the parent when it changes (e.g., after a
  // duplicate-title rollback or a realtime update from another user).
  useEffect(() => { setTitle(box.title || '') }, [box.title])
  const [optsOpen, setOptsOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [draftRemark, setDraftRemark] = useState<string | null>(null)
  const [editingRemarkId, setEditingRemarkId] = useState<string | null>(null)
  const [editingRemarkText, setEditingRemarkText] = useState<string>('')
  const [remarkDeleteConfirm, setRemarkDeleteConfirm] = useState<string | null>(null)
  const remarkTaRef = useRef<HTMLTextAreaElement | null>(null)

  // Place cursor at end when entering edit mode (like PlanBox)
  useEffect(() => {
    if (editingRemarkId !== null) {
      requestAnimationFrame(() => {
        const ta = remarkTaRef.current
        if (!ta) return
        ta.focus()
        const len = ta.value.length
        ta.setSelectionRange(len, len)
        ta.style.height = 'auto'
        ta.style.height = ta.scrollHeight + 'px'
      })
    }
  }, [editingRemarkId])

  function applyRemarkFormat(type: 'bold' | 'italic') {
    const ta = remarkTaRef.current
    if (!ta) return
    const wrap = type === 'bold' ? '**' : '*'
    const start = ta.selectionStart ?? 0
    const end = ta.selectionEnd ?? 0
    const currentVal = ta.value
    const selected = currentVal.substring(start, end)
    if (!selected) { ta.focus(); return }
    const next = currentVal.substring(0, start) + wrap + selected + wrap + currentVal.substring(end)
    if (editingRemarkId !== null) setEditingRemarkText(next)
    else setDraftRemark(next)
    requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(start + wrap.length, end + wrap.length)
    })
  }

  // ── AI feedback (subscribed users, Task 1 + Task 2) ───────────────────────
  // The AI provider call runs in a background worker on the Node server
  // (src/lib/ai-feedback/worker.ts) because a HIGH-thinking review can take
  // several minutes — far longer than one HTTP request should stay open.
  // Flow:
  //   1. POST /api/ai-feedback creates an `ai_feedback_jobs` row and kicks
  //      off the worker. Returns { job_id }.
  //   2. We subscribe to Realtime UPDATE events on that job row (with a
  //      polling fallback for missed updates / disconnects).
  //   3. When status hits 'done', we read result_html from the row and
  //      hand off to the character-by-character animation.
  //   4. Stop button → POST /api/ai-feedback/abort → status='aborted' →
  //      the worker bails on its next abort poll (every ~2s).
  const [aiLoading, setAiLoading] = useState(false)
  // Live progress signal pushed by the worker via Realtime UPDATEs
  // on the job row. The strip beside Editing|Suggesting reads these to
  // pick a rotating user-facing message — the phase string itself is
  // never shown to the user (would leak the round-1/round-2 internals).
  const [aiProgressPhase, setAiProgressPhase] = useState<string | null>(null)
  const [aiProgressAttempt, setAiProgressAttempt] = useState(0)
  // Derive the active round (1/2/3) from the phase prefix so we can detect
  // a single round dragging past 4 minutes — distinct from a slow *job*
  // overall, which is normal. retrying/animating phases don't trip this.
  const aiCurrentRound = useMemo(() => {
    if (!aiProgressPhase) return null
    const m = aiProgressPhase.match(/^pass(\d+)/)
    return m ? Number(m[1]) : null
  }, [aiProgressPhase])
  useEffect(() => {
    if (!aiLoading || aiCurrentRound == null) return
    const id = setTimeout(() => {
      creditsToast.showInfo({
        title: 'AI feature experiencing high demand',
        body: 'The review may take some time to finish. You can close the tab and come back — your review will be waiting.',
        durationMs: 10000,
      })
    }, 4 * 60 * 1000)
    return () => clearTimeout(id)
    // creditsToast is a fresh context value each render; the underlying
    // showInfo callback is stable, so the captured reference is safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiLoading, aiCurrentRound])
  const aiJobIdRef = useRef<string | null>(null)
  const aiAnimAbortRef = useRef<AbortController | null>(null)
  const aiCleanupRef = useRef<(() => void) | null>(null)
  // ── Admin replay ─────────────────────────────────────────────────────────
  // Admin-only "Replay AI review" — locally re-plays the same character-by-
  // character animation a real AI run produces, without touching the DB.
  // Visible only when isAdmin && !box.ai_review_dirty (i.e. the live
  // content_html is still the pristine post-AI snapshot). Purely local: no
  // realtime broadcast, no DB writes, no busy signal sent to peers.
  //
  // The replay calls `preparePreEditState` up front — that puts the editor
  // into the animation's own pre-edit state (sg-add emptied, sg-del plain,
  // cm-hl hidden), which IS the "original writing" view. The 10s thinking
  // wait and the playback therefore share one continuous DOM state, so
  // there is no class-toggle / re-render transition that could flash the
  // finished review.
  const [aiReplaying, setAiReplaying] = useState(false)
  const replayTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Race-free Stop: there is a 1-2s gap between clicking the AI button and
  // /api/ai-feedback returning the job_id. A Stop click during that gap had
  // no jobId to abort and was silently dropped (the user had to click Stop
  // again after the job_id arrived). The flag below remembers a pre-jobId
  // Stop click so we can fire the abort the moment the job_id is set.
  const pendingStopRef = useRef(false)
  const aiAvailable = taskType === 'task1' || taskType === 'task2'
  const aiFeedbackWordLimit = getAiFeedbackWordLimit(taskType ?? 'task1')
  // Confirmation modal shown before each AI feedback run. Both toggles
  // are seeded from the workspace-wide preference so a user who flipped
  // either one doesn't have to flip it back for every box. The
  // workspace-level pref is updated when the user submits, not on every
  // toggle, so cancelling the modal leaves the workspace pref unchanged.
  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [aiModalHighThinking, setAiModalHighThinking] = useState(aiHighThinking)
  const [aiModalIncludePrompt, setAiModalIncludePrompt] = useState(aiIncludePrompt)
  const [aiModalProvider, setAiModalProvider] = useState<AiProvider>(aiProvider)
  // Why AI feedback couldn't run or didn't finish, while that's on screen
  // (see AiNotice.tsx).
  const [aiNotice, setAiNotice] = useState<AiNotice | null>(null)
  // Per-component Supabase client. Used for the AI feedback Realtime
  // subscription + status poll. Memoised so we don't churn websocket
  // connections on every render.
  const aiSupabase = useMemo(() => createClient(), [])
  const creditsToast = useCreditsToast()

  // ── Resume in-flight AI jobs on mount / re-mount ───────────────────────
  // If the user closed the tab or lost network mid-AI, the worker keeps
  // running on Render. When the workspace re-mounts (refresh, navigate
  // back, reconnect), we re-attach to any pending/running job for this
  // writing box so the editor stays frozen and the progress strip stays
  // visible — as if the user never left. When the job finishes while the
  // user is back, we play the same character-by-character animation as
  // a fresh run. If the job has already finished by the time we mount,
  // the writing_boxes row already has the result in content_html, so
  // the editor shows the finished review without any extra work.
  useEffect(() => {
    let cancelled = false
    let didMarkBusy = false
    ;(async () => {
      if (!mayHaveAiJob(box.id)) return
      const { data: row } = await aiSupabase
        .from('ai_feedback_jobs')
        .select('id, status')
        .eq('writing_box_id', box.id)
        .in('status', ['pending', 'running'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (cancelled || !row) return

      const jobId = row.id as string
      // Re-enter the same loading state runAiFeedback uses. The freeze on
      // the editor (contentEditable=false) is driven by aiLoading, so
      // setting it true here re-freezes the box the moment we mount.
      // Setting onAiBoxBusy(box.id, true) tells the parent's writing_boxes
      // realtime listener to skip content_html updates for this box, so
      // the worker's final write doesn't clobber the editor before our
      // animation gets to run.
      setAiLoading(true)
      aiJobIdRef.current = jobId
      onAiBoxBusy(box.id, true)
      didMarkBusy = true
      setAiProgressPhase(null)
      setAiProgressAttempt(0)

      try {
        const result = await waitForAiJob(
          jobId,
          aiSupabase,
          (cleanup) => { aiCleanupRef.current = cleanup },
          ({ phase, attempt }) => {
            if (cancelled) return
            setAiProgressPhase(phase)
            setAiProgressAttempt(attempt)
          },
        )
        if (cancelled) return
        aiCleanupRef.current = null

        if (result.status === 'aborted') return
        if (result.status === 'error') {
          const notice = noticeForJobError(result.error_message)
          if (notice) {
            setAiNotice(notice)
            return
          }
          // Silent on resume — surfacing a generic alert for an error
          // that happened while the user was away is more annoying than
          // useful. The writing box content is unchanged either way.
          console.warn('[ai-feedback] resumed job failed:', result.error_message)
          return
        }
        if (!result.html) return

        // Mount the finished HTML and play the same character-by-character
        // animation as a fresh run — the user IS watching now, so they
        // should see the review being typed in. Same logic as runAiFeedback's
        // success branch (kept in sync — if you change one, change both).
        if (edRef.current && !cancelled) {
          edRef.current.innerHTML = result.html
          const animCtrl = new AbortController()
          aiAnimAbortRef.current = animCtrl
          setAiProgressPhase('animating')
          try {
            await animateAiReview(edRef.current, { signal: animCtrl.signal })
          } catch (animErr: any) {
            if (animErr?.name !== 'AbortError') {
              console.error('[ai-feedback] resume animation error', animErr)
              if (edRef.current) finalizeAiReviewAnimation(edRef.current)
            }
          } finally {
            aiAnimAbortRef.current = null
          }
          if (cancelled) return
          if (edRef.current) {
            reconstructChanges(edRef.current, box.id, trackedChangesRef.current)
          }
        }
        if (cancelled) return
        await onAiComplete(box.id)
        setTimeout(updateWC, 0)
        if (
          !cancelled &&
          typeof result.credits_used === 'number' &&
          typeof result.credits_remaining === 'number'
        ) {
          creditsToast.show({
            used: result.credits_used,
            remaining: result.credits_remaining,
          })
          onCreditsUpdated(result.credits_remaining)
        }
      } catch (err) {
        if (!cancelled) console.error('[ai-feedback] resume error', err)
      } finally {
        if (cancelled) return
        setAiLoading(false)
        setAiProgressPhase(null)
        setAiProgressAttempt(0)
        onAiBoxBusy(box.id, false)
        didMarkBusy = false
        aiJobIdRef.current = null
        aiCleanupRef.current?.()
        aiCleanupRef.current = null
      }
    })()
    return () => {
      cancelled = true
      // Tear down any subscriptions / pollers from waitForAiJob — leaving
      // them attached would leak websocket channels and DB polls across
      // remounts. Abort an in-flight animation so the next mount starts
      // clean. Clearing busy here is essential too: if the user navigates
      // away while we're mid-animation, leaving the busy flag set would
      // cause the writing_boxes listener to silently swallow future
      // collaborator updates to this box.
      aiCleanupRef.current?.()
      aiCleanupRef.current = null
      aiAnimAbortRef.current?.abort()
      aiAnimAbortRef.current = null
      if (didMarkBusy) {
        onAiBoxBusy(box.id, false)
        didMarkBusy = false
      }
    }
  // We only want this to fire once per writing box on mount; aiSupabase
  // is memoised and stable, and the various setters / refs we touch
  // don't need to be in the dep list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.id])

  async function runAiFeedback(highThinking: boolean, includePrompt: boolean, provider: AiProvider) {
    if (!edRef.current || aiLoading) return
    // Build the "all suggestions accepted" plain text the same way countBoxWords()
    // counts — anything else lets the editor's word-count bar disagree
    // with the gate (see extractAcceptedText for why).
    const acceptedText = extractAcceptedText(edRef.current)
    if (!acceptedText) {
      setAiNotice({ kind: 'empty' })
      return
    }
    // Guard against a stale modal: text could have grown between when the
    // user opened the confirmation modal and when they hit Submit. Server
    // is authoritative, but failing here gives the same UX as the click
    // gate (limit modal instead of a generic alert).
    const words = countWords(acceptedText)
    if (words > aiFeedbackWordLimit) {
      setAiNotice({ kind: 'word-limit', words })
      return
    }

    setAiLoading(true)
    // Reset the pre-jobId Stop flag for this run. (Belt-and-suspenders —
    // the run can't be entered while aiLoading is already true, but a
    // stale `true` from a previous run that ended without a Stop would
    // immediately bail this run if not cleared.)
    pendingStopRef.current = false
    // Tell the parent this box is mid-AI-feedback so its remark realtime
    // handler suppresses live updates for this box's remarks until
    // onAiComplete reconciles against the DB after the animation ends.
    onAiBoxBusy(box.id, true)
    // Heads-up to the user — AI runs are long. Tell them up front that
    // they can leave and come back without losing the result (we resume
    // the job on remount via the writing_box_id → ai_feedback_jobs
    // query in the EditorBox effect).
    creditsToast.showInfo({
      title: 'AI review started',
      body:
        'Hang in there — this typically takes around 5 minutes. You can close the tab and come back; your review will be waiting.',
      durationMs: 8000,
    })
    try {
      // 1) Create the job — this returns quickly (<1s).
      const startRes = await fetch('/api/ai-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          writing_box_id: box.id,
          accepted_text: acceptedText,
          high_thinking: highThinking,
          include_prompt: includePrompt,
          ai_provider: isAdmin ? provider : 'venice',
        }),
      })
      const startBody = await startRes.json().catch(() => ({}))
      if (!startRes.ok) {
        // 429 from our own route = the user has hit their per-minute /
        // per-hour / per-day quota. Distinct from the upstream-busy case
        // below, which is surfaced via the job row's error_message.
        if (startRes.status === 429) {
          setAiNotice({
            kind: 'rate-limited',
            message: typeof startBody?.error === 'string' && startBody.error
              ? startBody.error
              : 'You\'ve made too many AI feedback requests. Please wait a moment and try again.',
          })
          return
        }
        // 402 Payment Required = below per-task credit minimum. Carry
        // balance + required values into the modal so the message is
        // specific.
        if (startRes.status === 402) {
          const credits = Number(startBody?.credits ?? 0)
          const required = Number(startBody?.required ?? 0)
          const tt = startBody?.task_type
          setAiNotice({
            kind: 'credits',
            credits,
            required,
            taskType: tt === 'task1' || tt === 'task2' ? tt : null,
          })
          return
        }
        setAiNotice({ kind: 'failed', message: startBody?.error })
        return
      }
      const jobId: string = startBody.job_id
      if (!jobId) {
        setAiNotice({ kind: 'failed' })
        return
      }
      aiJobIdRef.current = jobId

      // If the user clicked Stop while we were waiting for the job_id,
      // fire the abort now — without this, the click was dropped and
      // the user had to click Stop again. waitForAiJob below will then
      // see the row flip to 'aborted' and resolve fast.
      if (pendingStopRef.current) {
        pendingStopRef.current = false
        fetch('/api/ai-feedback/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ job_id: jobId }),
        }).catch(err => console.error('[ai-feedback/abort]', err))
      }

      // 2) Wait for the job to finish — Realtime first, with a polling
      //    fallback so a dropped subscription doesn't strand us forever.
      //    onProgress feeds phase/attempt updates to the strip beside
      //    Editing|Suggesting. The strip handles its own message rotation;
      //    we just forward the raw signal.
      setAiProgressPhase(null)
      setAiProgressAttempt(0)
      const result = await waitForAiJob(
        jobId,
        aiSupabase,
        (cleanup) => { aiCleanupRef.current = cleanup },
        ({ phase, attempt }) => {
          setAiProgressPhase(phase)
          setAiProgressAttempt(attempt)
        },
      )
      aiCleanupRef.current = null

      if (result.status === 'aborted') return
      if (result.status === 'error') {
        // A marked failure (wrong task type, provider busy, worker died, timed
        // out) gets its own notice; anything else shows the error itself.
        setAiNotice(noticeForJobError(result.error_message) ?? { kind: 'failed', message: result.error_message ?? undefined })
        return
      }
      if (!result.html) {
        setAiNotice({ kind: 'failed', message: 'The AI returned an empty result. Please try again.' })
        return
      }

      // 3) Mount the AI HTML and play the character-by-character animation.
      //    Editor stays contentEditable=false (frozen) for the entire
      //    duration because aiLoading is still true. The animation has its
      //    own AbortController so the user can interrupt the playback even
      //    after the AI work has completed.
      if (edRef.current) {
        edRef.current.innerHTML = result.html
        const animCtrl = new AbortController()
        aiAnimAbortRef.current = animCtrl
        setAiProgressPhase('animating')
        try {
          await animateAiReview(edRef.current, { signal: animCtrl.signal })
        } catch (animErr: any) {
          if (animErr?.name !== 'AbortError') {
            console.error('[ai-feedback] animation error', animErr)
            if (edRef.current) finalizeAiReviewAnimation(edRef.current)
          }
          // For both abort and unexpected errors, the DOM is finalized —
          // fall through to the reconstruction step below.
        } finally {
          aiAnimAbortRef.current = null
        }
        if (edRef.current) {
          reconstructChanges(edRef.current, box.id, trackedChangesRef.current)
        }
      }
      // Notify parent to reload comments + clear remarks for this box.
      await onAiComplete(box.id)
      // Update word count
      setTimeout(updateWC, 0)
      // Slide in the bottom-right credit toast. We only show this when
      // the worker recorded a charge — credits_used stays null if the
      // billing step failed.
      if (
        typeof result.credits_used === 'number' &&
        typeof result.credits_remaining === 'number'
      ) {
        creditsToast.show({
          used: result.credits_used,
          remaining: result.credits_remaining,
        })
        onCreditsUpdated(result.credits_remaining)
      }
    } catch (e: any) {
      console.error('[ai-feedback]', e)
      setAiNotice({ kind: 'failed' })
    } finally {
      setAiLoading(false)
      setAiProgressPhase(null)
      setAiProgressAttempt(0)
      onAiBoxBusy(box.id, false)
      aiJobIdRef.current = null
      aiCleanupRef.current?.()
      aiCleanupRef.current = null
      aiAnimAbortRef.current = null
    }
  }

  async function runReplay() {
    if (!edRef.current || aiLoading || aiReplaying) return
    const ed = edRef.current
    // Tell the parent's writing_boxes realtime listener to ignore live
    // content_html updates for this box during the replay (purely local —
    // markAiBoxBusy never broadcasts; it only flips a local Set). Without
    // this, a peer typing while we're animating would overwrite the
    // editor mid-playback.
    onAiBoxBusy(box.id, true)
    setAiReplaying(true)
    // Flip the editor into the animation's pre-edit state NOW — this is
    // what the writing looked like before the AI review (sg-add emptied,
    // sg-del plain, cm-hl hidden). It stays exactly like this through the
    // 10s "thinking" wait, then animateAiReview (skipPrepare) reveals each
    // change from this same DOM state — no transition, no flash.
    preparePreEditState(ed)
    // Mimic the same loading-strip cadence a real AI run produces. The
    // strip picks rotating messages from AI_PROGRESS_MESSAGES keyed by
    // phase; we step pass1 → pass2 so the 10s wait looks authentic.
    setAiLoading(true)
    setAiProgressPhase('pass1_starting')
    setAiProgressAttempt(1)
    // Single abort controller for the whole replay — Stop button calls
    // abort() and both the wait promise and the animation bail out.
    const replayCtrl = new AbortController()
    aiAnimAbortRef.current = replayCtrl
    const midSwitch = setTimeout(() => {
      if (!replayCtrl.signal.aborted) setAiProgressPhase('pass2_writing')
    }, 5000)
    let aborted = false
    try {
      await new Promise<void>((resolve) => {
        if (replayCtrl.signal.aborted) { aborted = true; resolve(); return }
        const t = setTimeout(() => {
          replayCtrl.signal.removeEventListener('abort', onAbort)
          replayTimeoutRef.current = null
          resolve()
        }, 10000)
        replayTimeoutRef.current = t
        const onAbort = () => {
          clearTimeout(t)
          replayTimeoutRef.current = null
          aborted = true
          resolve()
        }
        replayCtrl.signal.addEventListener('abort', onAbort, { once: true })
      })
      if (aborted) return
      clearTimeout(midSwitch)
      setAiProgressPhase('animating')
      // skipPrepare: the editor is already in pre-edit state from above.
      await animateAiReview(ed, { signal: replayCtrl.signal, skipPrepare: true })
    } catch (animErr: any) {
      if (animErr?.name !== 'AbortError') {
        console.error('[ai-replay] animation error', animErr)
      }
    } finally {
      clearTimeout(midSwitch)
      if (replayTimeoutRef.current) {
        clearTimeout(replayTimeoutRef.current)
        replayTimeoutRef.current = null
      }
      if (aiAnimAbortRef.current === replayCtrl) aiAnimAbortRef.current = null
      // Always finalize: restores the editor to the full review whether the
      // replay finished, was aborted mid-animation, or was aborted during
      // the 10s wait (where animateAiReview never ran). Idempotent.
      finalizeAiReviewAnimation(ed)
      setAiReplaying(false)
      setAiLoading(false)
      setAiProgressPhase(null)
      setAiProgressAttempt(0)
      onAiBoxBusy(box.id, false)
    }
  }

  function stopAiFeedback() {
    // Abort the playback animation (if we're past the AI work).
    aiAnimAbortRef.current?.abort()
    // Replay is purely local — no job to cancel server-side. The abort
    // above already cancels both its 10s wait and its animation.
    if (aiReplaying) return
    // Tell the server to flag the job as aborted. The worker polls
    // the job status every ~2s and will bail out when it sees the flag.
    // Fire-and-forget: we don't block the UI on the network.
    const jobId = aiJobIdRef.current
    if (jobId) {
      fetch('/api/ai-feedback/abort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId }),
      }).catch(err => console.error('[ai-feedback/abort]', err))
    } else if (aiLoading) {
      // Race: user clicked Stop before /api/ai-feedback returned the
      // job_id. Mark a pending stop — runAiFeedback will fire the abort
      // the moment the job_id is set. Without this, the first Stop
      // click during the create-job window was silently swallowed and
      // the user had to click again.
      pendingStopRef.current = true
    }
  }

  // Cancel any in-flight AI work + animation when the box unmounts.
  useEffect(() => () => {
    aiAnimAbortRef.current?.abort()
    aiCleanupRef.current?.()
    if (replayTimeoutRef.current) {
      clearTimeout(replayTimeoutRef.current)
      replayTimeoutRef.current = null
    }
    const jobId = aiJobIdRef.current
    if (jobId) {
      // Best-effort abort on unmount. We don't await — the box is going away.
      fetch('/api/ai-feedback/abort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId }),
        keepalive: true,
      }).catch(() => { /* swallow — page might be unloading */ })
    }
  }, [])

  // Keep modeRef current so native listeners see the latest mode.
  // Google Docs-like: switching modes does NOT strip tracked changes.
  // sg-add/sg-del spans remain visible and clickable in both modes.
  const prevModeRef = useRef(mode)
  useEffect(() => {
    const prev = prevModeRef.current
    prevModeRef.current = mode
    modeRef.current = mode
    if (!edRef.current) return
    const ed = edRef.current

    if (prev === 'suggesting' && mode === 'editing') {
      // ── Suggesting → Editing ──────────────────────────────────────────────
      // Keep sg-add/sg-del spans in the DOM (do NOT strip them).
      // Rebuild TrackedChange records from DOM (they may reference stale els).
      reconstructChanges(ed, box.id, trackedChangesRef.current)

      // Save the current HTML (with tracked-change spans preserved)
      onSave(box.id, ed.innerHTML)
    } else if (prev === 'editing' && mode === 'suggesting') {
      // ── Editing → Suggesting ──────────────────────────────────────────────
      // Rebuild tracked-change records (in case spans were accepted/rejected
      // while in editing mode and the changes array is stale).
      reconstructChanges(ed, box.id, trackedChangesRef.current)
    }
  }, [mode])

  // Attach tracked-changes engine (native beforeinput in capture phase)
  useEffect(() => {
    if (!edRef.current) return
    detachRef.current = attachTrackedChanges(
      edRef.current,
      () => modeRef.current,
      box.id,
      trackedChangesRef.current,
      author,
      () => {
        if (edRef.current) {
          setTimeout(updateWC, 0)
          if (saveTimer.current) clearTimeout(saveTimer.current)
          saveTimer.current = window.setTimeout(() => {
            if (edRef.current) onSave(box.id, edRef.current.innerHTML)
          }, 1500)
        }
      }
    )
    return () => { detachRef.current?.(); detachRef.current = null }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.id])

  // Initialize content once — never again (prevents cursor jump)
  useEffect(() => {
    if (edRef.current) {
      edRef.current.innerHTML = box.content_html || ''
      reconstructChanges(edRef.current, box.id, trackedChangesRef.current)
      onRegisterEditor(edRef.current)
      updateWC()
    }
    return () => onRegisterEditor(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.id])

  // Save now rather than after the debounce when the page is hidden or
  // closing, or when this box unmounts (navigating elsewhere in the app,
  // switching to the Plan tab), so the last edit isn't lost.
  // `ed` is captured up front: edRef is already cleared when an unmount
  // cleanup runs, but the detached node still holds the content.
  useEffect(() => {
    const ed = edRef.current
    const flush = () => {
      if (!saveTimer.current || !ed) return
      clearTimeout(saveTimer.current)
      saveTimer.current = null
      onSave(box.id, ed.innerHTML)
    }
    const unregister = onRegisterFlush(flush)
    return () => { unregister(); flush() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.id])

  // The binder holes run the notebook's height. The ResizeObserver reports
  // its height as part of the browser's own layout (on first observing it,
  // and whenever it changes), so nothing here makes the browser lay the page
  // out again, and the holes are only touched when their number changes.
  // (The margin line is plain CSS: .ws-margin-line.)
  useEffect(() => {
    const nb = nbRef.current
    if (!nb) return
    const ro = new ResizeObserver(([entry]) => {
      const holes = holesRef.current
      if (!holes) return
      const height = entry.borderBoxSize?.[0]?.blockSize ?? nb.offsetHeight
      if (!height) return
      const n = Math.max(1, Math.floor((height - 34) / 30))
      if (holes.childElementCount === n) return
      holes.innerHTML = '<div class="ws-hole"></div>'.repeat(n)
    })
    ro.observe(nb)
    return () => ro.disconnect()
  }, [])

  function updateWC() {
    if (edRef.current && wcRef.current) {
      wcRef.current.textContent = String(
        countBoxWords(edRef.current, preview === 'rejected' ? 'rejected' : 'accepted')
      )
    }
  }

  function handleInput() {
    // Keep tracked-change records in sync with the DOM after free edits.
    // In editing mode, the browser modifies sg-add/sg-del content directly
    // (Google Docs-style) — reconstructChanges refreshes each change's text
    // field and removes any spans that were emptied by deletions.
    if (edRef.current) {
      reconstructChanges(edRef.current, box.id, trackedChangesRef.current)
    }
    updateWC()
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { if (edRef.current) onSave(box.id, edRef.current.innerHTML) }, 1500)
  }

  function handleBlur() {
    setFocused(false)
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    if (edRef.current) onSave(box.id, edRef.current.innerHTML)
  }

  function handlePaste(e: React.ClipboardEvent) {
    // In suggesting mode the engine's insertFromPaste handler takes over via beforeinput.
    // In editing mode, enforce word limit.
    if (mode === 'suggesting') return
    e.preventDefault(); if (!edRef.current) return
    // Strip \r (carriage returns) from the pasted text. In a white-space: pre-wrap
    // contentEditable element, Chrome will insert literal \r characters into text nodes.
    // These characters are invisible and don't break lines, but they require the user
    // to press backspace multiple times to delete them.
    // We also strip trailing spaces before newlines, as they cause a similar issue
    // where the user must backspace multiple times at the end of a paragraph.
    let paste = e.clipboardData.getData('text').replace(/\r/g, '').replace(/[ \t]+(\n|$)/g, '$1')
    const avail = MAX_WORDS - countBoxWords(edRef.current); if (avail <= 0) return
    const words = paste.trim().split(/\s+/).filter(Boolean)
    if (words.length > avail) paste = words.slice(0, avail).join(' ') + ' '
    document.execCommand('insertText', false, paste)
  }

  function handleClick(e: React.MouseEvent) {
    onActivate()
    if (preview) return
    // While the AI review is still being generated / relayed, its
    // insertions, deletions and comments aren't finalised content yet —
    // clicking one must not open the (empty) top comment section.
    if (aiLoading || aiReplaying) return
    const target = e.target as Element

    // ── Collect ALL overlapping clickable spans at the click point ──────────
    // Walk the ancestor chain from the click target up to the editor root,
    // collecting every cm-hl (comment) and sg-add / sg-del (tracked change)
    // along the way. Overlapping comments and tracked changes are stored as
    // nested spans of arbitrary depth — the ancestor walk naturally captures
    // all of them, ordered innermost-first. openSpan then cycles through the
    // list on repeat clicks so each hidden layer can be revealed in turn.
    const candidates: Array<{ id: string; type: 'comment' | 'tracked' }> = []
    const seen = new Set<string>()
    let cur: Element | null = target
    while (cur && edRef.current && edRef.current.contains(cur)) {
      const cls = cur.classList
      if (cls) {
        if (cls.contains('cm-hl')) {
          const id = (cur as HTMLElement).dataset.cid
          if (id) {
            const key = `comment:${id}`
            if (!seen.has(key)) { seen.add(key); candidates.push({ id, type: 'comment' }) }
          }
        } else if (cls.contains('sg-add') || cls.contains('sg-del')) {
          const el = cur as HTMLElement
          const id = el.dataset.sgId || el.dataset.cid
          if (id) {
            const key = `tracked:${id}`
            if (!seen.has(key)) { seen.add(key); candidates.push({ id, type: 'tracked' }) }
          }
        }
      }
      cur = cur.parentElement
    }

    // Reorder: tracked changes always come before comments in the cycle.
    // DOM nesting alone is unreliable because adding a comment over an
    // existing sg-del splits the text node inside the sg-del, so the new
    // cm-hl ends up nested INSIDE the sg-del even though the comment is
    // semantically the "wider" layer. Users think of a deletion/addition as
    // the more specific thing and expect it to surface first.
    const ordered = [
      ...candidates.filter(c => c.type === 'tracked'),
      ...candidates.filter(c => c.type === 'comment'),
    ]

    if (ordered.length > 0) {
      e.stopPropagation()
      const first = ordered[0]
      onSpanClick(first.id, first.type, ordered)
    }
  }

  function copyText() {
    if (!edRef.current) return
    navigator.clipboard.writeText(extractPreviewText(edRef.current, 'accepted'))
  }

  function enterPreview(m: 'accepted' | 'rejected') {
    setPreview(m); setOptsOpen(false)
    if (edRef.current) edRef.current.contentEditable = 'false'
  }
  function exitPreview() {
    setPreview(null)
    if (edRef.current) edRef.current.contentEditable = 'true'
  }

  // Refresh the word count whenever the preview mode changes — the rejected
  // view counts the original (changes rejected), all others count accepted.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { updateWC() }, [preview])

  useEffect(() => {
    if (!preview) return
    const handlePreviewCopy = (e: ClipboardEvent) => {
      if (!edRef.current) return
      const text = selectedPreviewText(edRef.current, preview)
      if (!text) return
      if (!e.clipboardData) return
      e.preventDefault()
      e.clipboardData.setData('text/plain', text)
    }
    document.addEventListener('copy', handlePreviewCopy)
    return () => document.removeEventListener('copy', handlePreviewCopy)
  }, [preview])

  const previewCls = preview === 'accepted' ? 'view-accepted' : preview === 'rejected' ? 'view-rejected' : ''

  return (
    <div className={`ws-nb-group ${previewCls}${(remarks.length > 0 || draftRemark !== null) ? ' has-remark' : ''}`} data-gid={box.id}>
      {/* Collapsed folder */}
      {collapsed && (
        <div className="ws-nb-folder" onClick={() => setCollapsed(false)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--amber)" strokeWidth="2" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          <span className="ws-nb-fname">{title || `Box ${index + 1}`}</span>
          <span style={{ opacity: .6, fontSize: 13, fontWeight: 600, marginLeft: 6, fontStyle: 'italic' }}>click to expand</span>
        </div>
      )}

      {/* Expandable body */}
      <div className="ws-nb-body" style={{ gridTemplateRows: collapsed ? '0fr' : '1fr' }}>
        <div className="ws-nb-body-inner" style={{ opacity: collapsed ? 0 : 1, pointerEvents: collapsed ? 'none' : 'auto' }}>
          {/* Mode tabs */}
          <div className="ws-mode-bar">
            <div className="ws-mode-pill">
              <button className={`ws-mode-btn${modeInteracted ? ' anim' : ''}${mode === 'editing' ? ' active' : ''}`} onClick={() => { setModeInteracted(true); onModeChange(box.id, 'editing') }}><span>Editing</span></button>
              <div className="ws-mode-sep" />
              <button className={`ws-mode-btn${modeInteracted ? ' anim' : ''}${mode === 'suggesting' ? ' active' : ''}`} onClick={() => { setModeInteracted(true); onModeChange(box.id, 'suggesting') }}><span>Suggesting</span></button>
            </div>
            {aiLoading && (
              <AiProgressStrip phase={aiProgressPhase} attempt={aiProgressAttempt} />
            )}
          </div>

          {/* Outer wrapper with overlaid toolbars */}
          <div className="ws-nb-outer">
            {/* 3-dot view mode menu */}
            <div className={`ws-left-bar${optsOpen ? ' active' : ''}`}>
              <div className="ws-bb-group">
                <button className="ws-bb-btn" onClick={e => { e.stopPropagation(); setOptsOpen(o => !o) }} title="View options">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
                </button>
              </div>
              <div className={`ws-opts-menu${optsOpen ? ' show' : ''}`}>
                <button className="ws-opt-btn" onClick={() => enterPreview('accepted')}>View All Changes Accepted</button>
                <button className="ws-opt-btn" onClick={() => enterPreview('rejected')}>View All Changes Rejected</button>
              </div>
            </div>

            {/* Title bar */}
            <div className={`ws-title-wrap${preview ? ' force-show' : ''}`}>
              {preview ? (
                <button className="ws-title-btn" style={{ background: 'var(--color-bright-yellow)', color: 'var(--color-black)' }} onClick={exitPreview}>
                  <strong>Exit</strong> View All Changes {preview === 'accepted' ? 'Accepted' : 'Rejected'}
                </button>
              ) : editingTitle ? (
                <input
                  className="ws-title-input" autoFocus value={titleVal}
                  onChange={e => setTitleVal(e.target.value.split(/\s+/).slice(0, 8).join(' '))}
                  onBlur={async () => {
                    const next = titleVal.trim()
                    // Skip commit if unchanged — avoids spurious DB writes and modal flashes.
                    if (next === (title || '')) { setEditingTitle(false); return }
                    const ok = await onTitleCommit(box.id, next)
                    if (ok) setTitle(next)
                    // On failure (duplicate), revert visual state to the previous title.
                    setEditingTitle(false)
                  }}
                  onKeyDown={async e => {
                    if (e.key === 'Enter') {
                      const next = titleVal.trim()
                      if (next === (title || '')) { setEditingTitle(false); return }
                      const ok = await onTitleCommit(box.id, next)
                      if (ok) setTitle(next)
                      setEditingTitle(false)
                    } else if (e.key === 'Escape') {
                      setEditingTitle(false)
                    }
                  }}
                  placeholder="Enter a title"
                />
              ) : (
                <button className="ws-title-btn" onClick={() => { setTitleVal(title); setEditingTitle(true) }}>
                  {title || 'Add Title'}
                </button>
              )}
            </div>

            {/* Right toolbar */}
            <div className="ws-box-bar">
              <div className="ws-bb-group">
                <button className={`ws-bb-btn${index === 0 ? ' disabled' : ''}`} onClick={onMoveUp} title="Move up">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="18 15 12 9 6 15"/></svg>
                </button>
                <button className={`ws-bb-btn${index === total - 1 ? ' disabled' : ''}`} onClick={onMoveDown} title="Move down">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
                <div className="ws-bb-sep" />
                <button className="ws-bb-btn" onClick={copyText} title="Copy text">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>
                {aiAvailable && isAdmin && !aiLoading && !preview && (
                  <>
                    <div className="ws-bb-sep" />
                    <button
                      className="ws-bb-btn ws-bb-btn-ai"
                      onClick={(e) => {
                        e.stopPropagation()
                        runReplay()
                      }}
                      title="Replay AI review (admin)"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 12a9 9 0 1 0 3-6.7" />
                        <polyline points="3 4 3 10 9 10" />
                      </svg>
                    </button>
                  </>
                )}
                {aiAvailable && (
                  <>
                    <div className="ws-bb-sep" />
                    <button
                      className={`ws-bb-btn${aiLoading ? ' ws-bb-btn-ai-active' : ' ws-bb-btn-ai'}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (aiLoading) {
                          stopAiFeedback()
                          return
                        }
                        // Block the run if the accepted-text view exceeds the
                        // task-specific cap. Server enforces the same limit; this
                        // gate just gives a clearer error path for the common
                        // case. Compute the count from the same accepted-text
                        // we'd send to the API so the UI and server agree.
                        if (edRef.current) {
                          const words = acceptedWordCount(edRef.current)
                          if (words > aiFeedbackWordLimit) {
                            setAiNotice({ kind: 'word-limit', words })
                            return
                          }
                        }
                        // Check subscription before showing the confirmation modal
                        if (!isSubscribed) {
                          setAiNotice({ kind: 'invite-only' })
                          return
                        }
                        // Re-seed the modal toggles from the workspace-wide
                        // preferences each time we open it, so a recent
                        // change in another box is reflected here.
                        setAiModalHighThinking(aiHighThinking)
                        setAiModalIncludePrompt(aiIncludePrompt)
                        setAiModalProvider(aiProvider)
                        setAiModalOpen(true)
                      }}
                      title={aiLoading ? 'Stop AI feedback' : 'Get AI feedback'}
                    >
                      {aiLoading ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3z"/>
                          <path d="M19 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z"/>
                        </svg>
                      )}
                    </button>
                  </>
                )}
                <div className="ws-bb-sep" />
                {isOwner && (
                  <button className="ws-bb-btn danger" onClick={onDelete} title="Delete box">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  </button>
                )}
              </div>
            </div>

            {/* Notebook card */}
            <div ref={nbRef} className={`ws-notebook${focused ? ' focused' : ''}${aiLoading ? ' ws-ai-busy' : ''}`}>
              <div ref={holesRef} className="ws-holes" />
              <div className="ws-margin-line" />
              <div className="ws-ed-area">
                <div
                  ref={edRef}
                  className="ws-ed"
                  contentEditable={!preview && !aiLoading}
                  suppressContentEditableWarning
                  spellCheck={false}
                  data-ph="Start writing…"
                  onInput={handleInput}
                  onBlur={handleBlur}
                  onFocus={() => {
                    setFocused(true)
                    onActivate()
                  }}
                  onPaste={handlePaste}
                  onClick={handleClick}
                />
              </div>
              <div className="ws-wc-bar">
                <span ref={wcRef} className="ws-wc-n">0</span>
              </div>
            </div>
          </div>

          {/* Remark boxes — below the writing block. One per user, max 3.
              Hidden during admin replay so the "AI thinking → review reveal"
              illusion isn't broken by the AI's overall remark sitting in
              place from the moment the replay starts. */}
          {!aiReplaying && remarks.map(r => {
            const mine = r.author_id === currentUserId
            const isEditing = editingRemarkId === r.id
            return (
              <div key={r.id} className="ws-remark-container">
                <div className="ws-remark-connector" />
                <div
                  className={`ws-remark-box${isEditing ? ' ws-remark-editing' : ''}${mine && !isEditing ? ' ws-remark-mine' : ''}`}
                  onClick={(e) => {
                    if (!mine || isEditing) return
                    const t = e.target as HTMLElement
                    if (t.closest('.ws-remark-box-bar')) return
                    setEditingRemarkId(r.id)
                    setEditingRemarkText(r.text)
                  }}
                >
                  <div className="ws-remark-head">
                    <div className="ws-remark-badge" title={r.author_name}>
                      {r.author_avatar
                        ? <img src={r.author_avatar} alt={r.author_name} />
                        : <span>{(r.author_name || '?').charAt(0).toUpperCase()}</span>}
                    </div>
                    <span className="ws-remark-author">{r.author_name}</span>
                  </div>

                  {/* Top-right hover button bar — own remarks only */}
                  {mine && (
                    <div className="ws-remark-box-bar">
                      <div className="ws-bb-group">
                        <button
                          className="ws-bb-btn ws-plan-fmt-btn"
                          onMouseDown={(e) => { e.preventDefault(); applyRemarkFormat('bold') }}
                          title="Bold"
                        >
                          <span style={{ fontWeight: 700, fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>B</span>
                        </button>
                        <button
                          className="ws-bb-btn ws-plan-fmt-btn"
                          onMouseDown={(e) => { e.preventDefault(); applyRemarkFormat('italic') }}
                          title="Italic"
                        >
                          <span style={{ fontStyle: 'italic', fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>i</span>
                        </button>
                        <div className="ws-bb-sep" />
                        <button
                          className="ws-bb-btn danger"
                          onClick={(e) => { e.stopPropagation(); setRemarkDeleteConfirm(r.id) }}
                          title="Delete remark"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                        </button>
                      </div>
                    </div>
                  )}

                  {isEditing ? (
                    <textarea
                      ref={el => { remarkTaRef.current = el }}
                      className="ws-remark-ta"
                      value={editingRemarkText}
                      rows={1}
                      onChange={e => {
                        setEditingRemarkText(e.target.value)
                        e.target.style.height = 'auto'
                        e.target.style.height = e.target.scrollHeight + 'px'
                      }}
                      onBlur={() => {
                        const txt = editingRemarkText.trim()
                        if (txt && txt !== r.text) onRemarkUpdate(r.id, txt)
                        setEditingRemarkId(null)
                        setEditingRemarkText('')
                      }}
                    />
                  ) : (
                    <div className="ws-remark-text ws-remark-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(r.text) }} />
                  )}
                </div>
              </div>
            )
          })}
          {draftRemark !== null && (
            <div className="ws-remark-container">
              <div className="ws-remark-connector" />
              <div className="ws-remark-box ws-remark-draft ws-remark-editing">
                {/* Top-right button bar always visible for draft */}
                <div className="ws-remark-box-bar">
                  <div className="ws-bb-group">
                    <button
                      className="ws-bb-btn ws-plan-fmt-btn"
                      onMouseDown={(e) => { e.preventDefault(); applyRemarkFormat('bold') }}
                      title="Bold"
                    >
                      <span style={{ fontWeight: 700, fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>B</span>
                    </button>
                    <button
                      className="ws-bb-btn ws-plan-fmt-btn"
                      onMouseDown={(e) => { e.preventDefault(); applyRemarkFormat('italic') }}
                      title="Italic"
                    >
                      <span style={{ fontStyle: 'italic', fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>i</span>
                    </button>
                    <div className="ws-bb-sep" />
                    <button
                      className="ws-bb-btn danger"
                      onMouseDown={(e) => { e.preventDefault() }}
                      onClick={(e) => { e.stopPropagation(); setDraftRemark(null) }}
                      title="Discard remark"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>
                <textarea
                  ref={el => { remarkTaRef.current = el; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }}
                  className="ws-remark-ta"
                  placeholder="Enter your remark for this box…"
                  value={draftRemark}
                  autoFocus
                  rows={1}
                  onChange={e => {
                    setDraftRemark(e.target.value)
                    e.target.style.height = 'auto'
                    e.target.style.height = e.target.scrollHeight + 'px'
                  }}
                  onBlur={() => {
                    const txt = (draftRemark || '').trim()
                    if (txt) { onRemarkSave(txt); setDraftRemark(null) }
                    else setDraftRemark(null)
                  }}
                />
              </div>
            </div>
          )}
          <ConfirmModal
            open={remarkDeleteConfirm !== null}
            title="Delete this remark?"
            message="This cannot be undone."
            danger
            onConfirm={() => { if (remarkDeleteConfirm) { onRemarkDelete(remarkDeleteConfirm); setRemarkDeleteConfirm(null) } }}
            onClose={() => setRemarkDeleteConfirm(null)}
          />
        </div>
      </div>

      {/* Action row */}
      {!collapsed && (
        <div className="ws-act-row">
          {isOwner && (
            <button className="ws-act-btn" onClick={onAddAfter}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              New box
            </button>
          )}
          {!remarks.some(r => r.author_id === currentUserId) && draftRemark === null && (
            <button className="ws-act-btn ws-act-remark" onClick={() => setDraftRemark('')}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              Remark
            </button>
          )}
          <button className="ws-act-btn" onClick={() => setCollapsed(c => !c)}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="18 15 12 9 6 15"/></svg>
            Collapse
          </button>
        </div>
      )}
      <Modal open={aiModalOpen} onClose={() => setAiModalOpen(false)}>
        <h3 className="text-xl font-extrabold text-black mb-2">Run AI feedback?</h3>
        <p className="text-base font-medium text-black mb-5 leading-relaxed">
          The AI will review the current text and add tracked edits and comments.
        </p>
        <div className="ws-ai-toggles">
          {/* [TEMPORARY] Hidden for now to force high thinking mode globally. */}
          <label className="ws-ai-toggle" style={{ display: 'none' }}>
            <span className="ws-ai-toggle-label">
              <span className="ws-ai-toggle-title">High Thinking</span>
              <span className="ws-ai-toggle-sub">Slower, more thorough</span>
            </span>
            <span
              className={`ws-ai-toggle-switch${aiModalHighThinking ? ' on' : ''}`}
              role="switch"
              aria-checked={aiModalHighThinking}
              tabIndex={0}
              onClick={() => setAiModalHighThinking(v => !v)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  setAiModalHighThinking(v => !v)
                }
              }}
            >
              <span className="ws-ai-toggle-knob" />
            </span>
          </label>
          <label className="ws-ai-toggle">
            <span className="ws-ai-toggle-label">
              <span className="ws-ai-toggle-title">Include Task Prompt</span>
              <span className="ws-ai-toggle-sub">Send the question as context</span>
            </span>
            <span
              className={`ws-ai-toggle-switch${aiModalIncludePrompt ? ' on' : ''}`}
              role="switch"
              aria-checked={aiModalIncludePrompt}
              tabIndex={0}
              onClick={() => setAiModalIncludePrompt(v => !v)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  setAiModalIncludePrompt(v => !v)
                }
              }}
            >
              <span className="ws-ai-toggle-knob" />
            </span>
          </label>
          {isAdmin && (
            <div className="ws-ai-provider-row" role="group" aria-label="AI provider">
              <span className="ws-ai-toggle-label">
                <span className="ws-ai-toggle-title">AI Provider</span>
                <span className="ws-ai-toggle-sub">Choose the upstream service for this run</span>
              </span>
              <span className="ws-ai-provider-segment">
                <button
                  type="button"
                  className={aiModalProvider === 'venice' ? 'active' : ''}
                  onClick={() => setAiModalProvider('venice')}
                >
                  Venice
                </button>
                <button
                  type="button"
                  className={aiModalProvider === 'openrouter' ? 'active' : ''}
                  onClick={() => setAiModalProvider('openrouter')}
                >
                  OpenRouter
                </button>
              </span>
            </div>
          )}
        </div>
        <div className="flex gap-3 justify-end mt-6">
          <button
            onClick={() => setAiModalOpen(false)}
            className="btn-ghost text-sm py-2 px-5"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              // const ht = aiModalHighThinking
              const ht = true // Forced to true for now per user request
              const ip = aiModalIncludePrompt
              const provider = isAdmin ? aiModalProvider : 'venice'
              setAiModalOpen(false)
              // Persist the preferences for this workspace before
              // kicking off — even if the user aborts the run, they've
              // expressed intent and next time the modal should
              // reflect it.
              onAiHighThinkingChange(ht)
              onAiIncludePromptChange(ip)
              if (isAdmin) onAiProviderChange(provider)
              runAiFeedback(ht, ip, provider)
            }}
            className="btn-primary text-sm py-2 px-5"
          >
            Submit
          </button>
        </div>
      </Modal>
      <AiNoticeModal
        notice={aiNotice}
        taskType={taskType}
        wordLimit={aiFeedbackWordLimit}
        onClose={() => setAiNotice(null)}
      />
    </div>
  )
}
