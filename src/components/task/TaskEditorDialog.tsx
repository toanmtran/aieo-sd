'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Overlay } from '@/components/ui/Modal'
import TagInput, { type TagValue } from '@/components/ui/TagInput'
import { SnapshotTabs, type SnapshotData } from '@/components/task/TaskChanges'
import { MAX_TASK_PROMPT_WORDS, trimToWordLimit } from '@/lib/utils'
import { countWords } from '@/lib/word-count'

// The editor for an existing task, in two modes:
//   'edit'    the owner changes the task directly (a new version is kept);
//   'request' anyone else proposes changes, which the owner then reviews.
// The action stays disabled until something actually changed and the task
// is still valid, and the footer says which, so there is never a "nothing
// to send" dead end. "Review changes" shows the draft the way the owner
// will see it when reviewing. Errors from saving stay in the dialog, so a
// failed attempt doesn't cost the edits.

export interface TaskDraft {
  type: 'task1' | 'task2'
  visibility: 'public' | 'private'
  prompt: string
  diagramImageUrl: string
  diagramCode: string
  tags: TagValue[]
}

const MIN_PROMPT_CHARS = 20

// Compared the way the server stores them: trimmed text, tags as a set.
function changedFields(draft: TaskDraft, initial: TaskDraft, withVisibility: boolean): string[] {
  const tagKey = (tags: TagValue[]) => JSON.stringify(tags.map(t => t.name.trim().toLowerCase()).sort())
  const changes: string[] = []
  if (draft.prompt.trim() !== initial.prompt.trim()) changes.push('prompt')
  if (tagKey(draft.tags) !== tagKey(initial.tags)) changes.push('tags')
  if (draft.diagramImageUrl.trim() !== initial.diagramImageUrl.trim()
    || draft.diagramCode.trim() !== initial.diagramCode.trim()) changes.push('diagram')
  if (withVisibility && draft.visibility !== initial.visibility) changes.push('visibility')
  return changes
}

const toSnapshot = (d: TaskDraft): SnapshotData => ({
  type: d.type,
  prompt: d.prompt.trim(),
  diagram_code: d.diagramCode.trim() || null,
  diagram_image_url: d.type === 'task1' ? d.diagramImageUrl.trim() || null : null,
  tags_snapshot: d.tags.map(t => t.name),
})

export default function TaskEditorDialog({ mode, shortId, initial, onSubmit, onClose }: {
  mode: 'edit' | 'request'
  shortId: string
  initial: TaskDraft
  // Resolves to an error message to show here, or null once saved or sent
  // (the page then closes the dialog).
  onSubmit: (draft: TaskDraft) => Promise<string | null>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [tab, setTab] = useState<'edit' | 'review'>('edit')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [atWordLimit, setAtWordLimit] = useState(false)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()

  const isRequest = mode === 'request'
  const changes = changedFields(draft, initial, !isRequest)
  const words = countWords(draft.prompt)
  const problem =
    draft.prompt.trim().length < MIN_PROMPT_CHARS ? `The prompt needs at least ${MIN_PROMPT_CHARS} characters.`
    : words > MAX_TASK_PROMPT_WORDS ? `The prompt is limited to ${MAX_TASK_PROMPT_WORDS} words.`
    : draft.tags.length === 0 ? 'Add at least one tag.'
    : null
  const canSubmit = changes.length > 0 && !problem && !submitting

  // Start in the prompt, cursor at the end.
  useEffect(() => {
    const el = promptRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  const update = (patch: Partial<TaskDraft>) => {
    setDraft(d => ({ ...d, ...patch }))
    setError(null)
    setConfirmDiscard(false)
  }

  function changePrompt(value: string) {
    const over = countWords(value) > MAX_TASK_PROMPT_WORDS
    setAtWordLimit(over)
    update({ prompt: over ? trimToWordLimit(value) : value })
  }

  // Escape, the backdrop, Cancel and × all come here: with unsaved changes
  // the footer asks first.
  function requestClose() {
    if (submitting) return
    if (changes.length > 0) setConfirmDiscard(true)
    else onClose()
  }

  async function submit() {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    const err = await onSubmit(draft)
    if (err) {
      setError(err)
      setSubmitting(false)
    }
  }

  const status =
    changes.length === 0 ? { text: 'No changes yet.', tone: 'text-dim' }
    : problem ? { text: problem, tone: 'text-red' }
    : { text: `Changed: ${changes.join(', ')}.`, tone: 'text-black' }

  return (
    <Overlay onClose={requestClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-white border-2 border-black rounded-2xl w-[calc(100vw-24px)] max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
        style={{ boxShadow: 'var(--nb-shadow-lg)', animation: 'popIn 0.3s var(--bezier) forwards' }}
      >
        {/* Header */}
        <div className="flex items-start gap-3 px-5 sm:px-6 pt-5 pb-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1.5">
              <span className={`badge ${draft.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                {draft.type === 'task1' ? 'Task 1' : 'Task 2'}
              </span>
              <span className="text-sm font-bold text-dim font-mono">{shortId}</span>
            </div>
            <h2 id={titleId} className="text-2xl font-extrabold text-black">
              {isRequest ? 'Propose an update' : 'Edit task'}
            </h2>
            <p className="text-sm font-medium text-dark-gray mt-1">
              {isRequest
                ? 'The task’s owner reviews your changes before anything on the task changes.'
                : 'Saving updates the task for everyone and keeps the current version in your history.'}
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            className="w-9 h-9 flex items-center justify-center border-2 border-black rounded-lg bg-white hover:bg-bright-yellow transition-colors shrink-0"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        {/* Tabs */}
        <div role="tablist" className="flex gap-1 px-5 sm:px-6 border-b-2 border-black">
          {(['edit', 'review'] as const).map(t => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`px-3 py-2.5 text-sm font-extrabold border-b-[3px] -mb-0.5 transition-colors ${
                tab === t ? 'text-black border-black' : 'text-dim border-transparent hover:text-black'
              }`}
            >
              {t === 'edit' ? 'Edit' : `Review changes${changes.length > 0 ? ` (${changes.length})` : ''}`}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
          {tab === 'edit' ? (
            <div className="space-y-6">
              <div>
                <label htmlFor={`${titleId}-prompt`} className="input-label">Prompt</label>
                <textarea
                  id={`${titleId}-prompt`}
                  ref={promptRef}
                  value={draft.prompt}
                  onChange={e => changePrompt(e.target.value)}
                  className="input-field !text-base"
                  rows={6}
                  placeholder="The IELTS writing task prompt…"
                />
                <p className={`text-sm font-bold text-right mt-1.5 ${atWordLimit || words > MAX_TASK_PROMPT_WORDS ? 'text-red' : 'text-dark-gray'}`}>
                  {atWordLimit && 'Limit reached · '}{words} / {MAX_TASK_PROMPT_WORDS} words
                </p>
              </div>

              <div>
                <label className="input-label">Tags</label>
                <p className="text-sm font-medium text-dark-gray mb-2">
                  The topic (e.g. environment, crime) or the chart type (e.g. line graph, bar chart). &ldquo;Task 1&rdquo; and &ldquo;Task 2&rdquo; aren&rsquo;t tags.
                </p>
                <TagInput value={draft.tags} onChange={tags => update({ tags })} placeholder="Add tags…" />
              </div>

              {draft.type === 'task1' && (
                <div>
                  <label className="input-label">Diagram</label>
                  <p className="text-sm font-medium text-dark-gray mb-3">
                    Either a link to an image, or chart code. Check it under Review changes.
                  </p>
                  <div className="space-y-3 p-4 border-2 border-black rounded-xl bg-off-white">
                    <div>
                      <label htmlFor={`${titleId}-image`} className="text-sm font-bold text-dark-gray block mb-1.5">Image URL</label>
                      <input
                        id={`${titleId}-image`}
                        type="url"
                        value={draft.diagramImageUrl}
                        onChange={e => update({ diagramImageUrl: e.target.value })}
                        placeholder="https://example.com/diagram.png"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${titleId}-code`} className="text-sm font-bold text-dark-gray block mb-1.5">Chart code</label>
                      <textarea
                        id={`${titleId}-code`}
                        value={draft.diagramCode}
                        onChange={e => update({ diagramCode: e.target.value })}
                        placeholder="Chart HTML or a Chart.js configuration…"
                        className="input-field font-mono text-sm"
                        rows={6}
                        spellCheck={false}
                      />
                    </div>
                  </div>
                </div>
              )}

              {!isRequest && (
                <div>
                  <label className="input-label">Visibility</label>
                  <div className="flex gap-3">
                    {(['public', 'private'] as const).map(v => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => update({ visibility: v })}
                        aria-pressed={draft.visibility === v}
                        className={`flex-1 p-3 border-2 border-black rounded-xl text-left transition-colors ${
                          draft.visibility === v ? 'bg-pink' : 'bg-white hover:bg-bright-yellow'
                        }`}
                      >
                        <span className="block text-base font-extrabold text-black capitalize">{v}</span>
                        <span className="block text-xs font-semibold text-dark-gray mt-0.5">
                          {v === 'public' ? 'Anyone can find and practise it' : 'Only you can see it'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : changes.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-base font-extrabold text-black">No changes yet</p>
              <p className="text-sm font-medium text-dark-gray mt-1">
                Edit the prompt, tags{draft.type === 'task1' ? ' or diagram' : ''} and your changes will show here.
              </p>
            </div>
          ) : (
            <SnapshotTabs data={toSnapshot(draft)} baseData={toSnapshot(initial)} />
          )}
        </div>

        {/* Footer */}
        <div className="border-t-2 border-black px-5 sm:px-6 py-3.5 bg-off-white">
          {error && (
            <p role="alert" className="mb-3 px-3 py-2 rounded-lg border-2 border-black bg-red text-white text-sm font-bold">
              {error}
            </p>
          )}
          {confirmDiscard ? (
            <div className="flex items-center gap-3 flex-wrap">
              <p className="flex-1 min-w-[10rem] text-sm font-extrabold text-black">Discard your changes?</p>
              <button type="button" onClick={() => setConfirmDiscard(false)} className="btn-ghost text-sm py-2 px-4">
                Keep editing
              </button>
              <button type="button" onClick={onClose} className="btn-danger text-sm py-2 px-4">
                Discard
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3 flex-wrap">
              <p aria-live="polite" className={`flex-1 min-w-[10rem] text-sm font-semibold ${status.tone}`}>
                {status.text}
              </p>
              <button type="button" onClick={requestClose} disabled={submitting} className="btn-ghost text-sm py-2 px-4">
                Cancel
              </button>
              <button type="button" onClick={submit} disabled={!canSubmit} className="btn-primary text-sm py-2 px-5">
                {submitting ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    {isRequest ? 'Sending…' : 'Saving…'}
                  </span>
                ) : isRequest ? 'Send request' : 'Save changes'}
              </button>
            </div>
          )}
        </div>
      </div>
    </Overlay>
  )
}
