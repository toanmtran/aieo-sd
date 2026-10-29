'use client'

import { useMemo } from 'react'
import TagFilter from '@/components/ui/TagFilter'
import { SortToggle } from '@/components/ui/Segmented'
import VocabShuffle from '@/components/vocab/VocabShuffle'
import VocabFlashcards from '@/components/vocab/VocabFlashcards'
import { ItemDate, SORT_OPTIONS, byTime, type SortBy } from '@/components/dashboard/sort'
import type { DashboardVocab } from '@/lib/my-data'
import { searchVocabTags } from '@/lib/tag-search'

// How the vocabulary list is shown. Kept by the page, so it survives
// switching tabs.
export interface VocabView {
  /** Only entries with every one of these tags. */
  tags: string[]
  /** Entries that are on first, the rest under an "Inactive" divider. */
  learning: boolean
  /** Practising the entries that are on, instead of the list. */
  practice: 'shuffle' | 'flashcards' | null
}

export const INITIAL_VOCAB_VIEW: VocabView = { tags: [], learning: false, practice: null }

// Vocabulary: every entry saved in any workspace, filtered by tag, with
// switches to turn each on or off, and shuffle or flashcard practice.
export default function VocabTab({ items, view, onView, sortBy, onSort, onToggle, onRemove }: {
  items: DashboardVocab[]
  view: VocabView
  onView: (v: VocabView) => void
  sortBy: SortBy
  onSort: (v: SortBy) => void
  onToggle: (item: DashboardVocab) => void
  onRemove: (item: DashboardVocab) => void
}) {
  const filteredVocab = useMemo(() => {
    let list = byTime(items, sortBy)
    if (view.tags.length > 0) {
      list = list.filter(item => view.tags.every(tag => item.tags?.some(t => t.name === tag)))
    }
    if (view.learning) {
      return [...list.filter(i => i.enabled !== false), ...list.filter(i => i.enabled === false)]
    }
    return list
  }, [items, view.tags, view.learning, sortBy])
  const practiced = useMemo(() => filteredVocab.filter(i => i.enabled !== false), [filteredVocab])
  const setPractice = (practice: VocabView['practice']) => onView({ ...view, practice })

  return (
    <div style={{ position: 'relative', marginTop: -12, ...(view.practice ? { height: 'max(420px, calc(100dvh - 228px))', overflow: 'hidden' } : {}) }}>
      {view.practice === 'shuffle' && practiced.length > 0 && (
        <VocabShuffle items={practiced} onExit={() => setPractice(null)} />
      )}
      {view.practice === 'flashcards' && practiced.length > 0 && (
        <VocabFlashcards items={practiced} onExit={() => setPractice(null)} />
      )}
      {items.length === 0 ? (
        <div className="empty-state">
          <div className="w-14 h-14 rounded-xl bg-golden-yellow border-2 border-black shadow-nb-sm flex items-center justify-center mx-auto mb-4">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
            </svg>
          </div>
          <p className="text-sm font-bold mb-2">No vocabulary saved yet.</p>
          <p className="text-xs font-medium text-dark-gray max-w-xs mx-auto leading-relaxed">
            Select text in any workspace and click <strong className="bg-bright-yellow border border-black rounded-sm px-1">Add to Vocab</strong> to build your vocabulary list.
          </p>
        </div>
      ) : (
        <div style={{ display: view.practice ? 'none' : undefined, paddingBottom: 60 }}>
          {/* Controls row */}
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2.5">
            <div className="text-[15px] font-bold text-black">
              {filteredVocab.length} {filteredVocab.length === 1 ? 'entry' : 'entries'}
              {view.tags.length > 0 || view.learning ? ` (filtered from ${items.length})` : ' across all workspaces'}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <SortToggle value={sortBy} options={SORT_OPTIONS} onChange={onSort} />
              {/* Learning mode toggle */}
              <button
                onClick={() => onView({ ...view, learning: !view.learning })}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-2 border-black text-xs font-extrabold transition-all ${
                  view.learning ? 'bg-pink text-black' : 'bg-white text-black hover:bg-bright-yellow'
                }`}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2a10 10 0 1 0 10 10"/>
                  <path d="M12 6v6l4 2"/>
                </svg>
                Learning
              </button>
              {/* Shuffle button */}
              <button
                onClick={() => setPractice('shuffle')}
                disabled={practiced.length === 0}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-2 border-black text-xs font-extrabold bg-golden-yellow text-black shadow-nb-sm transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none disabled:opacity-40 disabled:cursor-not-allowed disabled:translate-x-0 disabled:translate-y-0 disabled:shadow-nb-sm"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="16 3 21 3 21 8"/>
                  <line x1="4" y1="20" x2="21" y2="3"/>
                  <polyline points="21 16 21 21 16 21"/>
                  <line x1="15" y1="15" x2="21" y2="21"/>
                </svg>
                Shuffle
              </button>
              {/* Flashcards button */}
              <button
                onClick={() => setPractice('flashcards')}
                disabled={practiced.length === 0}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-2 border-black text-xs font-extrabold bg-pink text-black shadow-nb-sm transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none disabled:opacity-40 disabled:cursor-not-allowed disabled:translate-x-0 disabled:translate-y-0 disabled:shadow-nb-sm"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="8" width="20" height="13" rx="2"/>
                  <path d="M6 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2"/>
                </svg>
                Flashcards
              </button>
            </div>
          </div>

          {/* Tag filter */}
          <div className="mb-5">
            <TagFilter
              selected={view.tags}
              search={searchVocabTags}
              placeholder="Filter by tag…"
              inputClassName="w-44"
              inputFirst
              onAdd={name => { if (!view.tags.includes(name)) onView({ ...view, tags: [...view.tags, name] }) }}
              onRemove={name => onView({ ...view, tags: view.tags.filter(t => t !== name) })}
            />
          </div>

          {/* Empty filtered state */}
          {filteredVocab.length === 0 && (
            <div className="text-center py-8 text-base font-bold text-black">
              No entries match the current filter.
            </div>
          )}

          {/* Item list */}
          <div className="flex flex-col gap-3.5">
            {filteredVocab.map((item, idx) => {
              const pi = item.example.indexOf(item.phrase)
              const before = pi >= 0 ? item.example.slice(0, pi) : item.example
              const hl = pi >= 0 ? item.phrase : ''
              const after = pi >= 0 ? item.example.slice(pi + item.phrase.length) : ''
              const isOff = item.enabled === false
              // In learning mode, show a divider between enabled and disabled sections
              const showDivider = view.learning && idx > 0
                && isOff
                && filteredVocab[idx - 1].enabled !== false
              return (
                <div key={item.id}>
                  {showDivider && (
                    <div className="flex items-center gap-3 mb-3.5">
                      <div className="flex-1 h-0.5 bg-black" />
                      <span className="text-[11px] font-extrabold uppercase tracking-[1px] text-black">Inactive</span>
                      <div className="flex-1 h-0.5 bg-black" />
                    </div>
                  )}
                  <div className={`bg-white border-2 border-black rounded-xl shadow-nb p-4 ${isOff ? 'opacity-50' : ''}`}>
                    {/* Phrase + all right-side items */}
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <div className="text-lg font-extrabold text-black leading-snug">{item.phrase}</div>
                      <div className="vocab-actions flex items-center gap-2 shrink-0 flex-wrap justify-end">
                        {item.tags && item.tags.map((tag: { id: string; name: string }) => (
                          <span key={tag.id} className="text-xs px-2 py-0.5 rounded-md border-2 border-black bg-teal text-white font-extrabold whitespace-nowrap">
                            {tag.name}
                          </span>
                        ))}
                        {item.projectId && (
                          <a href={`/write/${item.projectId}`} className="text-xs px-2 py-0.5 rounded-md border-2 border-black bg-white text-black font-extrabold no-underline hover:bg-bright-yellow transition-colors">
                            {item.projectTitle || 'Workspace'} ↗
                          </a>
                        )}
                        <ItemDate item={item} sortBy={sortBy} className="text-xs font-bold" />
                        <button
                          type="button"
                          onClick={() => onToggle(item)}
                          title={isOff ? 'Enable phrase' : 'Disable phrase'}
                          className={`w-9 h-5 rounded-full border-2 border-black p-0.5 flex items-center shrink-0 transition-all ${isOff ? 'bg-gray justify-start' : 'bg-teal justify-end'}`}
                        >
                          <div className="w-3 h-3 rounded-full bg-black" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(item)}
                          title="Remove"
                          className="shrink-0 w-7 h-7 rounded-lg bg-white border-2 border-black flex items-center justify-center cursor-pointer text-red hover:bg-red hover:text-white transition-colors"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                        </button>
                      </div>
                    </div>
                    {item.example && (
                      <div className={`text-base leading-relaxed italic text-dark-gray border-l-[3px] border-teal pl-3 ${item.note ? 'mb-2.5' : ''}`}>
                        <span className="text-[10px] not-italic font-extrabold uppercase tracking-[1.5px] text-dark-gray block mb-1">E.g.</span>
                        {before}
                        {hl && <mark className="bg-bright-yellow text-black rounded-sm px-1 not-italic font-bold">{hl}</mark>}
                        {after}
                      </div>
                    )}
                    {item.note && (
                      <div className="text-base text-dark-gray leading-relaxed mt-1">
                        {item.note}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
