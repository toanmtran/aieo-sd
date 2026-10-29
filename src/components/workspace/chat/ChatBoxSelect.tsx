'use client'

import { useState } from 'react'

// Above the chat's conversation list: which writing box it's for (a
// dropdown of the workspace's boxes), and "New" to start a conversation on
// that box.
export default function ChatBoxSelect({ boxes, selectedBoxId, onSelect, onNew }: {
  boxes: { id: string; title: string }[]
  selectedBoxId: string | null
  onSelect: (boxId: string) => void
  onNew: () => void
}) {
  const [open, setOpen] = useState(false)
  const index = boxes.findIndex((b) => b.id === selectedBoxId)
  const selected = index >= 0 ? boxes[index] : null

  return (
    <div className="chat-select-wrap">
      <label className="chat-select-label">Writing box</label>
      <div className="chat-select-row">
        <div className="chat-select-field">
          <button type="button" className="chat-select-btn" onClick={() => setOpen((o) => !o)}>
            <span className="chat-select-text">
              {selected ? selected.title.trim() || `Box ${index + 1}` : 'Select a box'}
            </span>
            <svg
              width="13" height="13" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transform: open ? 'rotate(180deg)' : undefined }}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
          {open && (
            <>
              <div className="chat-drop-overlay" onClick={() => setOpen(false)} />
              <div className="chat-drop-panel nb-scroll">
                {boxes.map((b, i) => (
                  <button
                    key={b.id}
                    className={`chat-drop-item${b.id === selectedBoxId ? ' active' : ''}`}
                    onClick={() => {
                      onSelect(b.id)
                      setOpen(false)
                    }}
                  >
                    {b.title.trim() || `Box ${i + 1}`}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button
          className="chat-new-btn"
          onClick={onNew}
          disabled={!selectedBoxId}
          title="New conversation"
          aria-label="New conversation"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          New
        </button>
      </div>
    </div>
  )
}
