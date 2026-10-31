'use client'

import { useState, useMemo, useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { VocabItem } from '@/types/database'
import VocabTagInput from '@/components/ui/VocabTagInput'
import type { VocabTagValue } from '@/types/tags'

type ContextMode = 'minimal' | 'up' | 'down' | 'both' | 'custom'

interface Props {
  phrase: string
  blockText: string        // empty string when editing existing item
  existingItem?: VocabItem
  onSave: (phrase: string, example: string, note: string, tags: VocabTagValue[], enabled: boolean) => Promise<void>
  onDiscard: () => void
}

function parseSentences(blockText: string): Array<{ text: string; start: number; end: number }> {
  const result: Array<{ text: string; start: number; end: number }> = []
  const re = /([.!?]+)\s+(?=[A-Z"'])/g
  let match
  let prev = 0
  while ((match = re.exec(blockText)) !== null) {
    const sentEnd = match.index + match[1].length
    const sentText = blockText.slice(prev, sentEnd)
    if (sentText.trim()) result.push({ text: sentText.trim(), start: prev, end: sentEnd })
    prev = match.index + match[0].length
  }
  if (prev < blockText.length) {
    const lastSent = blockText.slice(prev).trim()
    if (lastSent) result.push({ text: lastSent, start: prev, end: blockText.length })
  }
  return result
}

function computeExample(
  blockText: string,
  phrase: string,
  sentences: Array<{ text: string; start: number; end: number }>,
  mode: ContextMode
): { text: string; phraseStart: number; phraseEnd: number } {
  const phrasePos = blockText.indexOf(phrase)
  if (phrasePos === -1) return { text: phrase, phraseStart: 0, phraseEnd: phrase.length }
  const phraseEnd = phrasePos + phrase.length

  const baseIndices: number[] = []
  sentences.forEach((s, i) => {
    if (s.start < phraseEnd && s.end > phrasePos) baseIndices.push(i)
  })
  if (baseIndices.length === 0) return { text: phrase, phraseStart: 0, phraseEnd: phrase.length }

  let startIdx = baseIndices[0]
  let endIdx = baseIndices[baseIndices.length - 1]
  if ((mode === 'up' || mode === 'both') && startIdx > 0) startIdx--
  if ((mode === 'down' || mode === 'both') && endIdx < sentences.length - 1) endIdx++

  const exStart = sentences[startIdx].start
  const exEnd = sentences[endIdx].end
  const exampleText = blockText.slice(exStart, exEnd).trim()
  const relStart = phrasePos - exStart
  const relEnd = relStart + phrase.length
  return {
    text: exampleText,
    phraseStart: Math.max(0, relStart),
    phraseEnd: Math.min(exampleText.length, relEnd),
  }
}

const highlightStyle: React.CSSProperties = { background: 'var(--color-bright-yellow)', color: 'var(--color-black)', borderRadius: 3, padding: '0 2px', fontStyle: 'normal', fontWeight: 700 }

function HighlightedText({ text, start, end }: { text: string; start: number; end: number }) {
  if (start >= end) return <>{text}</>
  return (
    <>
      {text.slice(0, start)}
      <mark style={highlightStyle}>
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </>
  )
}

/** Highlight ALL case-insensitive occurrences of `phrase` within `text` */
function HighlightedTextAll({ text, phrase }: { text: string; phrase: string }) {
  if (!phrase) return <>{text}</>
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(${escaped})`, 'gi')
  const parts = text.split(re)
  if (parts.length === 1) return <>{text}</>
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1
          ? <mark key={i} style={highlightStyle}>{part}</mark>
          : <span key={i}>{part}</span>
      )}
    </>
  )
}

// Auto-expanding textarea ref callback
function autoHeight(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}

const DEFAULT_TAGS: VocabTagValue[] = [{ name: 'general' }]

export default function VocabModal({ phrase, blockText, existingItem, onSave, onDiscard }: Props) {
  const isEditMode = !!existingItem
  const [mode, setMode] = useState<ContextMode>('minimal')
  const [customExample, setCustomExample] = useState('')
  const [note, setNote] = useState(existingItem?.note ?? '')
  const [editableExample, setEditableExample] = useState(existingItem?.example ?? '')
  const [tags, setTags] = useState<VocabTagValue[]>(
    existingItem?.tags && existingItem.tags.length > 0
      ? existingItem.tags
      : DEFAULT_TAGS
  )
  const [enabled, setEnabled] = useState(existingItem?.enabled ?? true)
  const [saving, setSaving] = useState(false)
  // Portal to <body> so the modal escapes the workspace's fixed-position
  // stacking context (otherwise the top nav bar paints over it).
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])

  const sentences = useMemo(() => parseSentences(blockText), [blockText])
  const derivedExample = useMemo(
    () => computeExample(blockText, phrase, sentences, mode),
    [blockText, phrase, sentences, mode]
  )

  function handleTagsChange(newTags: VocabTagValue[]) {
    setTags(newTags.length > 0 ? newTags : DEFAULT_TAGS)
  }

  const customWordCount = useMemo(() => {
    const trimmed = customExample.trim()
    if (!trimmed) return 0
    return trimmed.split(/\s+/).length
  }, [customExample])

  async function handleSave() {
    setSaving(true)
    try {
      const exampleToSave = isEditMode
        ? editableExample
        : mode === 'custom'
          ? customExample.trim()
          : derivedExample.text
      const finalTags = tags.length > 0 ? tags : DEFAULT_TAGS
      await onSave(phrase, exampleToSave, note, finalTags, enabled)
    } finally {
      setSaving(false)
    }
  }

  const contextOptions = [
    { key: 'minimal' as ContextMode, label: 'Minimal', desc: 'Just the containing sentence(s)' },
    { key: 'up' as ContextMode, label: '↑ + Previous', desc: 'Add the sentence before' },
    { key: 'down' as ContextMode, label: '↓ + Next', desc: 'Add the sentence after' },
    { key: 'both' as ContextMode, label: '↕ Both', desc: 'Add both surrounding sentences' },
    { key: 'custom' as ContextMode, label: '✎ Custom', desc: 'Write your own example (max 100 words)' },
  ]

  const labelStyle: React.CSSProperties = {
    fontSize: 11, fontWeight: 800, letterSpacing: '2.5px',
    textTransform: 'uppercase', color: 'var(--color-black)', marginBottom: 6,
  }

  const textareaStyle: React.CSSProperties = {
    width: '100%', background: 'var(--color-white)',
    border: '2px solid var(--color-black)', borderRadius: 10,
    color: 'var(--color-black)', fontSize: 14, lineHeight: 1.65,
    padding: '9px 13px', outline: 'none', resize: 'none', overflow: 'hidden',
    fontFamily: 'Manrope, sans-serif', transition: 'box-shadow 0.15s',
    display: 'block', boxSizing: 'border-box',
  }

  const previewBoxStyle: React.CSSProperties = {
    padding: '9px 13px',
    background: 'var(--color-off-white)',
    border: '2px solid var(--color-black)',
    borderRadius: 10, fontSize: 14, lineHeight: 1.7,
    color: 'var(--color-black)', fontStyle: 'italic',
  }

  if (!mounted) return null

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1200,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.45)',
        padding: '0 16px',
        animation: 'fadeIn 0.2s ease both',
      }}
      onClick={e => { if (e.target === e.currentTarget) onDiscard() }}
    >
      <div style={{
        width: '100%', maxWidth: 560,
        background: 'var(--color-white)',
        border: '2px solid var(--color-black)',
        borderRadius: 18,
        boxShadow: 'var(--nb-shadow-lg)',
        overflow: 'hidden',
        maxHeight: '88vh',
        display: 'flex', flexDirection: 'column',
      }}>
        {/* Header */}
        <div style={{
          padding: '14px 20px 12px',
          flexShrink: 0,
          borderBottom: '2px solid var(--color-black)',
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          <div style={{
            width: 34, height: 34, borderRadius: 9,
            background: 'var(--color-bright-yellow)',
            border: '2px solid var(--color-black)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
            </svg>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-black)', letterSpacing: 0.3 }}>
              {isEditMode ? 'Edit Vocabulary Entry' : 'Add to Vocabulary'}
            </div>
            <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--dim)', marginTop: 1 }}>
              {isEditMode ? 'Update the example or note' : 'Save phrase with context from your text'}
            </div>
          </div>
          <button
            onClick={onDiscard}
            style={{ background: 'var(--color-white)', border: '2px solid var(--color-black)', color: 'var(--color-black)', cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s', flexShrink: 0 }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 20px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>

          {/* Phrase */}
          <div>
            <div style={labelStyle}>Phrase</div>
            <div style={{
              padding: '9px 14px',
              background: 'var(--color-golden-yellow)',
              border: '2px solid var(--color-black)',
              borderRadius: 10,
              fontSize: 15, fontWeight: 800,
              color: 'var(--color-black)', letterSpacing: 0.4,
              lineHeight: 1.5,
            }}>
              {phrase}
            </div>
          </div>

          {/* Context mode (new items only) */}
          {!isEditMode && (
            <div>
              <div style={{ ...labelStyle, marginBottom: 6 }}>Example Context</div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
                {contextOptions.map(opt => (
                  <button
                    key={opt.key}
                    onClick={() => setMode(opt.key)}
                    title={opt.desc}
                    style={{
                      padding: '5px 11px', borderRadius: 7,
                      border: '2px solid var(--color-black)',
                      background: mode === opt.key ? 'var(--color-pink)' : 'var(--color-white)',
                      color: 'var(--color-black)',
                      fontSize: 12, fontWeight: 800, cursor: 'pointer',
                      fontFamily: 'Manrope, sans-serif', transition: 'background 0.15s',
                      letterSpacing: '0.3px',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {mode === 'custom' ? (
                <div>
                  <textarea
                    value={customExample}
                    rows={3}
                    onChange={e => {
                      const words = e.target.value.trim().split(/\s+/)
                      if (e.target.value.trim() === '' || words.length <= 100) {
                        setCustomExample(e.target.value)
                      }
                      autoHeight(e.target)
                    }}
                    ref={autoHeight}
                    placeholder="Paste or type your own example sentence…"
                    style={{ ...textareaStyle, fontStyle: 'italic' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                    <span style={{
                      fontSize: 11, fontWeight: 800, letterSpacing: '0.5px',
                      color: customWordCount >= 100 ? 'var(--color-red)' : 'var(--dim)',
                      transition: 'color 0.2s',
                    }}>
                      {customWordCount} / 100 words
                    </span>
                  </div>
                  {customExample.trim() && (
                    <div style={{ ...previewBoxStyle, marginTop: 6 }}>
                      <span style={{ fontSize: 10, color: 'var(--color-black)', fontStyle: 'normal', display: 'block', marginBottom: 4, letterSpacing: '1px', fontWeight: 800 }}>PREVIEW</span>
                      <HighlightedTextAll text={customExample.trim()} phrase={phrase} />
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ ...previewBoxStyle, maxHeight: 120, overflowY: 'auto' }}>
                  <span style={{ fontSize: 10, color: 'var(--color-black)', fontStyle: 'normal', display: 'block', marginBottom: 4, letterSpacing: '1px', fontWeight: 800 }}>E.G.,</span>
                  <HighlightedText
                    text={derivedExample.text}
                    start={derivedExample.phraseStart}
                    end={derivedExample.phraseEnd}
                  />
                </div>
              )}
            </div>
          )}

          {/* Editable example (edit mode only) */}
          {isEditMode && (
            <div>
              <div style={labelStyle}>Example</div>
              <textarea
                value={editableExample}
                rows={1}
                onChange={e => {
                  setEditableExample(e.target.value)
                  autoHeight(e.target)
                }}
                ref={autoHeight}
                style={{ ...textareaStyle, fontStyle: 'italic' }}
              />
            </div>
          )}

          {/* Note */}
          <div>
            <div style={labelStyle}>
              Definition / Note <span style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>(optional)</span>
            </div>
            <textarea
              value={note}
              rows={1}
              onChange={e => {
                setNote(e.target.value)
                autoHeight(e.target)
              }}
              ref={autoHeight}
              placeholder="Add a definition, translation, or note…"
              style={textareaStyle}
            />
          </div>

          {/* Tags */}
          <div>
            <div style={labelStyle}>Tags</div>
            <VocabTagInput
              value={tags}
              onChange={handleTagsChange}
              maxTags={5}
              placeholder="Add a tag…"
            />
          </div>

          {/* Enabled toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-black)' }}>Active</div>
              <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--dim)', marginTop: 1 }}>
                Inactive phrases are greyed out and excluded from shuffle
              </div>
            </div>
            <button
              type="button"
              onClick={() => setEnabled(v => !v)}
              style={{
                width: 46, height: 26, borderRadius: 13, padding: 1,
                background: enabled ? 'var(--color-teal)' : 'var(--color-gray)',
                border: '2px solid var(--color-black)',
                cursor: 'pointer', transition: 'background 0.2s', flexShrink: 0,
                display: 'flex', alignItems: 'center',
                justifyContent: enabled ? 'flex-end' : 'flex-start',
              }}
              aria-label={enabled ? 'Disable phrase' : 'Enable phrase'}
            >
              <div style={{
                width: 20, height: 20, borderRadius: 10,
                background: 'var(--color-white)',
                border: '2px solid var(--color-black)',
                transition: 'all 0.2s',
              }} />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div style={{
          padding: '12px 20px',
          borderTop: '2px solid var(--color-black)',
          display: 'flex', justifyContent: 'flex-end', gap: 10,
          flexShrink: 0,
        }}>
          <button
            onClick={onDiscard}
            style={{
              padding: '8px 20px', borderRadius: 10,
              border: '2px solid var(--color-black)',
              background: 'var(--color-white)', color: 'var(--color-black)',
              fontSize: 13, fontWeight: 800, cursor: 'pointer',
              fontFamily: 'Manrope, sans-serif', transition: 'background 0.15s',
            }}
          >
            Discard
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            style={{
              padding: '8px 26px', borderRadius: 10, border: '2px solid var(--color-black)',
              background: saving ? 'var(--color-gray)' : 'var(--color-pink)',
              color: 'var(--color-black)', fontSize: 13, fontWeight: 800,
              cursor: saving ? 'wait' : 'pointer',
              fontFamily: 'Manrope, sans-serif', transition: 'background 0.15s',
              boxShadow: saving ? 'none' : 'var(--nb-shadow-sm)',
            }}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
