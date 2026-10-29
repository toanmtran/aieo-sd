import type { ReactNode } from 'react'

const FRAME = {
  sm: 'flex border-2 border-black rounded-md overflow-hidden',
  md: 'inline-flex border-2 border-black rounded-lg overflow-hidden shadow-nb-sm',
}
const SEGMENT = {
  sm: 'px-2.5 py-1 text-xs font-extrabold',
  md: 'px-4 py-2 text-xs font-extrabold uppercase tracking-wide',
}
const ON = { sm: 'bg-lavender text-black', md: 'bg-pink text-black' }

// Joined buttons, one of them chosen: a sort order, a filter, an audience.
// Small for sorting a list; medium for what a page shows.
export default function Segmented<T extends string>({ label, value, options, onChange, size = 'sm', kind = 'radio' }: {
  /** Read out for the group. */
  label: string
  value: T | undefined
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  /** Tabs when the choice swaps what's shown below; radios otherwise. */
  kind?: 'radio' | 'tab'
}) {
  return (
    <div className={FRAME[size]} role={kind === 'tab' ? 'tablist' : 'radiogroup'} aria-label={label}>
      {options.map(o => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role={kind}
            {...(kind === 'tab' ? { 'aria-selected': on } : { 'aria-checked': on })}
            onClick={() => onChange(o.value)}
            className={`${SEGMENT[size]} border-l-2 border-black first:border-l-0 transition-colors ${
              on ? ON[size] : 'bg-white text-black hover:bg-bright-yellow'
            }`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A small Segmented with a "Sort" label beside it (on wider screens). */
export function SortToggle<T extends string>({ value, options, onChange }: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="hidden sm:inline text-xs font-extrabold uppercase tracking-wide text-dim" aria-hidden>Sort</span>
      <Segmented label="Sort by" value={value} options={options} onChange={onChange} />
    </div>
  )
}
