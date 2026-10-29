'use client'

import { useEffect, useRef } from 'react'
import { chatTagChipLabel, type ChatTagKind } from '@/lib/chat/compose'
import { MAX_CHAT_INPUT_WORDS } from '@/lib/chat/limits'
import { countWords } from '@/lib/word-count'

/** A tracked change / comment the student attached to the composer. */
export interface PendingTag {
  uid: string         // unique row key
  sourceId: string    // the originating span / comment id (for dedupe)
  kind: ChatTagKind
  content: string     // add/del: edited text. comment: the comment body.
  quote?: string      // comment only: the commented span.
}

/** Largest the composer textarea may grow before it scrolls (≈ 5 lines —
 *  must match the .chat-input max-height in src/styles/chat.css). */
const CHAT_INPUT_MAX_HEIGHT = 134

// Where the student writes to Aieo: the edits and comments they attached
// (each removable), the question, its word count against the limit, and
// Send (Enter sends, Shift+Enter breaks the line).
export default function ChatComposer({ value, onChange, tags, onRemoveTag, canSend, sending, onSend }: {
  value: string
  onChange: (value: string) => void
  tags: PendingTag[]
  onRemoveTag: (uid: string) => void
  /** Whether the thread can take a message now (apart from the text). */
  canSend: boolean
  sending: boolean
  onSend: () => void
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const wordCount = countWords(value)
  const overWordLimit = wordCount > MAX_CHAT_INPUT_WORDS
  const ready = canSend && value.trim().length > 0 && !overWordLimit

  // Grow the textarea with its content up to ~5 lines; then it caps (CSS
  // max-height) and scrolls. Shrinks back as text is deleted.
  useEffect(() => {
    const ta = inputRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, CHAT_INPUT_MAX_HEIGHT) + 'px'
  }, [value])

  return (
    <>
      {tags.length > 0 && (
        <div className="chat-tags">
          {tags.map((t) => (
            <span key={t.uid} className={`chat-tag chat-tag-${t.kind}`} title={t.content}>
              <span className="chat-tag-label">{chatTagChipLabel(t)}</span>
              <button type="button" className="chat-tag-x" aria-label="Remove attached edit" onClick={() => onRemoveTag(t.uid)}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="chat-input-box">
        <textarea
          ref={inputRef}
          className="chat-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (ready) onSend()
            }
          }}
          placeholder="Ask Aieo about your writing…"
          rows={1}
          disabled={sending}
        />
        <div className="chat-input-foot">
          <span className={`chat-wordcount${overWordLimit ? ' over' : ''}`}>
            {wordCount}/{MAX_CHAT_INPUT_WORDS} words
          </span>
          <button className="chat-send-btn" onClick={onSend} disabled={!ready} aria-label="Send message" title="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
        </div>
      </div>
    </>
  )
}
