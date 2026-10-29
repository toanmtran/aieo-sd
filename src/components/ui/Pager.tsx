const button = (enabled: boolean) =>
  `w-10 h-10 flex items-center justify-center rounded-lg border-2 border-black transition-all ${
    enabled
      ? 'bg-white text-black shadow-nb-sm hover:bg-bright-yellow hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none'
      : 'bg-gray text-dim/40 cursor-not-allowed'
  }`

// Previous and next buttons around "page / pages". Pages count from 1.
// `onPrefetch` runs while the pointer rests on a button, so the page it
// leads to can start loading before the click.
export default function Pager({ page, pageCount, onPage, onPrefetch, className = 'flex items-center gap-4' }: {
  page: number
  pageCount: number
  onPage: (page: number) => void
  onPrefetch?: (page: number) => void
  className?: string
}) {
  const hasPrev = page > 1
  const hasNext = page < pageCount
  return (
    <div className={className}>
      <button
        type="button"
        aria-label="Previous page"
        onClick={() => onPage(page - 1)}
        onPointerEnter={hasPrev && onPrefetch ? () => onPrefetch(page - 1) : undefined}
        disabled={!hasPrev}
        className={button(hasPrev)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <span className="text-sm font-extrabold text-black tabular-nums">{page} / {pageCount}</span>
      <button
        type="button"
        aria-label="Next page"
        onClick={() => onPage(page + 1)}
        onPointerEnter={hasNext && onPrefetch ? () => onPrefetch(page + 1) : undefined}
        disabled={!hasNext}
        className={button(hasNext)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>
  )
}
