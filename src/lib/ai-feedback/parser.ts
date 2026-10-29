/**
 * AI Feedback Parser
 *
 * Parses the IELTS-review output (using { } [ ] | | ( ) markers)
 * into HTML compatible with the workspace editor:
 *   - { deleted text }                       → <span class="sg-del" …>
 *   - [ inserted text ]                      → <span class="sg-add" …>
 *   - | quoted text |(N:comment text)        → <span class="cm-hl" data-cid="…">
 *
 * Both Task 1 and Task 2 reviews now use the paren+index comment shape
 * `|quoted|(N:comment)`. The legacy tilde shape `|quoted|~comment~` is
 * still accepted by the parser (`syntax: 'tilde'`) for back-compat, but no
 * prompt emits it any more.
 *
 * Each generated span is fully self-describing (matches the format used by
 * src/lib/workspace/tracked-changes.ts so reconstructChanges() picks them up natively).
 */

export interface AiCommentRow {
  id: string
  quoted_text: string
  text: string
}

export type AiToken =
  | { kind: 'text'; text: string }
  | { kind: 'del'; text: string }
  | { kind: 'ins'; text: string }
  | { kind: 'comment'; children: AiToken[]; commentText: string }

// Both Task 1 and Task 2 use |quoted|(N:comment) ('paren'). The model kept
// hallucinating a paren+index shape when asked for tildes, so every prompt
// now asks for paren and the leading numeric index is stripped on parse.
// 'tilde' (|quoted|~comment~) is retained only as a legacy fallback.
export type CommentSyntax = 'tilde' | 'paren'

// ─── Parser ─────────────────────────────────────────────────────────────

export function parseAiReview(input: string, syntax: CommentSyntax = 'tilde'): AiToken[] {
  let i = 0

  function parseTokens(stopChar?: string): AiToken[] {
    const out: AiToken[] = []
    let buf = ''
    const flush = () => { if (buf) { out.push({ kind: 'text', text: buf }); buf = '' } }

    while (i < input.length) {
      const c = input[i]
      if (stopChar && c === stopChar) break

      if (c === '{') {
        flush()
        i++ // skip '{'
        let text = ''
        while (i < input.length && input[i] !== '}') text += input[i++]
        if (i < input.length) i++ // skip '}'
        out.push({ kind: 'del', text })
        continue
      }

      if (c === '[') {
        flush()
        i++ // skip '['
        let text = ''
        while (i < input.length && input[i] !== ']') text += input[i++]
        if (i < input.length) i++ // skip ']'
        out.push({ kind: 'ins', text })
        continue
      }

      if (c === '|') {
        flush()
        const cmt = tryParseComment()
        if (cmt) { out.push(cmt); continue }
        // Lone '|' that doesn't form a valid comment — drop it rather
        // than render it as literal text. The model occasionally emits
        // a stray '|' as the trace of an aborted comment attempt
        // (e.g. `|{deleted}`, `|{deleted}{inserted}`); preserving it
        // would leave a visible pipe character in the editor. Inline
        // pipes inside {…}, […], and the comment quote/body are
        // unaffected — those branches read raw chars and never enter
        // tryParseComment.
        i++
        continue
      }

      // Paren-syntax orphan-comment rescue. The model occasionally drops
      // the |...| wrapper and emits the comment body directly after an
      // edit: `{old}[new](N:why)` or `{old}(N:why)`. We probe for the
      // `(\d+:body)` shape and, if it matches AND the immediately
      // preceding token(s) are del/ins, fold them into a comment with
      // that body. If there is nothing valid to attach to, the parser
      // falls through to literal-text handling (so the user can still
      // see a trace of the malformed output).
      if (c === '(' && syntax === 'paren') {
        flush()
        if (tryAttachOrphanParenComment(out)) continue
      }

      buf += input[i++]
    }
    flush()
    return out
  }

  // Returns true if the current '(' is consumed as an orphan comment body
  // attached to a trailing del/ins/del+ins; false (with i unchanged) if
  // not. The rescue is conservative: it requires the literal `(\d+:`
  // prefix and balanced parentheses, and only attaches up to two trailing
  // edit tokens (del+ins is the largest legitimate group).
  function tryAttachOrphanParenComment(out: AiToken[]): boolean {
    if (input[i] !== '(') return false
    // Probe-only: digits, then ':'. Bail without touching i otherwise so
    // the parent loop treats '(' as ordinary text.
    let j = i + 1
    while (j < input.length && input[j] >= '0' && input[j] <= '9') j++
    if (j === i + 1 || input[j] !== ':') return false

    const saved = i
    i++ // skip '('
    let body = ''
    let depth = 1
    while (i < input.length) {
      const ch = input[i]
      if (ch === '(') { depth++; body += ch; i++; continue }
      if (ch === ')') {
        depth--
        if (depth === 0) { i++; break }
        body += ch; i++; continue
      }
      body += ch; i++
    }
    if (depth !== 0) { i = saved; return false }

    // Look back: collect up to 2 trailing del/ins tokens. A real edit is
    // {old}[new] (del+ins), {old} alone, or [new] alone.
    const trailing: AiToken[] = []
    for (let k = 0; k < 2; k++) {
      const last = out[out.length - 1]
      if (!last) break
      if (last.kind !== 'del' && last.kind !== 'ins') break
      trailing.unshift(out.pop()!)
    }
    if (trailing.length === 0) {
      // Nothing to attach to. Restore so the '(' renders as literal.
      i = saved
      return false
    }

    const stripped = body.replace(/^\s*\d+\s*[:.]\s*/, '').trim()
    out.push({ kind: 'comment', children: trailing, commentText: stripped })
    return true
  }

  function tryParseComment(): AiToken | null {
    const saved = i
    if (input[i] !== '|') return null
    i++ // skip opening '|'
    const children = parseTokens('|')
    if (i >= input.length || input[i] !== '|') { i = saved; return null }
    i++ // skip closing '|'

    if (syntax === 'paren') {
      if (input[i] !== '(') { i = saved; return null }
      i++ // skip opening '('
      let body = ''
      let depth = 1
      while (i < input.length) {
        const ch = input[i]
        if (ch === '(') { depth++; body += ch; i++; continue }
        if (ch === ')') {
          depth--
          if (depth === 0) { i++; break }
          body += ch; i++; continue
        }
        body += ch; i++
      }
      if (depth !== 0) { i = saved; return null }
      const stripped = body.replace(/^\s*\d+\s*[:.]\s*/, '')
      return { kind: 'comment', children, commentText: stripped.trim() }
    }

    if (input[i] !== '~') { i = saved; return null }

    // Comment body runs until the next tilde
    i++ // skip opening '~'
    let body = ''
    while (i < input.length && input[i] !== '~') {
      body += input[i]
      i++
    }
    if (i >= input.length) { i = saved; return null }
    i++ // skip closing '~'

    return { kind: 'comment', children, commentText: body.trim() }
  }

  return parseTokens()
}

export function parseAiReviewTask2(input: string): AiToken[] {
  return parseAiReview(input, 'paren')
}

// ─── HTML renderer ──────────────────────────────────────────────────────

const ESC_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, ch => ESC_MAP[ch])
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

interface RenderOptions {
  authorId: string
  authorName: string
}

interface RenderResult {
  html: string
  comments: AiCommentRow[]
}

/**
 * Render parsed AI tokens into editor-compatible HTML.
 *
 * The output is a sequence of <p> blocks containing text plus inline
 * <span class="sg-add|sg-del|cm-hl"> spans. Comment rows are returned
 * separately so the API route can persist them to the comments table.
 */
export function renderAiReviewToHtml(
  tokens: AiToken[],
  opts: RenderOptions,
): RenderResult {
  const comments: AiCommentRow[] = []
  const createdAt = new Date().toISOString()

  // First, render all tokens into a single inline-HTML string. Then we wrap
  // newline-separated paragraphs with <p> tags. Spans must not be split
  // across paragraphs, so we walk paragraphs of the *kept text* (text-kind
  // tokens) and place spans inline within them.
  //
  // Simpler approach: emit inline HTML with literal "\n\n" / "\n" preserved
  // inside text tokens, then post-process to wrap paragraphs and insert <br>.
  //
  // The editor represents blank lines as empty <p><br></p> paragraphs. Since
  // the global CSS reset strips all margin from <p>, adjacent <p> elements
  // render with no visible gap. To preserve blank lines from the AI output,
  // we count consecutive newlines and emit one PARA_SENTINEL per paragraph
  // boundary (i.e. N consecutive blank lines → N PARA_SENTINELs, producing
  // N-1 empty <p><br></p> spacer paragraphs between content paragraphs).

  const PARA_SENTINEL = '\0PARA\0'
  const BR_SENTINEL = '\0BR\0'

  function inlineFromTokens(toks: AiToken[]): string {
    let out = ''
    for (const t of toks) {
      if (t.kind === 'text') {
        // Encode newlines as sentinels so paragraph wrapping below can find them.
        // For blank lines: each pair of \n represents one paragraph break. E.g.
        //   "A\n\nB"     → 1 blank line  → PARA PARA (2 sentinels → 1 empty <p>)
        //   "A\n\n\nB"   → 2 blank lines → PARA PARA PARA
        // We replace each \n with a sentinel, then collapse non-blank-line \n
        // into BR sentinels below.
        const safe = escapeHtml(t.text)
          .replace(/\n(\s*\n)+/g, (match) => {
            // Count how many newlines in this run — each \n becomes one PARA_SENTINEL
            const nlCount = (match.match(/\n/g) || []).length
            return PARA_SENTINEL.repeat(nlCount)
          })
          .replace(/\n/g, BR_SENTINEL)
        out += safe
      } else if (t.kind === 'del') {
        const id = uuid()
        out += `<span class="sg-del" data-sg-id="${id}" data-sg-author="${escapeHtml(opts.authorId)}" data-sg-author-name="${escapeHtml(opts.authorName)}" data-sg-time="${createdAt}">${escapeHtml(t.text)}</span>`
      } else if (t.kind === 'ins') {
        const id = uuid()
        out += `<span class="sg-add" data-sg-id="${id}" data-sg-author="${escapeHtml(opts.authorId)}" data-sg-author-name="${escapeHtml(opts.authorName)}" data-sg-time="${createdAt}">${escapeHtml(t.text)}</span>`
      } else if (t.kind === 'comment') {
        const cid = uuid()
        // Build the highlight inner HTML and the plain quoted text
        const inner = inlineFromTokens(t.children)
        const quoted = collectQuotedText(t.children)
        out += `<span class="cm-hl" data-cid="${cid}">${inner}</span>`
        comments.push({
          id: cid,
          quoted_text: quoted.slice(0, 500),
          text: t.commentText.slice(0, 2000),
        })
      }
    }
    return out
  }

  const inline = inlineFromTokens(tokens)

  // Wrap into <p> blocks. Empty paragraphs become <p><br></p> for editor
  // compatibility (matches contentEditable's natural paragraph behaviour).
  const html = inline
    .split(PARA_SENTINEL)
    .map(p => `<p>${p.replace(new RegExp(BR_SENTINEL, 'g'), '<br>') || '<br>'}</p>`)
    .join('')

  return { html, comments }
}

/** Plain quoted text for a comment — used as comments.quoted_text. Keeps
 *  inserted text (visible in the final document) and excludes deletions. */
function collectQuotedText(toks: AiToken[]): string {
  let out = ''
  for (const t of toks) {
    if (t.kind === 'text') out += t.text
    else if (t.kind === 'ins') out += t.text
    else if (t.kind === 'comment') out += collectQuotedText(t.children)
    // skip 'del' — those are removed in the final document
  }
  return out.trim()
}

// Pull every <remark>...</remark> block out of the AI's output and return
// the cleaned review text + the concatenated remark body. The model is
// instructed to emit at most one block at the very end, but be tolerant
// of multiple blocks anywhere in the stream — concatenate their bodies
// in document order. Unclosed tags are left in the review text (the
// regex won't match), which is the right fallback: better that an
// orphan "<remark>" appears in the box than that we silently swallow
// the model's overall feedback.
export function extractOverallRemark(text: string): { reviewText: string; remark: string | null } {
  const re = /<remark>([\s\S]*?)<\/remark>/gi
  const bodies: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const body = m[1].trim()
    if (body) bodies.push(body)
  }
  if (bodies.length === 0) return { reviewText: text, remark: null }
  const stripped = text.replace(re, '').replace(/\n{3,}/g, '\n\n').trim()
  return { reviewText: stripped, remark: bodies.join('\n\n') }
}
