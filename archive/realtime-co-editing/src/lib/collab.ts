/**
 * Real-time collaboration engine
 *
 * Sync strategy (three layers):
 *  1. Broadcast 'yjs'      — Yjs CRDT binary update on every local edit (editing mode).
 *                            Applied to remote Y.Doc instances; Yjs guarantees convergence.
 *                            Focused editors defer DOM application to blur (auto-reconcile).
 *  2. Broadcast 'content'  — live HTML on every keystroke (50 ms debounce, suggesting mode).
 *                            Applied immediately to non-focused editors.
 *  3. Postgres Changes     — DB authoritative HTML every ~1.5 s.
 *                            Applied to non-focused editors; queued for focused editors.
 *  4. Presence heartbeat   — re-tracks cursor position every 5 s so new joiners
 *                            always see cursors without waiting for the user to type.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { getUserColor } from './user-colors'
import { encodeUpdate, decodeUpdate } from './yjs-binding'

export interface CollabUser {
  userId: string
  displayName: string
  avatarUrl: string
  color: string
  boxId: string | null
  cursorPos: number
}

type PresenceListener = (users: CollabUser[]) => void
type ContentListener = (userId: string, boxId: string, html: string) => void
type YjsUpdateListener = (boxId: string, update: Uint8Array, userId: string) => void
type PeerJoinListener = (userId: string) => void

// ─── DOM helpers ──────────────────────────────────────────────────────────────

function makeWalker(ed: HTMLElement) {
  return document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode: (n: Node): number => {
      const parent = (n as Text).parentElement
      // Exclude cursor overlay elements.
      if (parent?.closest('[data-rt-cursor]')) return NodeFilter.FILTER_REJECT
      // Exclude rt-del spans: their text is being deleted and is NOT in Y.Text,
      // so it must not be counted in character offsets.
      if (parent?.closest('[data-rt-del]')) return NodeFilter.FILTER_REJECT
      // Exclude tracked-change deletions (.sg-del): their text is visually
      // hidden and NOT in Y.Text, so must not be counted.
      if (parent?.closest('.sg-del')) return NodeFilter.FILTER_REJECT
      // rt-ins spans: their text IS in Y.Text — include them so that cursor
      // positions after a remote insert are computed correctly.
      return NodeFilter.FILTER_ACCEPT
    },
  })
}

export function getEditorCharOffset(ed: HTMLElement): number | null {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !sel.focusNode) return null
  if (!ed.contains(sel.focusNode)) return null
  const walker = makeWalker(ed)
  let count = 0
  while (walker.nextNode()) {
    const tn = walker.currentNode as Text
    if (tn === sel.focusNode) return count + sel.focusOffset
    count += tn.length
  }
  return null
}

export function charOffsetToNode(
  ed: HTMLElement,
  targetOffset: number,
): { node: Text; offset: number } | null {
  const walker = makeWalker(ed)
  let count = 0
  let lastNode: Text | null = null
  while (walker.nextNode()) {
    const tn = walker.currentNode as Text
    lastNode = tn
    if (count + tn.length >= targetOffset) return { node: tn, offset: targetOffset - count }
    count += tn.length
  }
  if (lastNode) return { node: lastNode, offset: lastNode.length }
  return null
}

export function getCursorCoords(
  ed: HTMLElement,
  charOffset: number,
): { x: number; y: number } | null {
  const target = charOffsetToNode(ed, charOffset)
  if (!target) return null
  try {
    const range = document.createRange()
    range.setStart(target.node, target.offset)
    range.collapse(true)
    const rects = range.getClientRects()
    const rect = rects.length > 0 ? rects[0] : range.getBoundingClientRect()
    if (!rect || (rect.left === 0 && rect.top === 0 && rect.width === 0)) return null
    const edRect = ed.getBoundingClientRect()
    return { x: rect.left - edRect.left, y: rect.top - edRect.top }
  } catch {
    return null
  }
}

/**
 * Insert `text` at character offset `pos` with a per-user coloured highlight
 * that fades out over ~3 s.
 *
 * The wrapping span uses [data-rt-ins] (NOT [data-rt-op]).  makeWalker does
 * NOT exclude [data-rt-ins], so subsequent charOffsetToNode calls correctly
 * count through the inserted text — fixing the N-char cursor drift.
 */
export function applyRemoteInsert(ed: HTMLElement, pos: number, text: string, color = '#55d094'): void {
  // 1. Insert a plain text node at the target position
  const target = charOffsetToNode(ed, pos)
  const textNode = document.createTextNode(text)
  if (!target) {
    ed.appendChild(textNode)
  } else {
    const { node, offset } = target
    if (offset === 0) node.parentNode!.insertBefore(textNode, node)
    else if (offset >= node.length) node.parentNode!.insertBefore(textNode, node.nextSibling)
    else { const after = node.splitText(offset); node.parentNode!.insertBefore(textNode, after) }
  }
  // 2. Wrap text node in a coloured highlight span (included in walker → no position drift)
  const span = document.createElement('span')
  span.className = 'rt-ins'
  span.setAttribute('data-rt-ins', '1')
  span.style.borderRadius = '2px'
  span.style.backgroundColor = color + '40'       // 25 % opacity
  span.style.transition = 'background-color 2.5s ease'
  textNode.parentNode!.insertBefore(span, textNode)
  span.appendChild(textNode)
  // 3. Kick off the fade transition (double rAF lets the browser paint first)
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (span.parentNode) span.style.backgroundColor = 'transparent'
  }))
  // 4. Unwrap after the transition
  setTimeout(() => {
    if (span.parentNode) {
      const par = span.parentNode
      while (span.firstChild) par.insertBefore(span.firstChild, span)
      span.remove()
    }
  }, 3000)
}

/**
 * Show a coloured strikethrough at `pos` for `len` chars, then remove.
 *
 * Uses [data-rt-del] which makeWalker DOES exclude — the text is gone from
 * Y.Text so it must not be counted in character offsets.
 */
export function applyRemoteDelete(ed: HTMLElement, pos: number, len: number, color = '#e76a6a'): void {
  if (len <= 0) return
  const start = charOffsetToNode(ed, pos)
  const end = charOffsetToNode(ed, pos + len)
  if (!start) return
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  if (end) {
    range.setEnd(end.node, end.offset)
  } else {
    const walker = makeWalker(ed)
    let lastNode: Text | null = null
    while (walker.nextNode()) lastNode = walker.currentNode as Text
    if (!lastNode) return
    range.setEnd(lastNode, lastNode.length)
  }
  try {
    const span = document.createElement('span')
    span.className = 'rt-del'
    span.setAttribute('data-rt-del', '1')
    span.style.color = color
    span.style.textDecoration = 'line-through'
    span.style.opacity = '1'
    span.style.transition = 'opacity 1.2s ease'
    const contents = range.extractContents()
    span.textContent = contents.textContent || ''
    range.insertNode(span)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (span.parentNode) span.style.opacity = '0'
    }))
    setTimeout(() => { if (span.parentNode) span.remove() }, 1500)
  } catch {
    try { range.deleteContents() } catch { /* ignore */ }
  }
}

export function stripRtOps(html: string): string {
  if (typeof window === 'undefined') return html
  const div = document.createElement('div')
  div.innerHTML = html
  // Remove deleted-text spans
  div.querySelectorAll('[data-rt-del]').forEach(span => span.remove())
  // Unwrap inserted-text spans (keep the text)
  div.querySelectorAll('[data-rt-ins]').forEach(span => {
    const par = span.parentNode!
    while (span.firstChild) par.insertBefore(span.firstChild, span)
    span.remove()
  })
  return div.innerHTML
}

// ─── CollabEngine ─────────────────────────────────────────────────────────────

export class CollabEngine {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private channel: any
  private users = new Map<string, CollabUser>()
  private presenceListeners: PresenceListener[] = []
  private contentListeners: ContentListener[] = []
  private yjsUpdateListeners: YjsUpdateListener[] = []
  private peerJoinListeners: PeerJoinListener[] = []
  readonly myColor: string

  // Cursor state — kept in sync so heartbeat always sends the current position
  private myCursorBoxId: string | null = null
  private myCursorPos: number = 0
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null
  private presenceDebounce: ReturnType<typeof setTimeout> | null = null

  // Observer mode: admin silently watches the workspace. We still
  // subscribe to incoming presence + broadcasts (so the admin sees what
  // real users see), but we never call channel.track() and never send
  // any broadcast — so other clients never see this admin's row.
  private readonly observer: boolean

  constructor(
    private supabase: SupabaseClient,
    private projectId: string,
    private myUserId: string,
    private myDisplayName: string,
    private myAvatarUrl: string,
    options?: { observer?: boolean },
  ) {
    this.myColor = getUserColor(myUserId)
    this.observer = options?.observer === true
    this.init()
  }

  private async trackPresence() {
    if (this.observer) return       // stealth: never appear in presence list
    await this.channel.track({
      userId: this.myUserId,
      displayName: this.myDisplayName,
      avatarUrl: this.myAvatarUrl,
      color: this.myColor,
      boxId: this.myCursorBoxId,
      cursorPos: this.myCursorPos,
    })
  }

  private init() {
    this.channel = this.supabase
      .channel(`collab-${this.projectId}`, {
        config: { presence: { key: this.myUserId } },
      })
      .on('presence', { event: 'sync' }, () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const state = this.channel.presenceState() as Record<string, any[]>
        this.users.clear()
        for (const [key, presArr] of Object.entries(state)) {
          if (key === this.myUserId) continue
          const pres = presArr[0]
          if (pres) this.users.set(key, pres as CollabUser)
        }
        this.emitPresence()
      })
      .on('presence', { event: 'join' }, ({ key, newPresences }: { key: string; newPresences: CollabUser[] }) => {
        if (key === this.myUserId) return
        const pres = newPresences[0]
        if (pres) this.users.set(key, pres)
        this.emitPresence()
        // A new peer joined — re-broadcast our cursor so they see it immediately
        this.trackPresence()
        // Notify listeners so they can broadcast full Yjs state to the new peer
        this.peerJoinListeners.forEach(l => l(key))
      })
      .on('presence', { event: 'leave' }, ({ key }: { key: string }) => {
        this.users.delete(key)
        this.emitPresence()
      })
      .on('broadcast', { event: 'cursor' }, ({ payload }: { payload: { userId: string; boxId: string | null; cursorPos: number } }) => {
        if (payload.userId === this.myUserId) return
        const existing = this.users.get(payload.userId)
        if (existing) {
          this.users.set(payload.userId, { ...existing, boxId: payload.boxId, cursorPos: payload.cursorPos })
          this.emitPresence()
        }
      })
      .on('broadcast', { event: 'content' }, ({ payload }: { payload: { userId: string; boxId: string; html: string } }) => {
        if (payload.userId === this.myUserId) return
        this.contentListeners.forEach(l => l(payload.userId, payload.boxId, payload.html))
      })
      .on('broadcast', { event: 'yjs' }, ({ payload }: { payload: { userId: string; boxId: string; update: string } }) => {
        if (payload.userId === this.myUserId) return
        try {
          const update = decodeUpdate(payload.update)
          this.yjsUpdateListeners.forEach(l => l(payload.boxId, update, payload.userId))
        } catch { /* ignore malformed */ }
      })
      .subscribe(async (status: string) => {
        if (status === 'SUBSCRIBED') {
          // Observer mode: never broadcast our own presence/cursor.
          // trackPresence() short-circuits internally, but skip the heartbeat
          // setInterval too — no point firing every 5s just to no-op.
          if (this.observer) return
          await this.trackPresence()
          // Heartbeat: re-track every 5 s so new joiners always see up-to-date cursors
          this.heartbeatInterval = setInterval(() => this.trackPresence(), 5000)
        }
      })
  }

  /**
   * Broadcast cursor position. Also schedules a debounced Presence re-track
   * (1.5 s) so the position persists for anyone who joins later.
   *
   * Observer mode: silently no-ops — admin must never appear in others'
   * presence list or cursor overlay.
   */
  updateCursor(boxId: string | null, cursorPos: number) {
    if (this.observer) return
    this.myCursorBoxId = boxId
    this.myCursorPos = cursorPos
    // Broadcast: immediate, low-latency update for already-subscribed peers
    this.channel.send({
      type: 'broadcast',
      event: 'cursor',
      payload: { userId: this.myUserId, boxId, cursorPos },
    })
    // Presence: persistent so new joiners get the position even without a broadcast
    if (this.presenceDebounce) clearTimeout(this.presenceDebounce)
    this.presenceDebounce = setTimeout(() => this.trackPresence(), 1500)
  }

  /** Send live content to peers (used for suggesting-mode HTML sync). Caller should debounce to ~50 ms. */
  broadcastContent(boxId: string, html: string) {
    if (this.observer) return
    this.channel.send({
      type: 'broadcast',
      event: 'content',
      payload: { userId: this.myUserId, boxId, html },
    })
  }

  /**
   * Send a Yjs binary update to peers (used for editing-mode CRDT sync).
   * Incremental updates are tiny — no debounce needed.
   */
  broadcastYjsUpdate(boxId: string, update: Uint8Array) {
    if (this.observer) return
    if (update.length === 0) return
    this.channel.send({
      type: 'broadcast',
      event: 'yjs',
      payload: { userId: this.myUserId, boxId, update: encodeUpdate(update) },
    })
  }

  onPresenceChange(listener: PresenceListener): () => void {
    this.presenceListeners.push(listener)
    return () => { this.presenceListeners = this.presenceListeners.filter(l => l !== listener) }
  }

  onContentChange(listener: ContentListener): () => void {
    this.contentListeners.push(listener)
    return () => { this.contentListeners = this.contentListeners.filter(l => l !== listener) }
  }

  /** Subscribe to Yjs CRDT updates from peers (editing-mode sync). */
  onYjsUpdate(listener: YjsUpdateListener): () => void {
    this.yjsUpdateListeners.push(listener)
    return () => { this.yjsUpdateListeners = this.yjsUpdateListeners.filter(l => l !== listener) }
  }

  /** Called when a new peer joins — use to broadcast full Y.Doc state to them. */
  onPeerJoin(listener: PeerJoinListener): () => void {
    this.peerJoinListeners.push(listener)
    return () => { this.peerJoinListeners = this.peerJoinListeners.filter(l => l !== listener) }
  }

  getOnlineUserIds(): Set<string> {
    return new Set(this.users.keys())
  }

  private emitPresence() {
    const list = Array.from(this.users.values())
    this.presenceListeners.forEach(l => l(list))
  }

  destroy() {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval)
    if (this.presenceDebounce) clearTimeout(this.presenceDebounce)
    this.supabase.removeChannel(this.channel)
  }
}
