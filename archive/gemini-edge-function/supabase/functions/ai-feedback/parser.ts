/**
 * AI Feedback Parser (Deno copy)
 *
 * Mirrors src/lib/ai-feedback-parser.ts exactly. Lives in this Edge
 * Function folder because Deno can't import from Next.js source.
 * Keep them in sync: both files convert Gemini's marked-up output
 *   { } [ ] | | ~ ~
 * into editor-compatible HTML with sg-add / sg-del / cm-hl spans.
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

// Task 1 uses |quoted|~comment~. Task 2 uses |quoted|(N:comment) — the model
// kept hallucinating a paren+index shape when asked for tildes, so we adopted
// what it produces. The leading numeric index is stripped on parse.
export type CommentSyntax = 'tilde' | 'paren'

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
        i++
        let text = ''
        while (i < input.length && input[i] !== '}') text += input[i++]
        if (i < input.length) i++
        out.push({ kind: 'del', text })
        continue
      }

      if (c === '[') {
        flush()
        i++
        let text = ''
        while (i < input.length && input[i] !== ']') text += input[i++]
        if (i < input.length) i++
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
        // (e.g. \`|{deleted}\`, \`|{deleted}{inserted}\`); preserving it
        // would leave a visible pipe character in the editor. Inline
        // pipes inside {…}, […], and the comment quote/body are
        // unaffected — those branches read raw chars and never enter
        // tryParseComment.
        i++
        continue
      }

      // Paren-syntax orphan-comment rescue. The model occasionally drops
      // the |...| wrapper and emits the comment body directly after an
      // edit: \`{old}[new](N:why)\` or \`{old}(N:why)\`. We probe for the
      // \`(\d+:body)\` shape and, if it matches AND the immediately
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
  // not. The rescue is conservative: it requires the literal \`(\d+:\`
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
    i++
    const children = parseTokens('|')
    if (i >= input.length || input[i] !== '|') { i = saved; return null }
    i++

    if (syntax === 'paren') {
      if (input[i] !== '(') { i = saved; return null }
      i++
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
    i++
    let body = ''
    while (i < input.length && input[i] !== '~') {
      body += input[i]
      i++
    }
    if (i >= input.length) { i = saved; return null }
    i++

    return { kind: 'comment', children, commentText: body.trim() }
  }

  return parseTokens()
}

export function parseAiReviewTask2(input: string): AiToken[] {
  return parseAiReview(input, 'paren')
}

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

export function renderAiReviewToHtml(
  tokens: AiToken[],
  opts: RenderOptions,
): RenderResult {
  const comments: AiCommentRow[] = []
  const createdAt = new Date().toISOString()

  const PARA_SENTINEL = '\0PARA\0'
  const BR_SENTINEL = '\0BR\0'

  function inlineFromTokens(toks: AiToken[]): string {
    let out = ''
    for (const t of toks) {
      if (t.kind === 'text') {
        const safe = escapeHtml(t.text)
          .replace(/\n(\s*\n)+/g, (match) => {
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

  const html = inline
    .split(PARA_SENTINEL)
    .map(p => `<p>${p.replace(new RegExp(BR_SENTINEL, 'g'), '<br>') || '<br>'}</p>`)
    .join('')

  return { html, comments }
}

function collectQuotedText(toks: AiToken[]): string {
  let out = ''
  for (const t of toks) {
    if (t.kind === 'text') out += t.text
    else if (t.kind === 'ins') out += t.text
    else if (t.kind === 'comment') out += collectQuotedText(t.children)
  }
  return out.trim()
}
