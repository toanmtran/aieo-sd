'use client'

import { useEffect, useState } from 'react'
import { shortDate } from '@/lib/time'

// Every list sorts newest first, by when its items were last updated or
// when they were created. "Updated" means: a workspace, when anything in it
// last changed; a task, when its content last changed (migration 065); an
// update request, when it was reviewed; a vocab entry, when it was edited.
export type SortBy = 'updated' | 'created'

type Dated = { created_at: string; updated_at?: string | null }

const SORT_KEY = 'aieo.dashboardSort'

export const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'updated', label: 'Last updated' },
  { value: 'created', label: 'Date created' },
]

function itemTime(item: Dated, sortBy: SortBy): string {
  return (sortBy === 'updated' && item.updated_at) || item.created_at
}

export function byTime<T extends Dated>(items: T[], sortBy: SortBy): T[] {
  return [...items].sort((a, b) => Date.parse(itemTime(b, sortBy)) - Date.parse(itemTime(a, sortBy)))
}

/** The sort order, remembered in this browser. */
export function useSortBy(): [SortBy, (v: SortBy) => void] {
  const [sortBy, setSortBy] = useState<SortBy>('updated')
  useEffect(() => {
    try { if (localStorage.getItem(SORT_KEY) === 'created') setSortBy('created') } catch {}
  }, [])
  const change = (v: SortBy) => {
    setSortBy(v)
    try { localStorage.setItem(SORT_KEY, v) } catch {}
  }
  return [sortBy, change]
}

// The date a row is sorted by, with both on hover.
export function ItemDate({ item, sortBy, className = 'text-sm' }: {
  item: Dated
  sortBy: SortBy
  className?: string
}) {
  const long = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <span
      className={`${className} text-dark-gray shrink-0 whitespace-nowrap`}
      title={`Updated ${long(item.updated_at || item.created_at)}\nCreated ${long(item.created_at)}`}
    >
      {sortBy === 'updated' ? 'Updated' : 'Created'} {shortDate(itemTime(item, sortBy))}
    </span>
  )
}
