'use client'

import type { PlanningBox } from '@/types/database'
import { useEffect, useState, useCallback, useRef } from 'react'
import { ConfirmModal } from '@/components/ui/Modal'
import { renderMarkdown } from '@/lib/markdown'

export const MAX_PLAN_BOXES = 10

// ─── PlanBox ──────────────────────────────────────────────────────────────────
// Markdown planning note. Click to edit, click outside to render.
// Autosaves on change (debounced) and on blur. Auto-expands as the user types.
export default function PlanBox({ box, index, total, canEdit, onSave, onDelete, onAddAfter, onRegisterFlush }: {
  box: PlanningBox
  index: number
  total: number
  canEdit: boolean
  onSave: (id: string, md: string) => void
  onDelete: (id: string) => void
  onAddAfter: () => void
  onRegisterFlush: (flush: () => void) => () => void
}) {
  const [editing, setEditing] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [draft, setDraft] = useState(box.content_md || '')
  const [confirmDel, setConfirmDel] = useState(false)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const saveTimer = useRef<number | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  // Save now rather than after the debounce when the page is hidden or
  // closing, or when this box unmounts (navigating elsewhere in the app,
  // switching to the Write tab), so the last edit isn't lost.
  useEffect(() => {
    const flush = () => {
      if (!saveTimer.current) return
      clearTimeout(saveTimer.current)
      saveTimer.current = null
      onSave(box.id, draftRef.current)
    }
    const unregister = onRegisterFlush(flush)
    return () => { unregister(); flush() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.id])

  // Mirror external content updates (e.g. realtime from another user) when not editing
  useEffect(() => {
    if (!editing) setDraft(box.content_md || '')
  }, [box.content_md, editing])

  const autoResize = useCallback(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = ta.scrollHeight + 'px'
  }, [])

  useEffect(() => {
    if (editing) {
      // Focus + size after mount so scrollHeight is accurate
      requestAnimationFrame(() => {
        const ta = taRef.current
        if (!ta) return
        ta.focus()
        // Place cursor at end
        const len = ta.value.length
        ta.setSelectionRange(len, len)
        autoResize()
      })
    }
  }, [editing, autoResize])

  function enterEdit() {
    if (!canEdit || collapsed || editing) return
    setDraft(box.content_md || '')
    setEditing(true)
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value
    setDraft(next)
    autoResize()
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      onSave(box.id, next)
      saveTimer.current = null
    }, 1200)
  }

  function handleBlur() {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    if (draft !== (box.content_md || '')) onSave(box.id, draft)
    setEditing(false)
  }

  function applyFormat(type: 'bold' | 'italic') {
    const ta = taRef.current
    if (!ta) return
    const wrap = type === 'bold' ? '**' : '*'
    const start = ta.selectionStart ?? 0
    const end = ta.selectionEnd ?? 0
    const selected = draft.substring(start, end)
    if (!selected) { ta.focus(); return }
    const next = draft.substring(0, start) + wrap + selected + wrap + draft.substring(end)
    setDraft(next)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { onSave(box.id, next); saveTimer.current = null }, 1200)
    requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(start + wrap.length, end + wrap.length)
    })
  }

  const isEmpty = !((box.content_md || '').trim())

  return (
    <div className={`ws-plan-group${collapsed ? ' collapsed' : ''}${editing ? ' editing' : ''}`}>
      <div
        className={`ws-plan-box${editing ? ' editing' : ''}${isEmpty && !editing ? ' empty' : ''}`}
        onClick={(e) => {
          const t = e.target as HTMLElement
          if (t.closest('.ws-plan-box-bar') || t.closest('.ws-plan-expand')) return
          if (collapsed) return
          enterEdit()
        }}
      >
        {/* Corner label */}
        <div className="ws-plan-label">
          <span>{String(index + 1).padStart(2, '0')}</span>
        </div>

        {/* Top-right button bar */}
        {canEdit && (
          <div className="ws-plan-box-bar">
            <div className="ws-bb-group">
              <button
                className="ws-bb-btn ws-plan-fmt-btn"
                onMouseDown={(e) => { e.preventDefault(); if (editing) applyFormat('bold') }}
                title="Bold"
              >
                <span style={{ fontWeight: 700, fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>B</span>
              </button>
              <button
                className="ws-bb-btn ws-plan-fmt-btn"
                onMouseDown={(e) => { e.preventDefault(); if (editing) applyFormat('italic') }}
                title="Italic"
              >
                <span style={{ fontStyle: 'italic', fontSize: 13, fontFamily: 'Manrope, sans-serif', lineHeight: 1 }}>i</span>
              </button>
              <div className="ws-bb-sep" />
              <button
                className="ws-bb-btn danger"
                onClick={(e) => { e.stopPropagation(); setConfirmDel(true) }}
                title={total <= 1 ? 'Clear plan' : 'Delete plan'}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
              </button>
            </div>
          </div>
        )}

        {/* Content */}
        {collapsed ? (
          <div className="ws-plan-view ws-plan-collapsed-view">
            {(box.content_md || '').split('\n').find(l => l.trim()) || <span style={{ opacity: 0.4, fontStyle: 'italic' }}>Empty plan</span>}
          </div>
        ) : editing ? (
          <textarea
            ref={taRef}
            className="ws-plan-ta"
            value={draft}
            placeholder="Draft the plan…"
            rows={1}
            onChange={handleChange}
            onBlur={handleBlur}
            spellCheck={false}
          />
        ) : isEmpty ? (
          <div className="ws-plan-view ws-plan-empty" data-ph={canEdit ? 'Click to start planning…' : 'No plan yet'} />
        ) : (
          <div
            className="ws-plan-view ws-plan-md ws-remark-md"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(box.content_md) }}
          />
        )}
      </div>

      {/* Action row */}
      <div className="ws-plan-act-row">
        {!collapsed && canEdit && total < MAX_PLAN_BOXES && (
          <button className="ws-plan-act-btn" onClick={(e) => { e.stopPropagation(); onAddAfter() }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            New box
          </button>
        )}
        <button
          className="ws-plan-act-btn ws-plan-expand"
          onClick={(e) => { e.stopPropagation(); setCollapsed(c => !c) }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ transform: collapsed ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}><polyline points="18 15 12 9 6 15"/></svg>
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>

      <ConfirmModal
        open={confirmDel}
        title={total <= 1 ? 'Clear this plan?' : 'Delete this plan?'}
        message="This cannot be undone."
        danger
        onConfirm={() => { setConfirmDel(false); onDelete(box.id) }}
        onClose={() => setConfirmDel(false)}
      />
    </div>
  )
}
