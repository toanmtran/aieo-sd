'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/components/auth/AuthProvider'
import { useToast } from '@/components/ui/Toast'
import { useCreditsToast } from '@/components/ui/CreditsToast'
import SignInButton from '@/components/auth/SignInButton'
import Link from 'next/link'
import TagInput, { type TagValue } from '@/components/ui/TagInput'
import TaskPreview from '@/components/task/TaskPreview'
import { MAX_TASK_PROMPT_WORDS, trimToWordLimit } from '@/lib/utils'
import { countWords } from '@/lib/word-count'
import type { Task } from '@/types/database'
import { createTask } from '@/lib/tasks'

export default function CreateTaskPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()
  const { toast } = useToast()
  const creditsToast = useCreditsToast()

  const [visibility, setVisibility] = useState<'public' | 'private'>('public')
  const [taskType, setTaskType] = useState<'task1' | 'task2'>('task2')
  const [prompt, setPrompt] = useState('')
  const [diagramImageUrl, setDiagramImageUrl] = useState('')
  const [diagramCode, setDiagramCode] = useState('')
  const [tags, setTags] = useState<TagValue[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [showPreview, setShowPreview] = useState(false)

  const [similarTasks, setSimilarTasks] = useState<Task[]>([])
  const [similarLoading, setSimilarLoading] = useState(false)
  const [similarSearched, setSimilarSearched] = useState(false)
  const similarDebounceRef = useRef<NodeJS.Timeout>()
  const promptWordCount = countWords(prompt)
  const promptOverWordLimit = promptWordCount > MAX_TASK_PROMPT_WORDS

  useEffect(() => {
    if (similarDebounceRef.current) clearTimeout(similarDebounceRef.current)
    const trimmed = prompt.trim()
    if (trimmed.length < 10) {
      setSimilarTasks([])
      setSimilarSearched(false)
      return
    }
    similarDebounceRef.current = setTimeout(() => searchSimilar(trimmed), 500)
    return () => { if (similarDebounceRef.current) clearTimeout(similarDebounceRef.current) }
  }, [prompt, taskType])

  async function searchSimilar(q: string) {
    setSimilarLoading(true)
    try {
      const res = await fetch(`/api/similar-tasks?q=${encodeURIComponent(q)}&type=${taskType}`)
      const json = await res.json()
      setSimilarTasks((json.results as Task[]) || [])
    } catch {
      setSimilarTasks([])
    }
    setSimilarLoading(false)
    setSimilarSearched(true)
  }

  function highlightMatch(text: string, q: string): React.ReactNode {
    const words = q.trim().split(/\s+/).filter(w => w.length > 1)
    if (words.length === 0) return text
    const regex = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
    const parts = text.split(regex)
    return parts.map((part, i) =>
      regex.test(part) ? <strong key={i} className="bg-bright-yellow text-black px-0.5">{part}</strong> : part
    )
  }

  function handlePromptChange(value: string) {
    if (countWords(value) > MAX_TASK_PROMPT_WORDS) {
      setPrompt(trimToWordLimit(value))
      toast(`Prompts are limited to ${MAX_TASK_PROMPT_WORDS} words`, 'error')
      return
    }
    setPrompt(value)
  }

  const handleSubmit = async () => {
    if (!user) return
    if (!prompt.trim()) {
      toast('Please enter a prompt', 'error')
      return
    }
    if (prompt.trim().length < 20) {
      toast('Prompt is too short', 'error')
      return
    }
    if (promptOverWordLimit) {
      toast(`Prompt must be ${MAX_TASK_PROMPT_WORDS} words or fewer`, 'error')
      return
    }
    if (tags.length === 0) {
      toast('Please add at least one tag', 'error')
      return
    }

    setSubmitting(true)

    const { data, error } = await createTask({ type: taskType, visibility, prompt, diagramImageUrl, diagramCode, tags })
    if (error !== null) {
      toast(error, 'error')
      setSubmitting(false)
      return
    }

    creditsToast.showSuccess({ title: 'Task created!', body: 'Your task is live — opening it now.' })
    router.push(`/task/${data.id}`)
  }

  if (!authLoading && !user) {
    return (
      <div className="page-container pt-20 max-w-lg mx-auto">
        <div className="border-2 border-black bg-white shadow-nb p-10 text-center">
          <h1 className="text-3xl font-extrabold text-black mb-3">Sign in to create a task</h1>
          <p className="text-base font-medium text-dark-gray mb-6">You need a Google account to create tasks on Aieo.</p>
          <div className="flex justify-center"><SignInButton /></div>
        </div>
      </div>
    )
  }

  const canPreview = prompt.trim().length >= 20 && tags.length > 0 && !promptOverWordLimit

  return (
    <div className="page-container pt-8 pb-20 max-w-4xl mx-auto">
      <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25, 1, 0.5, 1) both' }}>
        {/* Header */}
        <div className="flex items-center gap-3 mb-8">
          <button
            onClick={() => router.back()}
            className="w-11 h-11 flex items-center justify-center border-2 border-black bg-white shadow-nb-sm hover:bg-bright-yellow active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all shrink-0"
            aria-label="Go back"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
            </svg>
          </button>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-black">Create a Task</h1>
        </div>

        <div className="space-y-8">
          {/* Visibility */}
          <div>
            <label className="input-label">Visibility</label>
            <div className="flex gap-3">
              <button
                onClick={() => setVisibility('public')}
                className={`flex-1 p-4 border-2 border-black text-left transition-colors ${
                  visibility === 'public' ? 'bg-pink' : 'bg-white hover:bg-bright-yellow'
                }`}
              >
                <div className="flex items-center gap-2 mb-1 text-base font-extrabold text-black">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                  </svg>
                  Public
                </div>
                <p className="text-sm font-medium text-dark-gray">Visible in search results</p>
              </button>
              <button
                onClick={() => setVisibility('private')}
                className={`flex-1 p-4 border-2 border-black text-left transition-colors ${
                  visibility === 'private' ? 'bg-pink' : 'bg-white hover:bg-bright-yellow'
                }`}
              >
                <div className="flex items-center gap-2 mb-1 text-base font-extrabold text-black">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                  </svg>
                  Private
                </div>
                <p className="text-sm font-medium text-dark-gray">Only accessible via direct link</p>
              </button>
            </div>
          </div>

          {/* Task Type */}
          <div>
            <label className="input-label">Task Type</label>
            <div className="flex gap-3">
              <button
                onClick={() => setTaskType('task1')}
                className={`flex-1 p-4 border-2 border-black text-left transition-colors ${
                  taskType === 'task1' ? 'bg-pink' : 'bg-white hover:bg-bright-yellow'
                }`}
              >
                <div className="text-base font-extrabold text-black">Task 1</div>
                <p className="text-sm font-medium text-dark-gray mt-1">Report</p>
              </button>
              <button
                onClick={() => setTaskType('task2')}
                className={`flex-1 p-4 border-2 border-black text-left transition-colors ${
                  taskType === 'task2' ? 'bg-pink' : 'bg-white hover:bg-bright-yellow'
                }`}
              >
                <div className="text-base font-extrabold text-black">Task 2</div>
                <p className="text-sm font-medium text-dark-gray mt-1">Essay</p>
              </button>
            </div>
          </div>

          {/* Prompt — split view with similar task detection */}
          <div>
            <label className="input-label">Prompt</label>
            <div className="grid md:grid-cols-2 gap-4 items-start">
              {/* Left: textarea */}
              <div className="flex flex-col gap-2">
                <textarea
                  value={prompt}
                  onChange={(e) => handlePromptChange(e.target.value)}
                  placeholder="Enter the IELTS writing task prompt…"
                  className="input-field resize-none !text-base"
                  rows={8}
                />
                <p className={`text-sm font-bold text-right ${promptOverWordLimit ? 'text-red' : 'text-dark-gray'}`}>
                  {promptWordCount} / {MAX_TASK_PROMPT_WORDS} words
                </p>
              </div>

              {/* Right: similar tasks panel */}
              <div className="border-2 border-black bg-white p-4 min-h-[220px] flex flex-col">
                <p className="text-xs font-extrabold text-black uppercase tracking-[1.5px] mb-3 flex items-center gap-2">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                  </svg>
                  Similar tasks
                </p>

                {prompt.trim().length < 10 ? (
                  <div className="flex-1 flex items-center justify-center">
                    <p className="text-sm font-medium text-dark-gray text-center leading-relaxed">
                      Start typing your prompt to check<br />for existing similar tasks.
                    </p>
                  </div>
                ) : similarLoading ? (
                  <div className="flex-1 flex items-center justify-center">
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : similarTasks.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 mb-1 p-3 border-2 border-black bg-golden-yellow">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-black shrink-0">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
                      </svg>
                      <p className="text-sm font-bold text-black leading-snug">
                        {similarTasks.length} similar task{similarTasks.length !== 1 ? 's' : ''} found — consider contributing instead of creating a duplicate.
                      </p>
                    </div>
                    {similarTasks.map((task) => (
                      <a
                        key={task.id}
                        href={`/task/${task.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group block px-3 py-2.5 border-2 border-transparent hover:border-black hover:bg-bright-yellow transition-all"
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span className={`badge ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                            {task.type === 'task1' ? 'Task 1' : 'Task 2'}
                          </span>
                          <span className="text-xs font-bold text-dim font-mono">{task.short_id}</span>
                          {(task.like_count || 0) > 0 && (
                            <span className="flex items-center gap-0.5 text-xs font-bold text-dim ml-auto">
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" className="text-red"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                              {task.like_count}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-dark-gray leading-relaxed line-clamp-2">
                          {highlightMatch(task.prompt.slice(0, 180), prompt.trim())}
                        </p>
                      </a>
                    ))}
                  </div>
                ) : similarSearched ? (
                  <div className="flex-1 flex items-center justify-center">
                    <div className="text-center">
                      <div className="w-9 h-9 mx-auto mb-2 flex items-center justify-center border-2 border-black bg-teal">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                          <polyline points="20 6 9 17 4 12"/>
                        </svg>
                      </div>
                      <p className="text-sm font-medium text-dark-gray">No similar tasks found.<br />Your prompt looks unique!</p>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Tags — required */}
          <div>
            <label className="input-label">
              Tags <span className="text-red ml-0.5">*</span>
            </label>
            <p className="text-sm font-medium text-dark-gray mb-2">
              Tags indicate the <strong className="text-black">topic</strong> (e.g., environment, crime, government) or <strong className="text-black">type</strong> of the chart (e.g., line graph, bar chart, pie chart). &ldquo;Task 1&rdquo; and &ldquo;Task 2&rdquo; are not valid tags.
            </p>
            <TagInput
              value={tags}
              onChange={setTags}
              placeholder="Add tags…"
            />
          </div>

          {/* Diagram (Task 1 only) */}
          {taskType === 'task1' && (
            <div className="space-y-4 p-5 border-2 border-black bg-white">
              <div className="flex items-center justify-between gap-3">
                <label className="input-label mb-0">Diagram</label>
                <Link
                  href="/docs/diagram-instructions"
                  target="_blank"
                  className="link-underline text-sm font-extrabold text-black shrink-0"
                >
                  How to create diagram code →
                </Link>
              </div>

              <div>
                <label className="text-sm font-bold text-dark-gray block mb-2">Image URL (paste a link to an image)</label>
                <input
                  type="url"
                  value={diagramImageUrl}
                  onChange={(e) => setDiagramImageUrl(e.target.value)}
                  placeholder="https://example.com/diagram.png"
                  className="input-field"
                />
              </div>

              <div className="text-center text-sm font-bold text-dark-gray py-1">— or —</div>

              <div>
                <label className="text-sm font-bold text-dark-gray block mb-2">Diagram Code (HTML/JS)</label>
                <textarea
                  value={diagramCode}
                  onChange={(e) => setDiagramCode(e.target.value)}
                  placeholder="Paste your HTML/JS diagram code here…"
                  className="input-field font-mono text-sm"
                  rows={8}
                />
              </div>
            </div>
          )}

          {/* Preview */}
          {canPreview && (
            <div>
              <button
                type="button"
                onClick={() => setShowPreview(p => !p)}
                className="btn-secondary text-sm"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  {showPreview
                    ? <><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></>
                    : <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>}
                </svg>
                {showPreview ? 'Hide Preview' : 'Preview Task'}
              </button>

              {showPreview && (
                <div className="mt-4 p-5 border-2 border-black bg-white">
                  <p className="input-label">Preview</p>
                  <TaskPreview
                    type={taskType}
                    prompt={prompt.trim()}
                    diagramCode={diagramCode}
                    diagramImageUrl={taskType === 'task1' ? diagramImageUrl : ''}
                    tags={tags.map(t => t.name)}
                  />
                </div>
              )}
            </div>
          )}

          {/* Submit */}
          <div className="flex gap-3 pt-4">
            <button onClick={() => router.back()} className="btn-ghost">
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={submitting || !prompt.trim() || promptOverWordLimit || tags.length === 0}
              className="btn-primary flex-1 text-base"
            >
              {submitting ? (
                <span className="flex items-center justify-center gap-2">
                  <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  Creating…
                </span>
              ) : (
                'Create Task'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
