'use client'

/**
 * ChatPanel — the "Chat with Aieo AI" tab in the workspace right pane.
 *
 * Two views:
 *   • conversation list — per writing box, with a "New conversation" button
 *   • thread view       — one conversation, streamed replies + composer
 *
 * The base information (task prompt + essay markup + comments + remark +
 * word counts) is rebuilt from the live workspace state at send time via
 * the `getBaseContext` callback, hashed, and sent with every message; the
 * server uses the hash to notice when the box changed and re-snapshot.
 *
 * Conversations, their history and the reply stream: lib/chat/client.ts.
 * The thread's pieces: components/workspace/chat/.
 */

import {
  useState, useEffect, useRef, useCallback,
  forwardRef, useImperativeHandle,
} from 'react'
import type { ChatBaseContext } from '@/lib/chat/base-context'
import {
  createConversation, deleteConversation, readChatEvents, readConversations, readThread,
  type ChatMsg, type Conversation,
} from '@/lib/chat/client'
import { MAX_CHAT_INPUT_WORDS, MIN_CHAT_CREDITS } from '@/lib/chat/limits'
import { MAX_CHAT_TURNS } from '@/lib/chat/prompt'
import { MAX_CHAT_TAGS, type ChatTag, type ChatTagKind } from '@/lib/chat/compose'
import { countWords } from '@/lib/word-count'
import ChatBoxSelect from '@/components/workspace/chat/ChatBoxSelect'
import ChatComposer, { type PendingTag } from '@/components/workspace/chat/ChatComposer'
import ChatMessage from '@/components/workspace/chat/ChatMessage'

// Black-stroke outline icons (neubrutalism — matches the workspace's
// empty-state icons). Defined once at module scope.
const ICON_CHAT = (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
)
const ICON_PENCIL = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
)

/** A list or thread read this recently isn't re-read when it's shown again. */
const FRESH_MS = 30_000

/** A box's conversations, newest first: those just read plus any already
 *  on screen (created here meanwhile, or with a fresher title), minus any
 *  deleted here meanwhile. */
function mergeConversations(kept: Conversation[] | undefined, loaded: Conversation[], deleted: Set<string>): Conversation[] {
  const byId = new Map(loaded.filter((c) => !deleted.has(c.id)).map((c) => [c.id, c]))
  for (const c of kept ?? []) byId.set(c.id, c)
  return Array.from(byId.values()).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}

/** True once `on` has stayed true for `ms`: a "Loading…" that only shows
 *  when there's a wait worth mentioning, so a quick load doesn't flash. */
function useDelayed(on: boolean, ms = 250): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) { setLate(false); return }
    const timer = setTimeout(() => setLate(true), ms)
    return () => clearTimeout(timer)
  }, [on, ms])
  return on && late
}

interface BoxLite {
  id: string
  title: string
}

/** ChatPanel's current state, reported up so the workspace can decide
 *  whether to show the "Add to chat" button on a clicked edit/comment. */
export interface ChatPanelState {
  selectedBoxId: string | null
  activeConversationId: string | null
}

/** Imperative handle the workspace uses to push an attached edit in. */
export interface ChatPanelHandle {
  addEditTag: (tag: {
    sourceId: string
    kind: ChatTagKind
    content: string
    quote?: string
  }) => void
}

interface ChatPanelProps {
  boxes: BoxLite[]
  /** The selected writing box — CONTROLLED by the workspace, so the chat
   *  tracks the active box exactly like the comment tray does. */
  selectedBoxId: string | null
  isSubscribed: boolean
  creditsBalance: number | null
  /** Task type of the workspace — Task 1 triggers the "can't see the chart" notice. */
  taskType: 'task1' | 'task2' | null
  getBaseContext: (boxId: string) => ChatBaseContext
  /** Called when the user picks a box from the chat's own dropdown. */
  onSelectBox: (boxId: string) => void
  onCreditsUpdated: (remaining: number) => void
  /** Reports {selectedBoxId, activeConversationId} whenever they change. */
  onStateChange?: (state: ChatPanelState) => void
  /** Whether the chat tab is showing. The panel stays mounted while other
   *  tabs are, so its conversations and a reply still streaming survive. */
  visible?: boolean
}

const ChatPanel = forwardRef<ChatPanelHandle, ChatPanelProps>(function ChatPanel({
  boxes,
  selectedBoxId,
  isSubscribed,
  creditsBalance,
  taskType,
  getBaseContext,
  onSelectBox,
  onCreditsUpdated,
  onStateChange,
  visible = true,
}: ChatPanelProps, ref) {
  // Conversations per writing box and messages per conversation, kept while
  // the workspace is open: going back to the list, back to a thread or back
  // to the chat tab shows what was there at once, and re-reads it quietly.
  // A missing entry means "not loaded yet".
  const [convosByBox, setConvosByBox] = useState<Record<string, Conversation[]>>({})
  const [threads, setThreads] = useState<Record<string, ChatMsg[]>>({})
  // The box whose conversations the list shows.
  const [listBoxId, setListBoxId] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [turnCount, setTurnCount] = useState(0)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [convoFull, setConvoFull] = useState(false)
  // Edits/comments the student attached from the writing box.
  const [pendingTags, setPendingTags] = useState<PendingTag[]>([])

  const threadRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  // A token per box for conversation-list loads, and the id of the thread
  // the user last asked to open. Both exist so a slow response that arrives
  // after a newer one (or after a conversation was added or deleted) is
  // discarded instead of overwriting fresher state.
  const convoReqRef = useRef(new Map<string, number>())
  const openReqRef = useRef<string | null>(null)
  // Set while a reply streams, so a quiet re-read of the thread can't land
  // on top of it.
  const sendingRef = useRef(false)
  // Where the thread was scrolled, to put it back when the tab shows again
  // (hiding it loses the scroll position).
  const threadScrollRef = useRef({ top: 0, atBottom: true })
  // Current values for effects that shouldn't re-run when they change.
  const convosRef = useRef(convosByBox)
  convosRef.current = convosByBox
  const threadsRef = useRef(threads)
  threadsRef.current = threads
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const listBoxRef = useRef(listBoxId)
  listBoxRef.current = listBoxId
  // Boxes whose lists the workspace-wide read below is fetching, threads
  // being read ahead, and conversations deleted here (so a read that was
  // already under way can't bring one back).
  const preloadingRef = useRef(new Set<string>())
  // When each box's list ("box:<id>") and each thread ("thread:<id>") was
  // last read.
  const readAtRef = useRef(new Map<string, number>())
  const isFresh = (key: string) => Date.now() - (readAtRef.current.get(key) ?? 0) < FRESH_MS
  const prefetchingRef = useRef(new Set<string>())
  const deletedRef = useRef(new Set<string>())

  // Report state up so the workspace knows whether an edit can be added.
  useEffect(() => {
    onStateChange?.({ selectedBoxId, activeConversationId: activeId })
  }, [selectedBoxId, activeId, onStateChange])

  // Attached edits belong to the in-progress message of ONE conversation —
  // drop them whenever the open conversation changes.
  useEffect(() => {
    setPendingTags([])
  }, [activeId])

  // The workspace calls this when the user clicks "Add to chat" on an
  // edit/comment. Dedupe by source id; cap the row.
  useImperativeHandle(ref, () => ({
    addEditTag: (tag) => {
      setPendingTags((prev) => {
        if (prev.some((t) => t.sourceId === tag.sourceId)) return prev
        if (prev.length >= MAX_CHAT_TAGS) return prev
        return [
          ...prev,
          {
            uid: `${tag.sourceId}-${Date.now()}`,
            sourceId: tag.sourceId,
            kind: tag.kind,
            content: tag.content,
            ...(tag.quote ? { quote: tag.quote } : {}),
          },
        ]
      })
    },
  }), [])

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      const el = threadRef.current
      if (el) el.scrollTop = el.scrollHeight
    })
  }, [])

  // ── Load conversations for a box ───────────────────────────────────────
  // Newer requests for the same box (and adding or deleting a conversation)
  // invalidate older ones still in flight.
  const bumpConvoReq = useCallback((boxId: string) => {
    const seq = (convoReqRef.current.get(boxId) ?? 0) + 1
    convoReqRef.current.set(boxId, seq)
    return seq
  }, [])

  const loadConversations = useCallback(async (boxId: string) => {
    const seq = bumpConvoReq(boxId)
    const list = await readConversations([boxId])
    if (seq !== convoReqRef.current.get(boxId)) return
    if (list) {
      readAtRef.current.set(`box:${boxId}`, Date.now())
      setConvosByBox((prev) => ({ ...prev, [boxId]: list }))
    } else {
      // Leave whatever is on screen. Blanking the list on a transient
      // failure reads as "this box has no conversations", which is a lie.
      setError('Could not load conversations')
    }
  }, [bumpConvoReq])

  // Every box's conversations in one read when the workspace opens, so each
  // list is ready before it's asked for.
  const preloadStartedRef = useRef(false)
  const boxIdsKey = boxes.map((b) => b.id).join(',')
  useEffect(() => {
    if (!isSubscribed || preloadStartedRef.current || boxes.length === 0) return
    preloadStartedRef.current = true
    const ids = boxes.map((b) => b.id)
    ids.forEach((id) => preloadingRef.current.add(id))
    readConversations(ids).then((list) => {
      ids.forEach((id) => preloadingRef.current.delete(id))
      if (!list) {
        // Each box reads its own list when it's shown instead.
        const box = listBoxRef.current
        if (box && !convosRef.current[box]) loadConversations(box)
        return
      }
      const byBox: Record<string, Conversation[]> = Object.fromEntries(ids.map((id) => [id, []]))
      for (const c of list) byBox[c.writing_box_id]?.push(c)
      ids.forEach((id) => readAtRef.current.set(`box:${id}`, Date.now()))
      setConvosByBox((prev) => {
        const next = { ...prev }
        for (const id of ids) next[id] = mergeConversations(prev[id], byBox[id], deletedRef.current)
        return next
      })
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSubscribed, boxIdsKey])

  useEffect(() => {
    if (!selectedBoxId) {
      setListBoxId(null)
      return
    }
    // Already showing this box — nothing to do. Without this guard the
    // `sending` dependency below would re-run the reset every time a reply
    // finished and wipe the conversation the user was just chatting in.
    if (listBoxId === selectedBoxId) return
    // Clicking into a writing box fires its onActivate, which updates
    // lastActiveBoxId and arrives here as a new selectedBoxId. Doing the
    // reset mid-reply tore down the thread that was still streaming and
    // dropped the user on an empty list. Defer the switch; when `sending`
    // flips false this effect re-runs and applies it.
    if (sending) return

    setListBoxId(selectedBoxId)
    abortRef.current?.abort()
    openReqRef.current = null
    setActiveId(null)
    setError(null)
    // A box being read with the rest needs nothing more. Otherwise a box is
    // read once; while the chat tab shows, a box already here is re-read
    // quietly if its list is getting old (and the tab does the same for the
    // one on screen when it opens, below).
    if (preloadingRef.current.has(selectedBoxId)) return
    if (!convosRef.current[selectedBoxId] || (visibleRef.current && !isFresh(`box:${selectedBoxId}`))) {
      loadConversations(selectedBoxId)
    }
  }, [selectedBoxId, sending, listBoxId, loadConversations])

  // ── Open a conversation ────────────────────────────────────────────────
  // Reads a thread before it's opened (on hover, touch or focus), so the
  // click usually finds it here.
  const prefetchThread = useCallback(async (id: string) => {
    if (threadsRef.current[id] || prefetchingRef.current.has(id)) return
    prefetchingRef.current.add(id)
    const history = await readThread(id) // if this fails, opening it reads it anyway
    prefetchingRef.current.delete(id)
    if (history) {
      readAtRef.current.set(`thread:${id}`, Date.now())
      setThreads((prev) => (prev[id] ? prev : { ...prev, [id]: history }))
    }
  }, [])

  // A turn is one user message; the composer locks at the turn cap.
  const showTurns = useCallback((history: ChatMsg[]) => {
    const turns = history.filter((m) => m.role === 'user').length
    setTurnCount(turns)
    setConvoFull(turns >= MAX_CHAT_TURNS)
  }, [])

  const openConversation = useCallback(async (id: string) => {
    openReqRef.current = id
    setActiveId(id)
    setError(null)
    const kept = threads[id]
    if (kept) {
      showTurns(kept)
      scrollToBottom()
      if (isFresh(`thread:${id}`)) return
    } else {
      setConvoFull(false)
    }
    const history = await readThread(id)
    // The user opened a different thread while this one was loading —
    // landing these messages now would show them under the wrong title.
    // Nor may a re-read land on a reply that has started streaming.
    if (openReqRef.current !== id || sendingRef.current) return
    if (history) {
      readAtRef.current.set(`thread:${id}`, Date.now())
      setThreads((prev) => ({ ...prev, [id]: history }))
      showTurns(history)
      if (!kept || kept.length !== history.length) scrollToBottom()
    } else if (!kept) {
      setThreads((prev) => ({ ...prev, [id]: [] }))
      setError('Could not open this conversation')
    }
  }, [threads, showTurns, scrollToBottom])

  const newConversation = useCallback(async () => {
    if (!selectedBoxId) return
    setError(null)
    const boxId = selectedBoxId
    const convo = await createConversation(boxId)
    if (!convo) {
      setError('Could not start a conversation on this writing box')
      return
    }
    // Claim the open slot so a still-in-flight openConversation() can't
    // land its messages on top of the empty new thread, and the box's
    // list so a re-read already in flight can't drop the new one.
    openReqRef.current = convo.id
    bumpConvoReq(boxId)
    setConvosByBox((prev) => ({ ...prev, [boxId]: [convo, ...(prev[boxId] ?? [])] }))
    setThreads((prev) => ({ ...prev, [convo.id]: [] }))
    setActiveId(convo.id)
    setTurnCount(0)
    setConvoFull(false)
  }, [selectedBoxId, bumpConvoReq])

  const removeConversation = useCallback(async (id: string) => {
    if (!await deleteConversation(id)) {
      setError('Could not delete this conversation. Please try again.')
      return
    }
    deletedRef.current.add(id)
    if (listBoxId) bumpConvoReq(listBoxId)
    setConvosByBox((prev) => {
      const next: Record<string, Conversation[]> = {}
      for (const [box, list] of Object.entries(prev)) next[box] = list.filter((c) => c.id !== id)
      return next
    })
    setThreads((prev) => {
      const { [id]: _gone, ...rest } = prev
      return rest
    })
    if (activeId === id) setActiveId(null)
  }, [activeId, listBoxId, bumpConvoReq])

  // ── Send a message ─────────────────────────────────────────────────────
  const lowCredits =
    creditsBalance !== null && creditsBalance < MIN_CHAT_CREDITS
  // Whether the open thread takes a message now; the composer adds the
  // text's own checks.
  const canSend = !!activeId && !sending && !convoFull && !lowCredits

  const send = useCallback(async () => {
    if (!activeId || !selectedBoxId || sending) return
    const text = input.trim()
    if (!text || countWords(text) > MAX_CHAT_INPUT_WORDS) return
    const convoId = activeId
    const setMessages = (update: (prev: ChatMsg[]) => ChatMsg[]) =>
      setThreads((prev) => ({ ...prev, [convoId]: update(prev[convoId] ?? []) }))

    // Snapshot the attached edits, then clear the composer.
    const tags: ChatTag[] = pendingTags.map((t) => ({
      kind: t.kind,
      content: t.content,
      ...(t.quote ? { quote: t.quote } : {}),
    }))
    setError(null)
    sendingRef.current = true
    setSending(true)
    setInput('')
    setPendingTags([])

    // Optimistic bubbles. content = the typed question; tags render below
    // it as a divider + bullet list inside the bubble.
    const userMsg: ChatMsg = {
      id: `tmp-u-${Date.now()}`,
      role: 'user',
      content: text,
      tags,
      status: 'complete',
      client_disconnected: false,
    }
    const asstMsg: ChatMsg = {
      id: `tmp-a-${Date.now()}`,
      role: 'assistant',
      content: '',
      status: 'complete',
      client_disconnected: false,
      streaming: true,
    }
    setMessages((prev) => [...prev, userMsg, asstMsg])
    scrollToBottom()

    let base: ChatBaseContext
    try {
      base = getBaseContext(selectedBoxId)
    } catch {
      base = { text: '', hash: '', acceptedWordCount: 0, rejectedWordCount: 0 }
    }

    const ac = new AbortController()
    abortRef.current = ac

    const patchAsst = (patch: Partial<ChatMsg>) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === asstMsg.id ? { ...m, ...patch } : m)),
      )
    }

    // Bookkeeping after a turn resolves — whether it succeeded, was cut
    // short, or errored. The user message was persisted server-side so it
    // counts as a turn either way.
    const finalizeTurn = () => {
      setTurnCount((c) => {
        const next = c + 1
        // The server titles a conversation from its first message — mirror
        // that locally so the list/header stop saying "New conversation".
        if (c === 0) {
          const newTitle = text.slice(0, 60) + (text.length > 60 ? '…' : '')
          setConvosByBox((prev) => {
            const next: Record<string, Conversation[]> = {}
            for (const [box, list] of Object.entries(prev)) {
              next[box] = list.map((cv) =>
                cv.id === convoId && cv.title === 'New conversation'
                  ? { ...cv, title: newTitle }
                  : cv,
              )
            }
            return next
          })
        }
        if (next >= MAX_CHAT_TURNS) setConvoFull(true)
        return next
      })
    }

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          conversation_id: activeId,
          message: text,
          tags,
          base_context: base.text,
          base_context_hash: base.hash,
        }),
      })

      // Validation failures come back as JSON, not a stream.
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}))
        if (res.status === 409) {
          setConvoFull(true)
          setError(data.message || 'This conversation is full.')
        } else if (res.status === 402) {
          setError(
            `You need at least ${MIN_CHAT_CREDITS} credits to chat. Please top up.`,
          )
        } else {
          setError(data.error || 'Aieo could not respond.')
        }
        // Drop the empty assistant bubble; keep the user message.
        setMessages((prev) => prev.filter((m) => m.id !== asstMsg.id))
        sendingRef.current = false
        setSending(false)
        return
      }

      let acc = ''
      await readChatEvents(res.body, (evt) => {
        if (evt.type === 'context_refreshed') {
          patchAsst({ contextRefreshed: true })
        } else if (evt.type === 'delta') {
          acc += evt.text ?? ''
          patchAsst({ content: acc })
          scrollToBottom()
        } else if (evt.type === 'error') {
          // Turn the streaming bubble into an in-thread error delimiter
          // (status='error' renders as a divider, not a bubble).
          patchAsst({
            id: evt.message_id || asstMsg.id,
            content: evt.message || 'Aieo could not respond.',
            status: 'error',
            streaming: false,
          })
          finalizeTurn()
        } else if (evt.type === 'done') {
          patchAsst({
            id: evt.message_id || asstMsg.id,
            content: evt.content ?? acc,
            status: evt.status ?? 'complete',
            streaming: false,
          })
          finalizeTurn()
          if (typeof evt.credits_remaining === 'number') {
            onCreditsUpdated(evt.credits_remaining)
          }
        }
      })
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        // The user navigated away mid-reply. The server finishes and bills
        // the turn; reloading the conversation later shows the full reply.
        patchAsst({ streaming: false })
      } else {
        setError('Connection lost. Your reply may still have been saved.')
        patchAsst({ streaming: false, client_disconnected: true })
      }
    } finally {
      abortRef.current = null
      sendingRef.current = false
      setSending(false)
      scrollToBottom()
    }
  }, [
    activeId, selectedBoxId, sending, input, pendingTags, getBaseContext,
    onCreditsUpdated, scrollToBottom,
  ])

  // Abort an in-flight stream when leaving the conversation / unmounting.
  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  // Put the thread back where it was when the tab shows again: at the
  // bottom if it was there (a reply may have streamed in meanwhile).
  useEffect(() => {
    if (!visible) return
    if (listBoxId && !preloadingRef.current.has(listBoxId) && !isFresh(`box:${listBoxId}`)) loadConversations(listBoxId)
    requestAnimationFrame(() => {
      const el = threadRef.current
      if (!el) return
      const { top, atBottom } = threadScrollRef.current
      el.scrollTop = atBottom ? el.scrollHeight : top
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const conversations = listBoxId ? convosByBox[listBoxId] : undefined
  const messages = activeId ? threads[activeId] : undefined
  const showListLoading = useDelayed(!!listBoxId && conversations === undefined)
  const showThreadLoading = useDelayed(!!activeId && messages === undefined)

  const selectedBox = boxes.find((b) => b.id === selectedBoxId) || null
  const activeConvo = conversations?.find((c) => c.id === activeId) || null
  const paneStyle = visible ? undefined : { display: 'none' }

  // ── Not subscribed ─────────────────────────────────────────────────────
  if (!isSubscribed) {
    return (
      <div className="chat-pane" style={paneStyle}>
        <div className="chat-empty">
          <div className="chat-empty-icon">{ICON_CHAT}</div>
          <p className="chat-empty-text">
            <strong>Chat with Aieo AI</strong> is a subscriber feature. It lets
            you ask Aieo to clarify the edits and comments on your writing.
          </p>
        </div>
      </div>
    )
  }

  // ── Thread view ────────────────────────────────────────────────────────
  if (activeId) {
    return (
      <div className="chat-pane" style={paneStyle}>
        <div className="chat-thread-head">
          <button
            className="chat-back-btn"
            onClick={() => {
              abortRef.current?.abort()
              openReqRef.current = null
              setActiveId(null)
              setError(null)
              // The list is still here; re-read it quietly if it's old.
              if (listBoxId && !isFresh(`box:${listBoxId}`)) loadConversations(listBoxId)
            }}
            aria-label="Back to conversations"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <div className="chat-thread-title" title={activeConvo?.title}>
            {activeConvo?.title || 'Conversation'}
          </div>
          <div className="chat-turn-pill">
            {turnCount}/{MAX_CHAT_TURNS}
          </div>
        </div>

        <div
          className="chat-thread"
          ref={threadRef}
          onScroll={(e) => {
            const el = e.currentTarget
            threadScrollRef.current = {
              top: el.scrollTop,
              atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 40,
            }
          }}
        >
          {taskType === 'task1' && (
            <div className="chat-divider">
              <span className="chat-divider-text">
                Aieo can’t see the chart, graph, table, or diagram for this
                Task 1 — avoid asking whether your figures or described trends
                are accurate. It can still help with structure, language, and
                how to report data clearly.
              </span>
            </div>
          )}
          {showThreadLoading && (
            <div className="chat-thread-loading">Loading…</div>
          )}
          {messages && messages.length === 0 && (
            <div className="chat-empty">
              <div className="chat-empty-icon">{ICON_PENCIL}</div>
              <p className="chat-empty-text">
                Ask Aieo about any edit, comment, or remark on{' '}
                <strong>{selectedBox?.title?.trim() || 'this box'}</strong> —
                or how to plan and improve it.
              </p>
            </div>
          )}
          {(messages ?? []).map((m) => <ChatMessage key={m.id} m={m} />)}
        </div>

        {error && <div className="chat-error">{error}</div>}

        <div className="chat-composer">
          {convoFull ? (
            <div className="chat-composer-locked">
              This conversation has reached {MAX_CHAT_TURNS} messages. Start a
              new conversation on this box to keep chatting.
            </div>
          ) : lowCredits ? (
            <div className="chat-composer-locked">
              You need at least {MIN_CHAT_CREDITS} credits to send a message.
            </div>
          ) : (
            <ChatComposer
              value={input}
              onChange={setInput}
              tags={pendingTags}
              onRemoveTag={(uid) => setPendingTags((prev) => prev.filter((x) => x.uid !== uid))}
              canSend={canSend}
              sending={sending}
              onSend={send}
            />
          )}
        </div>
      </div>
    )
  }

  // ── Conversation-list view ─────────────────────────────────────────────
  return (
    <div className="chat-pane" style={paneStyle}>
      <div className="chat-list-head">
        <div>
          <div className="chat-kicker">Chat with Aieo AI</div>
          <div className="chat-subtle">
            Ask Aieo to clarify edits, comments and remarks — or how to
            improve this writing box.
          </div>
        </div>
      </div>

      <ChatBoxSelect boxes={boxes} selectedBoxId={selectedBoxId} onSelect={onSelectBox} onNew={newConversation} />

      {error && <div className="chat-error">{error}</div>}

      <div className="chat-convo-list">
        {showListLoading && <div className="chat-thread-loading">Loading…</div>}
        {conversations && conversations.length === 0 && (
          <div className="chat-empty">
            <div className="chat-empty-icon">{ICON_CHAT}</div>
            <p className="chat-empty-text">
              No conversations on this box yet. Start one above.
            </p>
          </div>
        )}
        {(conversations ?? []).map((c) => (
          <div key={c.id} className="chat-convo-card">
            <button
              className="chat-convo-open"
              onClick={() => openConversation(c.id)}
              onPointerEnter={() => prefetchThread(c.id)}
              onPointerDown={() => prefetchThread(c.id)}
              onFocus={() => prefetchThread(c.id)}
            >
              <span className="chat-convo-title">{c.title}</span>
              <span className="chat-convo-time">
                {new Date(c.created_at).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
            </button>
            <button
              className="chat-convo-del"
              onClick={() => removeConversation(c.id)}
              aria-label="Delete conversation"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
})

export default ChatPanel
