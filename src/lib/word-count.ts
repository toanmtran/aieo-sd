/**
 * Canonical word counting for a writing-box editor element.
 *
 * SINGLE SOURCE OF TRUTH. The workspace's word-count bar AND the chat base
 * context (buildChatBaseContext) both count words through this function —
 * if they used different logic the figure the chatbot reports would drift
 * from what the user sees on the box (it did: the chat was ~3 low because
 * it merged words across paragraph breaks).
 *
 * Counting rule: inline text nodes concatenate WITHOUT any separator — a
 * word split across a tracked-change span (e.g. "fluctuate" + <del>"d"</del>,
 * or "$1.7" + <del>"0"</del>) must stay ONE word. Only block elements and
 * <br> insert a separator (\n). Splitting on every text-node boundary would
 * inflate the count instead.
 *
 *   mode 'accepted' — drop deletions (.sg-del), keep insertions → final text
 *   mode 'rejected' — drop insertions (.sg-add), keep deletions → original
 */

// Elements that end a line of text.
export const BLOCK_TAGS =
  /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|TR|TD|TH|SECTION|ARTICLE|HEADER|FOOTER|NAV|MAIN|ASIDE|FIGURE|FIGCAPTION|HR)$/

/** Words in plain text: runs of non-whitespace. For text that isn't in an
 *  editor (a chat message, the text sent for AI feedback). */
export function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

export function countBoxWords(
  ed: HTMLElement,
  mode: 'accepted' | 'rejected' = 'accepted',
): number {
  const skipClass = mode === 'rejected' ? 'sg-add' : 'sg-del'
  let txt = ''
  function walk(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      txt += (node as Text).nodeValue
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    if (el.classList.contains(skipClass)) return
    if (el.tagName === 'BR') {
      txt += '\n'
      return
    }
    for (let c = el.firstChild; c; c = c.nextSibling) walk(c)
    if (BLOCK_TAGS.test(el.tagName)) txt += '\n'
  }
  walk(ed)
  const trimmed = txt.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}
