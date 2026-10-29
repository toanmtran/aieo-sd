/**
 * Shared composer for a chat message that carries "referenced edits".
 *
 * In the workspace a student can attach specific tracked changes / comments
 * to their chat message by clicking them in the writing box (they appear as
 * tags above the composer). The typed question and those tags travel to the
 * API separately — the question alone is what the 400-word limit applies to
 * — and BOTH the client (optimistic bubble) and the server (model input +
 * history reconstruction) compose the final text with this one function so
 * the two never diverge.
 *
 * Storage: the user message row keeps `content` = the typed question and
 * `tags` = the structured array. The composed text is reconstructed on
 * demand for the model; the UI shows the question in the bubble and the
 * tags as chips above it.
 */

export type ChatTagKind = 'add' | 'del' | 'comment'

export interface ChatTag {
  kind: ChatTagKind
  /** add/del: the inserted/deleted text. comment: the comment body. */
  content: string
  /** comment only: the essay span the comment is attached to. */
  quote?: string
}

/** Hard caps applied server-side before composing. */
export const MAX_CHAT_TAGS = 10
export const MAX_CHAT_TAG_CHARS = 600
export const MAX_CHAT_TAG_QUOTE_CHARS = 400

const KIND_LABEL: Record<ChatTagKind, string> = {
  add: 'Insertion',
  del: 'Deletion',
  comment: 'Comment',
}

/**
 * Compose the final message text: the typed question, then — if any edits
 * were attached — a delimited, numbered list of them in tag order.
 */
export function composeChatMessage(
  question: string,
  tags: ChatTag[] | null | undefined,
): string {
  const q = (question || '').trim()
  if (!tags || tags.length === 0) return q
  const lines = tags.map((t) => {
    const label = KIND_LABEL[t.kind] ?? 'Edit'
    const content = (t.content || '').trim()
    if (t.kind === 'comment') {
      const span = (t.quote || '').trim()
      return `- ${label}: span: ${span} → comment: ${content}`
    }
    return `- ${label}: ${content}`
  })
  const block = `---\n${lines.join('\n')}`
  return q ? `${q}\n\n${block}` : block
}

/**
 * Short label for a tag chip: the first 2 words shown whole, or — when
 * longer — the first 3 words followed by an ellipsis. As a hard cap, if
 * that string still exceeds 50 characters (a 3-word run can be very long)
 * it is cut to exactly the first 50 characters, mid-word if need be.
 */
export function chatTagLabel(text: string): string {
  const trimmed = (text || '').trim()
  if (!trimmed) return '(empty)'
  const words = trimmed.split(/\s+/).filter(Boolean)
  const base =
    words.length <= 2 ? words.join(' ') : words.slice(0, 3).join(' ')
  if (base.length > 50) return base.slice(0, 50) + '...'
  return words.length > 2 ? base + '...' : base
}

/**
 * The colored chip's short label. For a comment this previews the SPAN the
 * comment sits on (not the comment body); for an insertion/deletion it
 * previews the edited text.
 */
export function chatTagChipLabel(tag: {
  kind: ChatTagKind
  content: string
  quote?: string
}): string {
  const src = tag.kind === 'comment' ? tag.quote ?? tag.content : tag.content
  return chatTagLabel(src)
}
