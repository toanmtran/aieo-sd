'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WritingBox } from '@/types/database'
import type { TrayOrderedItem } from '@/components/workspace/types'

// The workspace's Comment Tray tab: one box's comments, additions and
// deletions in the order they appear in its text, with a dropdown to pick
// the box. The highlighted item (one clicked in the box) is scrolled into
// view once each time it changes.
export default function CommentTrayPanel({ boxes, selectedBoxId, items, highlightId, onSelectBox, onOpenItem }: {
  boxes: WritingBox[]
  selectedBoxId: string | null
  items: TrayOrderedItem[]
  highlightId: string | null
  onSelectBox: (boxId: string) => void
  onOpenItem: (item: TrayOrderedItem) => void
}) {
  const [dropOpen, setDropOpen] = useState(false)
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const dropBtnRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Measure the select field whenever the dropdown opens, so the panel
  // (portalled out of the scrolling pane) lands under it.
  useEffect(() => {
    if (!dropOpen || !dropBtnRef.current) return
    const r = dropBtnRef.current.getBoundingClientRect()
    setDropPos({ top: r.bottom + 6, left: r.left, width: r.width })
  }, [dropOpen])

  // Scroll the highlighted item into view once per highlight, so refreshes of
  // the list don't keep pulling the reader back. The card may not be there on
  // the first try if the list hasn't caught up yet; try again next frame.
  const lastScrolledRef = useRef<string | null>(null)
  useEffect(() => {
    if (!highlightId || lastScrolledRef.current === highlightId) return
    const scroll = () => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-tray-id="${highlightId}"]`)
      if (!el) return false
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      lastScrolledRef.current = highlightId
      return true
    }
    if (!scroll()) requestAnimationFrame(scroll)
  }, [highlightId, items])

  const selectedIndex = boxes.findIndex(b => b.id === selectedBoxId)
  const selected = selectedIndex >= 0 ? boxes[selectedIndex] : null

  return (
    <div className="ws-tray-pane" style={{ padding: '18px 20px 60px', animation: 'fadeUp 0.5s cubic-bezier(0.25,1,0.5,1) both' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14, gap: 12 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: '2.5px', textTransform: 'uppercase', color: 'var(--color-black)' }}>Comment Tray</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--dim)', marginTop: 3 }}>
            {items.length === 0
              ? 'No comments, additions or deletions yet'
              : `${items.length} item${items.length === 1 ? '' : 's'} in reading order`}
          </div>
        </div>
      </div>

      {/* Writing-box dropdown (pre-selected to the last active box) */}
      <div className="ws-tray-select-wrap">
        <label className="ws-tray-select-label">Writing box</label>
        <div ref={dropBtnRef} className="ws-tray-select-field">
          <button className="ws-tray-select ws-tray-select-btn" onClick={() => setDropOpen(o => !o)}>
            {selected ? ((selected.title || '').trim() || `Box ${selectedIndex + 1}`) : 'Select box'}
          </button>
          <svg
            className="ws-tray-select-caret"
            width="14" height="14" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round"
            style={{ transform: dropOpen ? 'translateY(-50%) rotate(180deg)' : 'translateY(-50%)' }}
          >
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>
        {dropOpen && dropPos && createPortal(
          <>
            <div className="ws-tray-drop-overlay" onClick={() => setDropOpen(false)} />
            <div
              className="ws-tray-drop-panel nb-scroll"
              style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width }}
            >
              {boxes.map((b, i) => (
                <button
                  key={b.id}
                  className={`ws-tray-drop-item${b.id === selectedBoxId ? ' active' : ''}`}
                  onClick={() => { onSelectBox(b.id); setDropOpen(false) }}
                >
                  {(b.title || '').trim() || `Box ${i + 1}`}
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
      </div>

      <div ref={listRef} className="ws-tray-list">
        {items.length === 0 && (
          <div className="ws-tray-empty">
            <div className="ws-tray-empty-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 12h-6l-2 3h-4l-2-3H2"/>
                <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>
              </svg>
            </div>
            <p className="ws-tray-empty-text">
              Edits and comments appear here in the order they show up in the text.
            </p>
          </div>
        )}
        {items.map((it, idx) => {
          const verb = it.kind === 'comment' ? 'commented' : it.kind === 'add' ? 'added' : 'deleted'
          const quoteCls = it.kind === 'comment' ? 'ws-cm-quote' : it.kind === 'add' ? 'ws-cm-quote c-add' : 'ws-cm-quote c-del'
          return (
            <button
              key={it.id}
              type="button"
              data-tray-id={it.id}
              className={`ws-tray-card ws-cm-card${highlightId === it.id ? ' active' : ''}`}
              onClick={() => onOpenItem(it)}
            >
              <div className="ws-tray-card-head">
                <span className={`ws-tray-ord k-${it.kind}`}>{idx + 1}</span>
                <span className="ws-tray-meta">
                  <strong>{it.author}</strong> {verb} <span className="ws-tray-time">• {it.time}</span>
                </span>
              </div>
              <div className={quoteCls} title={it.quote}>
                &ldquo;{it.quote || (it.kind === 'del' ? 'deleted text' : 'empty')}&rdquo;
              </div>
              {it.kind === 'comment' && it.text && (
                <div className="ws-cm-text ws-tray-body">{it.text}</div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
