'use client'

import type { VocabItem } from '@/types/database'

// The workspace's Vocab tab: the phrases saved from this workspace, each
// with its example (the phrase highlighted), note and tags, and switches to
// turn it on or off for practice, edit it or remove it.
export default function VocabPanel({ items, onToggle, onEdit, onRemove }: {
  items: VocabItem[]
  onToggle: (item: VocabItem) => void
  onEdit: (item: VocabItem) => void
  onRemove: (item: VocabItem) => void
}) {
  return (
    <div style={{ padding: '20px 20px 60px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 22 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: '2.5px', textTransform: 'uppercase', color: 'var(--color-black)' }}>Vocabulary</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--dim)', marginTop: 3 }}>
            {items.length} {items.length === 1 ? 'term' : 'terms'} saved in this workspace
          </div>
        </div>
      </div>
      {items.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 16px' }}>
          <div style={{ width: 54, height: 54, borderRadius: 14, background: 'var(--color-bright-yellow)', border: '2px solid var(--color-black)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
            </svg>
          </div>
          <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', lineHeight: 1.75, maxWidth: 220, margin: '0 auto' }}>
            Select text in your writing and click <strong style={{ color: 'var(--color-black)' }}>Add to Vocab</strong> to save phrases here.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map(item => {
            const pi = item.example.indexOf(item.phrase)
            const before = pi >= 0 ? item.example.slice(0, pi) : item.example
            const hl = pi >= 0 ? item.phrase : ''
            const after = pi >= 0 ? item.example.slice(pi + item.phrase.length) : ''
            const isOff = item.enabled === false
            return (
              <div key={item.id} style={{
                background: 'var(--color-white)',
                border: '2px solid var(--color-black)', borderRadius: 13, padding: '15px 17px',
                boxShadow: 'var(--nb-shadow-sm)',
                opacity: isOff ? 0.5 : 1, transition: 'opacity 0.2s',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 11 }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--color-black)', letterSpacing: 0.3, lineHeight: 1.4 }}>{item.phrase}</div>
                  <div className="vocab-actions" style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {item.tags && item.tags.map(tag => (
                      <span key={tag.id} style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: 'var(--color-teal)', border: '2px solid var(--color-black)', color: 'var(--color-white)', fontWeight: 800, letterSpacing: '0.3px', whiteSpace: 'nowrap' }}>
                        {tag.name}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => onToggle(item)}
                      title={isOff ? 'Enable phrase' : 'Disable phrase'}
                      style={{
                        width: 38, height: 22, borderRadius: 11, padding: 1,
                        background: isOff ? 'var(--color-gray)' : 'var(--color-teal)',
                        border: '2px solid var(--color-black)',
                        cursor: 'pointer', transition: 'background 0.2s', flexShrink: 0,
                        display: 'flex', alignItems: 'center',
                        justifyContent: isOff ? 'flex-start' : 'flex-end',
                      }}
                    >
                      <div style={{ width: 16, height: 16, borderRadius: 8, background: 'var(--color-white)', border: '2px solid var(--color-black)', transition: 'all 0.2s' }} />
                    </button>
                    <button
                      onClick={() => onEdit(item)}
                      style={{ fontSize: 11, padding: '5px 11px', borderRadius: 7, border: '2px solid var(--color-black)', background: 'var(--color-white)', color: 'var(--color-black)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', fontWeight: 800, transition: 'background 0.15s' }}>
                      Edit
                    </button>
                    <button
                      onClick={() => onRemove(item)}
                      style={{ fontSize: 11, padding: '5px 11px', borderRadius: 7, border: '2px solid var(--color-black)', background: 'var(--color-red)', color: 'var(--color-white)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', fontWeight: 800, transition: 'background 0.15s' }}>
                      Remove
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 17, lineHeight: 1.88, color: 'var(--text)', fontStyle: 'italic', borderLeft: '3px solid var(--color-black)', paddingLeft: 10, marginBottom: item.note ? 10 : 0 }}>
                  <span style={{ fontSize: 9, fontStyle: 'normal', color: 'var(--dim)', display: 'block', marginBottom: 4, letterSpacing: '1.5px', fontWeight: 800, textTransform: 'uppercase' }}>E.g.</span>
                  {before}
                  {hl && <mark style={{ background: 'var(--color-bright-yellow)', color: 'var(--color-black)', borderRadius: 2, padding: '0 2px', fontStyle: 'normal' }}>{hl}</mark>}
                  {after}
                </div>
                {item.note && (
                  <div style={{ fontSize: 17, color: 'var(--text)', lineHeight: 1.7, marginTop: 2, paddingLeft: 2 }}>
                    {item.note}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
