/**
 * Client-side builder for the chat "base information" block.
 *
 * The chat assistant needs the current state of a writing box rendered the
 * way the AI-feedback markup renders it: the task prompt, the essay with
 * its tracked-change edits inline, the comments, the overall remark, and
 * the accept-all / reject-all word counts.
 *
 * This runs in the browser because the editor DOM (with its self-describing
 * .sg-add / .sg-del / comment spans) is the source of truth and is only
 * fully materialised client-side. The server treats whatever this produces
 * as untrusted data — it never executes it, only forwards it to the model
 * inside a delimited block — so building it here is safe.
 *
 * The output is paired with a stable hash; the API compares that hash to
 * the conversation's stored hash to decide whether the box "effectively
 * changed" since the last turn (a question-version update changes the task
 * prompt, which changes the hash, which triggers a context refresh).
 */

import { countBoxWords } from '@/lib/word-count'

export interface ChatBaseContextComment {
  quote: string
  text: string
}

export interface ChatBaseContextRemark {
  text: string
}

export interface BuildBaseContextInput {
  taskType: 'task1' | 'task2' | null
  taskPrompt: string
  /** The live contentEditable element for the box, or null if unavailable. */
  editor: HTMLElement | null
  comments: ChatBaseContextComment[]
  remarks: ChatBaseContextRemark[]
}

export interface ChatBaseContext {
  text: string
  hash: string
  acceptedWordCount: number
  rejectedWordCount: number
}

// Generous caps so a pathological box can't bloat the payload. The server
// applies its own hard cap as the authoritative check.
const MAX_COMMENTS = 60
const MAX_QUOTE_CHARS = 240
const MAX_COMMENT_CHARS = 600
const MAX_REMARK_CHARS = 2_000
const MAX_PROMPT_CHARS = 4_000

function clamp(s: string, n: number): string {
  const v = (s || '').trim()
  return v.length > n ? v.slice(0, n) + '…' : v
}

/**
 * Walk the editor DOM and emit the essay as inline markup:
 *   {text} for a suggested deletion, [text] for a suggested insertion.
 * Block elements become paragraph breaks.
 */
function serializeEditorToMarkup(ed: HTMLElement): string {
  const BLOCK = new Set([
    'P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE',
  ])
  const out: string[] = []

  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push((child as Text).nodeValue ?? '')
        continue
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const el = child as HTMLElement

      if (el.tagName === 'BR') {
        out.push('\n')
        continue
      }
      if (el.classList.contains('sg-del')) {
        const t = el.textContent ?? ''
        if (t) out.push(`{${t}}`)
        continue
      }
      if (el.classList.contains('sg-add')) {
        const t = el.textContent ?? ''
        if (t) out.push(`[${t}]`)
        continue
      }
      const isBlock = BLOCK.has(el.tagName)
      if (isBlock && out.length > 0 && !out[out.length - 1].endsWith('\n')) {
        out.push('\n')
      }
      walk(el)
      if (isBlock && out.length > 0 && !out[out.length - 1].endsWith('\n')) {
        out.push('\n')
      }
    }
  }

  walk(ed)
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Stable, fast 52-bit string hash (FNV-1a-ish). Not cryptographic — this
 *  is only a change-detection key, never a security boundary. */
function hashString(input: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/**
 * Build the full base-information string + hash for one writing box.
 */
export function buildChatBaseContext(
  input: BuildBaseContextInput,
): ChatBaseContext {
  const { taskType, taskPrompt, editor, comments, remarks } = input

  const essayMarkup = editor ? serializeEditorToMarkup(editor) : ''
  // Counted exactly the way the workspace word-count bar does (shared
  // countBoxWords) so the figure the chatbot reports matches the box.
  const acceptedWordCount = editor ? countBoxWords(editor, 'accepted') : 0
  const rejectedWordCount = editor ? countBoxWords(editor, 'rejected') : 0

  const lines: string[] = []

  lines.push(
    `TASK TYPE: IELTS Academic Writing ${
      taskType === 'task1' ? 'Task 1' : taskType === 'task2' ? 'Task 2' : '(unspecified)'
    }`,
  )
  lines.push('')

  lines.push('TASK PROMPT:')
  lines.push(clamp(taskPrompt, MAX_PROMPT_CHARS) || '(no task prompt provided)')
  lines.push('')

  lines.push('ESSAY (with edits):')
  lines.push(
    essayMarkup ||
      '(empty — the student has not written anything in this box yet)',
  )
  lines.push('')

  const trimmedComments = comments
    .filter((c) => (c.text || '').trim())
    .slice(0, MAX_COMMENTS)
  if (trimmedComments.length === 0) {
    lines.push('COMMENTS: none')
  } else {
    lines.push(`COMMENTS (${trimmedComments.length}):`)
    trimmedComments.forEach((c, i) => {
      const q = clamp(c.quote, MAX_QUOTE_CHARS)
      const body = clamp(c.text, MAX_COMMENT_CHARS)
      lines.push(`${i + 1}. On "${q || '(unquoted)'}": ${body}`)
    })
  }
  lines.push('')

  const trimmedRemarks = remarks
    .map((r) => clamp(r.text, MAX_REMARK_CHARS))
    .filter(Boolean)
  if (trimmedRemarks.length > 0) {
    lines.push('OVERALL REMARK:')
    lines.push(trimmedRemarks.join('\n\n— — —\n\n'))
    lines.push('')
  }

  lines.push('WORD COUNTS:')
  lines.push(
    `- Accepted (final version, all suggested changes accepted): ${acceptedWordCount} words`,
  )
  lines.push(
    `- Original (all suggested changes rejected): ${rejectedWordCount} words`,
  )

  const text = lines.join('\n').trim()
  return {
    text,
    hash: hashString(text),
    acceptedWordCount,
    rejectedWordCount,
  }
}
