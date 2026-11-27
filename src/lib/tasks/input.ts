import { MAX_TASK_PROMPT_WORDS } from '@/lib/utils'
import { countWords } from '@/lib/word-count'

export interface TaskInput {
  type?: 'task1' | 'task2'
  prompt?: string
  visibility?: 'public' | 'private'
  diagram_code?: string | null
  diagram_image_url?: string | null
  tags_snapshot?: string[]
}

/** Shared by creation, editing and suggestions; never coerce objects to text. */
export function parseTaskInput(body: Record<string, unknown>, partial = false):
  { data: TaskInput; error: null } | { data: null; error: string } {
  const data: TaskInput = {}
  if (!partial || body.type !== undefined) {
    if (body.type !== 'task1' && body.type !== 'task2') return { data: null, error: 'Invalid task type' }
    data.type = body.type
  }
  if (!partial || body.prompt !== undefined) {
    if (typeof body.prompt !== 'string' || body.prompt.trim().length < 20) return { data: null, error: 'Prompt too short' }
    data.prompt = body.prompt.trim()
    if (data.prompt.length > 5000) return { data: null, error: 'Prompt too long' }
    if (countWords(data.prompt) > MAX_TASK_PROMPT_WORDS) return { data: null, error: `Prompt must be ${MAX_TASK_PROMPT_WORDS} words or fewer` }
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== 'public' && body.visibility !== 'private') return { data: null, error: 'Invalid visibility' }
    data.visibility = body.visibility
  }
  for (const field of ['diagram_code', 'diagram_image_url'] as const) {
    const value = body[field]
    if (value === undefined) continue
    if (value !== null && typeof value !== 'string') return { data: null, error: 'Invalid diagram' }
    data[field] = typeof value === 'string' ? value.trim() || null : null
  }
  if (!partial || body.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.length > 10 || body.tags.some(tag => typeof tag !== 'string')) {
      return { data: null, error: 'Provide up to 10 text tags' }
    }
    const tags = body.tags.map((tag: string) => tag.trim().toLowerCase().replace(/\s+/g, ' '))
    if (tags.some(tag => !tag || tag.length > 100 || tag.split(' ').length > 3)) {
      return { data: null, error: 'Tags must contain 1–3 words and at most 100 characters' }
    }
    data.tags_snapshot = Array.from(new Set(tags))
    if (!partial && !data.tags_snapshot.length) return { data: null, error: 'At least one tag is required' }
  }
  if (partial && Object.keys(data).length === 0) return { data: null, error: 'No task changes supplied' }
  return { data, error: null }
}
