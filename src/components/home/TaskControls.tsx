'use client'

import TagFilter from '@/components/ui/TagFilter'
import { searchTaskTags } from '@/lib/tag-search'
import { PAGE_SIZE_OPTIONS, type PageSize, type TypeFilter, type ViewMode } from '@/lib/home-tasks'

// Above the homepage's tasks: tags to filter by, the task type, how many
// per page, and grid or list. Resting the pointer on a type or size calls
// onPrefetch, so its page can load before the click.
export default function TaskControls({ tags, onAddTag, onRemoveTag, type, onType, pageSize, onPageSize, view, onView, onPrefetch }: {
  tags: string[]
  onAddTag: (name: string) => void
  onRemoveTag: (name: string) => void
  type: TypeFilter
  onType: (type: TypeFilter) => void
  pageSize: PageSize
  onPageSize: (size: PageSize) => void
  view: ViewMode
  onView: (view: ViewMode) => void
  onPrefetch: (type: TypeFilter, size: PageSize) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-0 sm:mb-5">
      {/* Tag filter input */}
      <div className="w-full sm:flex-1 sm:min-w-0">
        <TagFilter
          selected={tags}
          onAdd={onAddTag}
          onRemove={onRemoveTag}
          search={searchTaskTags}
          placeholder="Tags: line graph, law, …"
        />
      </div>

      {/* Type filter split button */}
      <div className="flex items-center rounded-lg border-2 border-black overflow-hidden shadow-nb-sm shrink-0">
        {(['all', 'task1', 'task2'] as TypeFilter[]).map((t, i) => (
          <button
            key={t}
            onClick={() => onType(t)}
            onPointerEnter={() => onPrefetch(t, pageSize)}
            onFocus={() => onPrefetch(t, pageSize)}
            className={`px-3 h-9 text-xs font-extrabold uppercase tracking-wide transition-colors ${i > 0 ? 'border-l-2 border-black' : ''} ${type === t ? 'bg-pink text-black' : 'bg-white text-black hover:bg-bright-yellow'}`}
          >
            {t === 'all' ? 'All' : t === 'task1' ? 'Task 1' : 'Task 2'}
          </button>
        ))}
      </div>

      {/* Page size selector */}
      <div className="flex items-center rounded-lg border-2 border-black overflow-hidden shadow-nb-sm shrink-0">
        {PAGE_SIZE_OPTIONS.map((n, i) => (
          <button
            key={n}
            onClick={() => onPageSize(n)}
            onPointerEnter={() => onPrefetch(type, n)}
            onFocus={() => onPrefetch(type, n)}
            className={`px-2.5 h-9 text-xs font-extrabold transition-colors ${i > 0 ? 'border-l-2 border-black' : ''} ${pageSize === n ? 'bg-pink text-black' : 'bg-white text-black hover:bg-bright-yellow'}`}
          >
            {n}
          </button>
        ))}
      </div>

      {/* View mode toggle */}
      <div className="flex items-center rounded-lg border-2 border-black overflow-hidden shadow-nb-sm shrink-0">
        <button
          onClick={() => onView('grid')}
          title="Grid view"
          className={`w-9 h-9 flex items-center justify-center transition-colors ${view === 'grid' ? 'bg-pink text-black' : 'bg-white text-black hover:bg-bright-yellow'}`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
            <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
          </svg>
        </button>
        <button
          onClick={() => onView('list')}
          title="List view"
          className={`w-9 h-9 flex items-center justify-center border-l-2 border-black transition-colors ${view === 'list' ? 'bg-pink text-black' : 'bg-white text-black hover:bg-bright-yellow'}`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
          </svg>
        </button>
      </div>
    </div>
  )
}
