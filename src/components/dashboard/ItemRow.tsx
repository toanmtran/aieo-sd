import Link from 'next/link'
import type { ReactNode } from 'react'

// One row in a dashboard list: the task type and a few details over the
// prompt, then the date it's sorted by, all linking to the workspace or
// task. Buttons for the row (contributors, delete) sit outside the link.
export function ItemRow({ href, type, details, prompt, date, extra, actions, dot }: {
  href: string
  type?: 'task1' | 'task2'
  /** After the type badge. */
  details?: ReactNode
  prompt?: string
  date: ReactNode
  /** Inside the link, after the date. */
  extra?: ReactNode
  actions?: ReactNode
  /** A red dot in the corner, with this as its tooltip. */
  dot?: string
}) {
  return (
    <div className="relative glass-card-flat p-3 sm:p-5 flex items-center gap-2 sm:gap-4 group">
      {dot && <span className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-red border-2 border-black" title={dot} />}
      <Link href={href} className="flex-1 min-w-0 flex items-center gap-2 sm:gap-4" style={{ textDecoration: 'none' }}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={`badge text-[10px] ${type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
              {type === 'task1' ? 'Task 1' : 'Task 2'}
            </span>
            {details}
          </div>
          <p className="text-base text-dark-gray line-clamp-1">{prompt}</p>
        </div>
        {date}
        {extra}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-black transition-colors shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
      </Link>
      {actions}
    </div>
  )
}

// A square button beside a row.
export function RowButton({ title, onClick, danger = false, children }: {
  title: string
  onClick: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={e => { e.preventDefault(); onClick() }}
      title={title}
      aria-label={title}
      className={`shrink-0 w-[30px] h-[30px] rounded-lg bg-white border-2 border-black flex items-center justify-center cursor-pointer transition-colors ${
        danger ? 'text-red hover:bg-red hover:text-white' : 'text-black hover:bg-bright-yellow'
      }`}
    >
      {children}
    </button>
  )
}

export const TrashIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
)

// Owner / Contributor, with how many items each has.
export function SubTabs<T extends string>({ value, onChange, tabs }: {
  value: T
  onChange: (v: T) => void
  tabs: { value: T; label: string }[]
}) {
  return (
    <div className="flex gap-2">
      {tabs.map(t => (
        <button
          key={t.value}
          type="button"
          onClick={() => onChange(t.value)}
          className={`px-3 py-1.5 rounded-md text-xs font-extrabold border-2 border-black transition-all ${
            value === t.value ? 'bg-lavender text-black' : 'bg-white text-black hover:bg-bright-yellow'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
