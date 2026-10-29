/**
 * Tracked Changes Engine
 *
 * Implements a robust suggest-mode for contentEditable elements.
 * Works via native `beforeinput` event listeners (NOT React synthetic events)
 * so that `e.preventDefault()` is always reliable.
 *
 * DOM representation (self-describing — all metadata on span attributes):
 *   <span class="sg-add" data-sg-id="UUID" data-sg-author="userId" data-sg-time="ISO">…added text…</span>
 *   <span class="sg-del" data-sg-id="UUID" data-sg-author="userId" data-sg-time="ISO">…deleted text…</span>
 *
 * Each span is fully self-describing: reconstruction from DOM never loses data.
 * The in-memory TrackedChange array is a CACHE rebuilt from DOM, not the source of truth.
 *
 * Backward compatibility:
 *   Old spans may have `data-cid="N"` (integer). reconstructChanges migrates
 *   them to the new format on first load. Both formats are read.
 */

import { clockStamp } from '@/lib/time'

export interface TrackedChange {
  id: string              // stable UUID (persists across sessions)
  type: 'add' | 'del'
  gid: string             // writing-box ID
  el: HTMLSpanElement     // live DOM span — verify with el.parentNode before use
  text: string            // current text of the span
  authorId: string        // user UUID who made the change
  authorName: string      // display name of the author
  time: string            // human-readable timestamp (display)
  createdAt: string       // ISO 8601 (for sorting/persistence)
}

/** Author info passed in so new changes get properly stamped. */
export interface TrackedChangeAuthor {
  userId: string
  displayName: string
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  // Fallback for older browsers
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16)
  })
}

function isoNow(): string { return new Date().toISOString() }

function formatTime(iso: string): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    return clockStamp(d)
  } catch { return '' }
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function getSel(): Selection | null { return window.getSelection() }
function getRange(): Range | null {
  const s = getSel(); return s && s.rangeCount > 0 ? s.getRangeAt(0) : null
}
function setRange(r: Range) {
  const s = getSel(); if (!s) return; s.removeAllRanges(); s.addRange(r)
}
function closestSpan(node: Node, cls: string): HTMLElement | null {
  let el: Node | null = node
  if (el.nodeType === Node.TEXT_NODE) el = (el as Text).parentElement
  return (el as Element | null)?.closest(`.${cls}`) as HTMLElement | null ?? null
}

/** Read the span's ID, supporting both new (data-sg-id) and old (data-cid) formats. */
function readSpanId(span: HTMLElement): string | null {
  return span.dataset.sgId || span.dataset.cid || null
}

/** Stamp a new span with all metadata attributes. */
function stampSpan(span: HTMLSpanElement, id: string, author: TrackedChangeAuthor, createdAt: string) {
  span.dataset.sgId = id
  span.dataset.sgAuthor = author.userId
  span.dataset.sgAuthorName = author.displayName
  span.dataset.sgTime = createdAt
}

// ─── insertion ────────────────────────────────────────────────────────────────

function insertTracked(text: string, gid: string, changes: TrackedChange[], author: TrackedChangeAuthor) {
  const range = getRange(); if (!range) return
  // If there's a selection, delete it first (as a tracked deletion)
  if (!range.collapsed) { deleteTracked(range, gid, changes, 'backward', author); return insertTracked(text, gid, changes, author) }

  const r = range
  let node: Node = r.startContainer
  const off = r.startOffset

  // ① Cursor is INSIDE an existing sg-add text node → extend it
  if (node.nodeType === Node.TEXT_NODE && closestSpan(node, 'sg-add')) {
    const orig = (node as Text).textContent!
    ;(node as Text).textContent = orig.slice(0, off) + text + orig.slice(off)
    const newR = document.createRange()
    newR.setStart(node, off + text.length); newR.collapse(true); setRange(newR)
    const span = closestSpan(node, 'sg-add')!
    const cid = readSpanId(span)
    const c = cid ? changes.find(x => x.id === cid) : null
    if (c) c.text = span.textContent ?? ''
    return
  }

  // ② Cursor is at the end of / right after an sg-add → append to it
  const prevSib: Node | null =
    node.nodeType === Node.TEXT_NODE && off === 0 ? node.previousSibling
    : node.nodeType === Node.ELEMENT_NODE ? (node.childNodes[off - 1] ?? null)
    : null
  if (prevSib && prevSib.nodeType === Node.ELEMENT_NODE && (prevSib as Element).classList.contains('sg-add')) {
    const span = prevSib as HTMLElement
    let last = span.lastChild
    if (!last || last.nodeType !== Node.TEXT_NODE) { last = document.createTextNode(''); span.appendChild(last) }
    const t = last as Text; const len = t.textContent!.length
    t.textContent = t.textContent! + text
    const newR = document.createRange(); newR.setStart(t, len + text.length); newR.collapse(true); setRange(newR)
    const cid = readSpanId(span)
    const c = cid ? changes.find(x => x.id === cid) : null
    if (c) c.text = span.textContent ?? ''
    return
  }

  // ③ Cursor is inside or at the edge of an sg-del → move past it first
  if (closestSpan(node, 'sg-del')) {
    const del = closestSpan(node, 'sg-del')!
    const newR = document.createRange(); newR.setStartAfter(del); newR.collapse(true)
    setRange(newR); return insertTracked(text, gid, changes, author)
  }

  // ④ General case: create a new sg-add span
  const span = document.createElement('span'); span.className = 'sg-add'
  const id = generateId()
  const createdAt = isoNow()
  stampSpan(span, id, author, createdAt)
  const tNode = document.createTextNode(text); span.appendChild(tNode)
  r.insertNode(span)
  const newR = document.createRange(); newR.setStart(tNode, text.length); newR.collapse(true); setRange(newR)
  changes.push({ id, type: 'add', gid, el: span, text, authorId: author.userId, authorName: author.displayName, time: formatTime(createdAt), createdAt })
}

// ─── deletion ─────────────────────────────────────────────────────────────────

function deleteTracked(range: Range, gid: string, changes: TrackedChange[], direction: 'backward' | 'forward' = 'backward', author: TrackedChangeAuthor) {
  const ancestor = range.commonAncestorContainer
  const el = ancestor.nodeType === Node.TEXT_NODE
    ? (ancestor as Text).parentElement!
    : ancestor as Element

  // ① Inside sg-del → do nothing (content already marked deleted)
  if (el.closest('.sg-del')) return

  // ② Entirely inside sg-add → just remove the characters (un-add them)
  const addSpan = el.closest('.sg-add') as HTMLElement | null
  if (addSpan) {
    range.deleteContents()
    if (!addSpan.textContent) {
      const cid = readSpanId(addSpan)
      const idx = cid ? changes.findIndex(c => c.id === cid) : -1
      if (idx !== -1) changes.splice(idx, 1)
      const newR = document.createRange(); newR.setStartBefore(addSpan); newR.collapse(true); setRange(newR)
      addSpan.remove()
    } else {
      const cid = readSpanId(addSpan)
      const c = cid ? changes.find(x => x.id === cid) : null
      if (c) c.text = addSpan.textContent
    }
    return
  }

  // ③ General case: extract the fragment, clean it up, wrap in sg-del
  const frag = range.cloneContents()

  let plainText = ''
  function collectText(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) { plainText += (node as Text).nodeValue ?? ''; return }
    if (node.nodeType !== Node.ELEMENT_NODE) { node.childNodes.forEach(collectText); return }
    const el = node as Element
    if (el.classList.contains('sg-add')) return  // skip added text
    if (el.classList.contains('sg-del')) { el.childNodes.forEach(collectText); return }
    node.childNodes.forEach(collectText)
  }
  collectText(frag)

  if (!plainText) {
    // Only sg-add content was selected — just remove the additions
    const extracted = range.extractContents()
    extracted.querySelectorAll('.sg-add').forEach(a => {
      const cid = readSpanId(a as HTMLElement)
      const idx = cid ? changes.findIndex(c => c.id === cid) : -1
      if (idx !== -1) changes.splice(idx, 1)
    })
    return
  }

  // Remove the actual DOM content
  const extracted = range.extractContents()
  extracted.querySelectorAll('.sg-add, .sg-del').forEach(s => {
    const cid = readSpanId(s as HTMLElement)
    const idx = cid ? changes.findIndex(c => c.id === cid) : -1
    if (idx !== -1) changes.splice(idx, 1)
  })

  // Re-insert the plain text portion as sg-del
  const span = document.createElement('span'); span.className = 'sg-del'
  span.textContent = plainText
  const id = generateId()
  const createdAt = isoNow()
  stampSpan(span, id, author, createdAt)
  range.insertNode(span)
  span.parentNode?.normalize()
  changes.push({ id, type: 'del', gid, el: span, text: plainText, authorId: author.userId, authorName: author.displayName, time: formatTime(createdAt), createdAt })

  // ── Merge with an adjacent sg-del span (same direction) ──────────────────
  let finalSpan = span
  if (direction === 'backward') {
    const next = span.nextSibling
    if (next?.nodeType === Node.ELEMENT_NODE && (next as Element).classList.contains('sg-del')) {
      const nextSpan = next as HTMLSpanElement
      nextSpan.textContent = (span.textContent ?? '') + (nextSpan.textContent ?? '')
      const nextCid = readSpanId(nextSpan)
      const c = nextCid ? changes.find(x => x.id === nextCid) : null
      if (c) c.text = nextSpan.textContent ?? ''
      const spanCid = readSpanId(span)
      const idx = spanCid ? changes.findIndex(x => x.id === spanCid) : -1
      if (idx !== -1) changes.splice(idx, 1)
      span.remove()
      finalSpan = nextSpan
    }
  } else {
    const prev = span.previousSibling
    if (prev?.nodeType === Node.ELEMENT_NODE && (prev as Element).classList.contains('sg-del')) {
      const prevSpan = prev as HTMLSpanElement
      prevSpan.textContent = (prevSpan.textContent ?? '') + (span.textContent ?? '')
      const prevCid = readSpanId(prevSpan)
      const c = prevCid ? changes.find(x => x.id === prevCid) : null
      if (c) c.text = prevSpan.textContent ?? ''
      const spanCid = readSpanId(span)
      const idx = spanCid ? changes.findIndex(x => x.id === spanCid) : -1
      if (idx !== -1) changes.splice(idx, 1)
      span.remove()
      finalSpan = prevSpan
    }
  }

  const newR = document.createRange()
  if (direction === 'forward') { newR.setStartAfter(finalSpan) } else { newR.setStartBefore(finalSpan) }
  newR.collapse(true)
  setRange(newR)
}

// ─── convert StaticRange → mutable Range ─────────────────────────────────────

function staticToRange(sr: StaticRange): Range {
  const r = document.createRange()
  r.setStart(sr.startContainer, sr.startOffset)
  r.setEnd(sr.endContainer, sr.endOffset)
  return r
}

// ─── main event dispatcher ────────────────────────────────────────────────────

/**
 * Attaches the tracked-changes beforeinput listener to `ed`.
 * `getMode` is called on every event so it always reflects current mode.
 * `author` identifies who is making changes (stamped on spans).
 * `onChanged` is called after each handled input so callers can save/update.
 * Returns a cleanup function.
 */
export function attachTrackedChanges(
  ed: HTMLElement,
  getMode: () => 'editing' | 'suggesting',
  gid: string,
  changes: TrackedChange[],
  author: TrackedChangeAuthor,
  onChanged?: () => void
): () => void {
  function onBeforeInput(e: InputEvent) {
    // ── Editing mode ─────────────────────────────────────────────────────────
    // Google Docs-style: let the browser freely edit everything, including
    // content inside sg-add and sg-del spans. The tracked-change highlighting
    // persists visually but the text is fully editable character-by-character.
    // After the browser applies the edit, the editor's `input` handler calls
    // reconstructChanges() to keep the in-memory changes array in sync with
    // the DOM (empty spans are cleaned up, text fields refreshed).
    if (getMode() === 'editing') {
      return
    }

    if (getMode() !== 'suggesting') return
    e.preventDefault()
    e.stopPropagation()

    try {
      const range = getRange()

      switch (e.inputType) {
        // ── Insertions ────────────────────────────────────────────────────────
        case 'insertText':
        case 'insertCompositionText':
          if (e.data) insertTracked(e.data, gid, changes, author)
          onChanged?.()
          break

        case 'insertParagraph':
        case 'insertLineBreak': {
          const r = getRange()
          if (r) {
            if (!r.collapsed) { deleteTracked(r, gid, changes, 'backward', author) }
            const span = document.createElement('span'); span.className = 'sg-add'
            const id = generateId()
            const createdAt = isoNow()
            stampSpan(span, id, author, createdAt)
            const br = document.createElement('br'); span.appendChild(br)
            r.collapse(true)
            r.insertNode(span)
            const newR = document.createRange(); newR.setStartAfter(span); newR.collapse(true); setRange(newR)
            changes.push({ id, type: 'add', gid, el: span, text: '\n', authorId: author.userId, authorName: author.displayName, time: formatTime(createdAt), createdAt })
          }
          onChanged?.()
          break
        }

        case 'insertFromPaste':
        case 'insertFromDrop': {
          const text = (e.dataTransfer ?? (e as any).clipboardData)?.getData?.('text/plain') ?? ''
          if (text) insertTracked(text, gid, changes, author)
          onChanged?.()
          break
        }

        // ── Deletions ─────────────────────────────────────────────────────────
        case 'deleteContentBackward':
        case 'deleteContentForward':
        case 'deleteWordBackward':
        case 'deleteWordForward':
        case 'deleteSoftLineBackward':
        case 'deleteSoftLineForward':
        case 'deleteHardLineBackward':
        case 'deleteHardLineForward':
        case 'deleteByCut': {
          if (!range) break

          const isForward = e.inputType === 'deleteContentForward' || e.inputType === 'deleteWordForward'
            || e.inputType === 'deleteSoftLineForward' || e.inputType === 'deleteHardLineForward'
          const dir = isForward ? 'forward' : 'backward'

          if (!range.collapsed) {
            deleteTracked(range, gid, changes, 'backward', author)
            onChanged?.()
            break
          }

          const targetRanges = e.getTargetRanges?.() ?? []
          let tr: Range | null = null
          if (targetRanges.length > 0) {
            tr = staticToRange(targetRanges[0])
            if (tr.collapsed) break
          } else {
            const sel = getSel() as (Selection & { modify?: (alter: string, direction: string, granularity: string) => void }) | null
            if (!sel?.modify) break
            const gran = e.inputType.includes('Word') ? 'word' : e.inputType.includes('Line') ? 'lineboundary' : 'character'
            sel.modify('extend', isForward ? 'forward' : 'backward', gran)
            tr = getRange()
            if (!tr || tr.collapsed) break
          }
          if (!tr) break

          const trAnc = tr.commonAncestorContainer
          const trEl = trAnc.nodeType === Node.TEXT_NODE
            ? (trAnc as Text).parentElement
            : trAnc as Element
          if (trEl?.closest?.('.sg-del')) {
            const delSpan = trEl.closest('.sg-del') as HTMLElement
            const jumpR = document.createRange()
            if (isForward) { jumpR.setStartAfter(delSpan) } else { jumpR.setStartBefore(delSpan) }
            jumpR.collapse(true)
            setRange(jumpR)
            break
          }

          deleteTracked(tr, gid, changes, dir, author)
          onChanged?.()
          break
        }

        // ── History — disabled in suggest mode ────────────────────────────────
        case 'historyUndo':
        case 'historyRedo':
          break

        default:
          break
      }
    } catch (err) {
      console.error('[tracked-changes]', err)
      onChanged?.()
    }
  }

  ed.addEventListener('beforeinput', onBeforeInput, true)
  return () => ed.removeEventListener('beforeinput', onBeforeInput, true)
}

// ─── reconstruct from saved HTML ─────────────────────────────────────────────

/**
 * Call this after setting editable innerHTML from the database.
 * Scans the DOM for existing sg-add/sg-del spans and rebuilds the changes
 * array. Reads all metadata from span data attributes (self-describing).
 *
 * Backward compatibility: old spans with `data-cid="N"` (integer) are
 * migrated to the new format — a UUID is assigned and stored as `data-sg-id`.
 */
export function reconstructChanges(ed: HTMLElement, gid: string, changes: TrackedChange[]) {
  // Clean up empty sg-add / sg-del spans that the browser may have left behind
  // after free edits in editing mode (e.g. the user deleted all text inside one).
  ed.querySelectorAll<HTMLSpanElement>('.sg-add, .sg-del').forEach(span => {
    if (!span.textContent) span.remove()
  })

  // Drop stale records for this gid whose span is no longer in the live DOM
  for (let i = changes.length - 1; i >= 0; i--) {
    if (changes[i].gid === gid && !ed.contains(changes[i].el)) {
      changes.splice(i, 1)
    }
  }

  // Rebuild from current DOM spans
  ed.querySelectorAll<HTMLSpanElement>('.sg-add, .sg-del').forEach(span => {
    let id = span.dataset.sgId || null

    // Backward compat: migrate old data-cid to new data-sg-id
    if (!id && span.dataset.cid) {
      id = generateId()
      span.dataset.sgId = id
      // Keep old data-cid for any external references, but new code uses data-sg-id
    }

    if (!id) {
      // Span has no ID at all — assign one
      id = generateId()
      span.dataset.sgId = id
    }

    // Already tracked in this session (same DOM element)?
    // Refresh its text field so free edits in editing mode stay reflected.
    const sameEl = changes.find(c => c.el === span)
    if (sameEl) {
      sameEl.text = span.textContent ?? ''
      return
    }

    // Already tracked by ID (element may have been recreated)?
    const existingIdx = changes.findIndex(c => c.id === id && c.gid === gid)
    if (existingIdx !== -1) {
      // Update the DOM reference
      changes[existingIdx].el = span
      changes[existingIdx].text = span.textContent ?? ''
      return
    }

    const type: 'add' | 'del' = span.classList.contains('sg-add') ? 'add' : 'del'
    const authorId = span.dataset.sgAuthor || ''
    const authorName = span.dataset.sgAuthorName || ''
    const createdAt = span.dataset.sgTime || ''
    const time = formatTime(createdAt)

    changes.push({
      id,
      type,
      gid,
      el: span,
      text: span.textContent ?? '',
      authorId,
      authorName,
      time,
      createdAt,
    })
  })
}

// ─── accept / reject ──────────────────────────────────────────────────────────

export function acceptChange(change: TrackedChange, changes: TrackedChange[]): boolean {
  const span = change.el
  if (!span.parentNode) return false
  const idx = changes.indexOf(change)
  if (idx === -1) return false

  if (change.type === 'add') {
    // Keep text, remove span
    const par = span.parentNode
    while (span.firstChild) par.insertBefore(span.firstChild, span)
    span.remove()
  } else {
    // Remove text entirely
    span.remove()
  }
  changes.splice(idx, 1)
  return true
}

export function rejectChange(change: TrackedChange, changes: TrackedChange[]): boolean {
  const span = change.el
  if (!span.parentNode) return false
  const idx = changes.indexOf(change)
  if (idx === -1) return false

  if (change.type === 'add') {
    // Remove the added text
    span.remove()
  } else {
    // Restore the deleted text
    const par = span.parentNode
    while (span.firstChild) par.insertBefore(span.firstChild, span)
    span.remove()
  }
  changes.splice(idx, 1)
  return true
}

// ─── comment anchor helpers ─────────────────────────────────────────────────

/**
 * Re-anchor a comment highlight in the editor by finding its quoted text.
 * Returns the first <span class="cm-hl"> created, or null if the text wasn't found.
 *
 * Strategy:
 *  1. Look for an existing cm-hl span with matching data-cid (already anchored)
 *  2. Search for `quotedText` in the editor's text content
 *  3. Use prefix/suffix context for disambiguation if multiple matches
 *  4. Wrap the matching text range in cm-hl spans
 */
export function reanchorComment(
  ed: HTMLElement,
  commentId: string,
  quotedText: string,
  anchorPrefix?: string,
  anchorSuffix?: string,
): HTMLSpanElement | null {
  if (!quotedText || !quotedText.trim()) return null

  // 1. Already anchored?
  const existing = ed.querySelector<HTMLSpanElement>(`.cm-hl[data-cid="${commentId}"]`)
  if (existing) return existing

  // 2. Find quoted text in the editor's text content
  // Build a flat map of text nodes
  const textNodes: { node: Text; start: number }[] = []
  let totalLen = 0
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const tn = walker.currentNode as Text
    textNodes.push({ node: tn, start: totalLen })
    totalLen += tn.length
  }

  const fullText = textNodes.map(t => t.node.nodeValue ?? '').join('')
  const needle = quotedText.trim()

  // Find all occurrences
  const matches: number[] = []
  let searchStart = 0
  while (true) {
    const idx = fullText.indexOf(needle, searchStart)
    if (idx === -1) break
    matches.push(idx)
    searchStart = idx + 1
  }

  if (matches.length === 0) {
    // Try case-insensitive / whitespace-normalized fallback
    const normalizedNeedle = needle.replace(/\s+/g, ' ').toLowerCase()
    const normalizedFull = fullText.replace(/\s+/g, ' ').toLowerCase()
    const fallbackIdx = normalizedFull.indexOf(normalizedNeedle)
    if (fallbackIdx === -1) return null
    // Map back to original text position (approximate)
    matches.push(fallbackIdx)
  }

  // 3. Disambiguate using prefix/suffix if multiple matches
  let bestMatch = matches[0]
  if (matches.length > 1 && (anchorPrefix || anchorSuffix)) {
    let bestScore = -1
    for (const pos of matches) {
      let score = 0
      if (anchorPrefix) {
        const before = fullText.slice(Math.max(0, pos - anchorPrefix.length), pos)
        if (before.endsWith(anchorPrefix)) score += anchorPrefix.length
        else {
          // Partial match scoring
          for (let i = Math.min(before.length, anchorPrefix.length); i > 0; i--) {
            if (before.slice(-i) === anchorPrefix.slice(-i)) { score += i; break }
          }
        }
      }
      if (anchorSuffix) {
        const after = fullText.slice(pos + needle.length, pos + needle.length + anchorSuffix.length)
        if (after.startsWith(anchorSuffix)) score += anchorSuffix.length
        else {
          for (let i = Math.min(after.length, anchorSuffix.length); i > 0; i--) {
            if (after.slice(0, i) === anchorSuffix.slice(0, i)) { score += i; break }
          }
        }
      }
      if (score > bestScore) { bestScore = score; bestMatch = pos }
    }
  }

  // 4. Wrap the matching range in cm-hl spans
  const matchStart = bestMatch
  const matchEnd = bestMatch + needle.length

  // Find the text nodes that contain the match range
  let firstSpan: HTMLSpanElement | null = null
  for (const { node, start } of textNodes) {
    const nodeEnd = start + node.length
    if (nodeEnd <= matchStart || start >= matchEnd) continue

    const startOff = Math.max(0, matchStart - start)
    const endOff = Math.min(node.length, matchEnd - start)
    if (startOff >= endOff) continue

    try {
      const hlSpan = document.createElement('span')
      hlSpan.className = 'cm-hl'
      hlSpan.dataset.cid = commentId
      if (endOff < node.length) node.splitText(endOff)
      const target: Text = startOff > 0 ? node.splitText(startOff) : node
      target.parentNode!.insertBefore(hlSpan, target)
      hlSpan.appendChild(target)
      if (!firstSpan) firstSpan = hlSpan
    } catch { continue }
  }

  return firstSpan
}

/**
 * Extract anchor context (prefix and suffix text) around a highlighted span.
 * Used when saving comments to store disambiguation context.
 */
export function extractAnchorContext(
  ed: HTMLElement,
  quotedText: string,
  hlSpan: HTMLSpanElement,
  contextLen: number = 30,
): { prefix: string; suffix: string } {
  const textNodes: Text[] = []
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text)

  const fullText = textNodes.map(t => t.nodeValue ?? '').join('')
  const idx = fullText.indexOf(quotedText)
  if (idx === -1) return { prefix: '', suffix: '' }

  return {
    prefix: fullText.slice(Math.max(0, idx - contextLen), idx),
    suffix: fullText.slice(idx + quotedText.length, idx + quotedText.length + contextLen),
  }
}
