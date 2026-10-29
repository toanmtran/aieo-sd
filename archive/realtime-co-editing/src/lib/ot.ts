/**
 * Operational Transform engine for contentEditable collaboration.
 *
 * TextOp — a single character-level edit:
 *   { type: 'insert', pos, text, uid? }  — insert text at char position
 *   { type: 'delete', pos, len,  uid? }  — delete len chars at char position
 *
 * uid is the authoring user's ID. It is used only for tie-breaking when two
 * concurrent ops land on the same position so documents converge to the same
 * text regardless of which peer processes the ops first.
 */

export type TextOp =
  | { type: 'insert'; pos: number; text: string; uid?: string }
  | { type: 'delete'; pos: number; len: number; uid?: string }

// ─── Core transform ───────────────────────────────────────────────────────────

/**
 * Transform `op` (remote, not yet applied) so it can be applied AFTER
 * `against` (local, already applied) and still produce a correct result.
 *
 * This is the fundamental OT inclusion-transform (IT).
 */
export function transform(op: TextOp, against: TextOp): TextOp {
  if (against.type === 'insert') {
    const alen = against.text.length

    if (op.type === 'insert') {
      // Insert vs Insert at same position: tie-break by UID so both sides
      // converge to the same document order.
      // Convention: lower UID string wins (comes first).  If against.uid <
      // op.uid the local insert has priority → shift remote op right.
      if (against.pos < op.pos) {
        return { ...op, pos: op.pos + alen }
      }
      if (against.pos === op.pos) {
        const aUid = against.uid ?? ''
        const oUid = op.uid ?? ''
        // local uid < remote uid → local wins → shift remote right
        if (aUid < oUid) return { ...op, pos: op.pos + alen }
        // remote uid ≤ local uid → remote wins → stays at same position
        return op
      }
      return op // against.pos > op.pos: doesn't affect op
    }

    // Delete vs Insert
    if (against.pos <= op.pos) {
      return { ...op, pos: op.pos + alen }
    }
    if (against.pos < op.pos + op.len) {
      // Insert landed inside the deletion range → expand deletion
      return { ...op, len: op.len + alen }
    }
    return op // against is after deletion range
  }

  // against.type === 'delete'
  const adel = against.len
  const aend = against.pos + adel

  if (op.type === 'insert') {
    if (aend <= op.pos) return { ...op, pos: op.pos - adel }
    if (against.pos < op.pos) return { ...op, pos: against.pos }
    return op // against.pos >= op.pos: deletion is after, no effect
  }

  // Delete vs Delete
  if (aend <= op.pos) return { ...op, pos: op.pos - adel }
  if (against.pos >= op.pos + op.len) return op // after our range

  // Overlapping deletions: shrink our deletion by the overlap
  const overlapStart = Math.max(op.pos, against.pos)
  const overlapEnd = Math.min(op.pos + op.len, aend)
  const overlap = Math.max(0, overlapEnd - overlapStart)
  const newPos = against.pos <= op.pos ? against.pos : op.pos
  const newLen = Math.max(0, op.len - overlap)
  return { type: 'delete', pos: newPos, len: newLen, uid: op.uid }
}

/**
 * Transform op against an ordered sequence of already-applied ops.
 * The result can be safely applied after all of `applied`.
 */
export function transformSeq(op: TextOp, applied: TextOp[]): TextOp {
  let result = op
  for (const a of applied) result = transform(result, a)
  return result
}

// ─── Text diff ────────────────────────────────────────────────────────────────

/**
 * Compute the minimal TextOp sequence to turn `oldText` into `newText`.
 *
 * Uses a common-prefix / common-suffix optimisation that handles the vast
 * majority of typing patterns (single or multi-char insert/delete) in O(n).
 * For large simultaneous replacements it falls back to a delete-then-insert.
 */
export function diffText(oldText: string, newText: string): TextOp[] {
  if (oldText === newText) return []

  const minLen = Math.min(oldText.length, newText.length)

  // Common prefix
  let pre = 0
  while (pre < minLen && oldText[pre] === newText[pre]) pre++

  // Common suffix (must not overlap with prefix)
  let suf = 0
  while (
    suf < minLen - pre &&
    oldText[oldText.length - 1 - suf] === newText[newText.length - 1 - suf]
  ) suf++

  const oldMid = oldText.slice(pre, oldText.length - suf)
  const newMid = newText.slice(pre, newText.length - suf)

  const ops: TextOp[] = []
  if (oldMid.length > 0) ops.push({ type: 'delete', pos: pre, len: oldMid.length })
  if (newMid.length > 0) ops.push({ type: 'insert', pos: pre, text: newMid })
  return ops
}

// ─── DOM text extraction ──────────────────────────────────────────────────────

/**
 * Extract the plain-text content of a contentEditable element,
 * walking the same text nodes as the cursor-tracking helpers so that
 * character offsets produced here match those in collab.ts.
 *
 * Excludes:
 *   - Cursor overlay elements  ([data-rt-cursor])
 *   - Transient deletion spans ([data-rt-del])
 *   - Tracked-change deletions (.sg-del) — these are visually hidden
 *     and NOT represented in Y.Text, so they must not be counted.
 */
export function editorPlainText(ed: HTMLElement): string {
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement
      if (parent?.closest('[data-rt-cursor]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('[data-rt-del]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('.sg-del')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  let text = ''
  while (walker.nextNode()) text += (walker.currentNode as Text).nodeValue ?? ''
  return text
}

/**
 * Extract the "original" base text as it was BEFORE any tracked changes
 * (suggestions) were applied. This is the text that Y.Text should match.
 *
 * - Includes .sg-del text  (originally present, suggested for deletion)
 * - Excludes .sg-add text  (not originally present, suggested for insertion)
 * - Excludes [data-rt-cursor], [data-rt-del] (transient UI elements)
 *
 * Used during Yjs init to correctly reconcile without destroying tracked changes.
 */
export function originalBaseText(ed: HTMLElement): string {
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement
      if (parent?.closest('[data-rt-cursor]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('[data-rt-del]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('.sg-add')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  let text = ''
  while (walker.nextNode()) text += (walker.currentNode as Text).nodeValue ?? ''
  return text
}

// ─── Silent (non-animated) DOM apply ─────────────────────────────────────────

/**
 * Apply a TextOp to the editor DOM without any visual animation.
 * Used when merging queued remote ops after the user blurs.
 */
export function applyOpDirect(ed: HTMLElement, op: TextOp): void {
  if (op.type === 'insert') {
    _insertDirect(ed, op.pos, op.text)
  } else if (op.type === 'delete' && op.len > 0) {
    _deleteDirect(ed, op.pos, op.len)
  }
}

function _makeWalker(ed: HTMLElement): TreeWalker {
  return document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement
      if (parent?.closest('[data-rt-cursor]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('[data-rt-del]')) return NodeFilter.FILTER_REJECT
      if (parent?.closest('.sg-del')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
}

function _resolve(
  ed: HTMLElement,
  offset: number,
): { node: Text; offset: number } | null {
  const walker = _makeWalker(ed)
  let count = 0
  let lastNode: Text | null = null
  while (walker.nextNode()) {
    const tn = walker.currentNode as Text
    lastNode = tn
    if (count + tn.length >= offset) return { node: tn, offset: offset - count }
    count += tn.length
  }
  if (lastNode) return { node: lastNode, offset: lastNode.length }
  return null
}

function _insertDirect(ed: HTMLElement, pos: number, text: string): void {
  const target = _resolve(ed, pos)
  if (!target) {
    // Append at end
    const last = ed.lastChild
    if (last?.nodeType === Node.TEXT_NODE) {
      (last as Text).textContent = (last.textContent ?? '') + text
    } else {
      ed.appendChild(document.createTextNode(text))
    }
    return
  }
  const { node, offset } = target
  if (offset === 0) {
    node.parentNode!.insertBefore(document.createTextNode(text), node)
  } else {
    const after = node.splitText(offset)
    node.parentNode!.insertBefore(document.createTextNode(text), after)
  }
}

function _deleteDirect(ed: HTMLElement, pos: number, len: number): void {
  if (len <= 0) return
  const start = _resolve(ed, pos)
  const end = _resolve(ed, pos + len)
  if (!start) return
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  if (end) {
    range.setEnd(end.node, end.offset)
  } else {
    const walker = _makeWalker(ed)
    let last: Text | null = null
    while (walker.nextNode()) last = walker.currentNode as Text
    if (!last) return
    range.setEnd(last, last.length)
  }
  try { range.deleteContents() } catch { /* ignore safe DOM edge cases */ }
}
