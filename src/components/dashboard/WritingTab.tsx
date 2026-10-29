'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import type { Project } from '@/types/database'
import { SortToggle } from '@/components/ui/Segmented'
import { ItemRow, RowButton, SubTabs, TrashIcon } from '@/components/dashboard/ItemRow'
import { ItemDate, SORT_OPTIONS, byTime, type SortBy } from '@/components/dashboard/sort'

export type SubTab = 'owner' | 'contributor'

// My Writing: the workspaces I own, with buttons to manage contributors and
// delete each, and the ones I contribute to.
export default function WritingTab({ mine, contributing, subTab, onSubTab, sortBy, onSort, onManage, onDelete }: {
  mine: Project[]
  contributing: Project[]
  subTab: SubTab
  onSubTab: (v: SubTab) => void
  sortBy: SortBy
  onSort: (v: SortBy) => void
  onManage: (p: Project) => void
  onDelete: (p: Project) => void
}) {
  const sortedMine = useMemo(() => byTime(mine, sortBy), [mine, sortBy])
  const sortedContributing = useMemo(() => byTime(contributing, sortBy), [contributing, sortBy])
  const date = (p: Project) => <ItemDate item={p} sortBy={sortBy} className="text-sm hidden sm:inline" />

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
        <SubTabs
          value={subTab}
          onChange={onSubTab}
          tabs={[
            { value: 'owner', label: `Owner (${mine.length})` },
            { value: 'contributor', label: `Contributor (${contributing.length})` },
          ]}
        />
        <SortToggle value={sortBy} options={SORT_OPTIONS} onChange={onSort} />
      </div>

      {subTab === 'owner' && (
        <div className="space-y-3">
          {mine.length === 0 ? (
            <div className="empty-state">
              <p className="text-sm mb-4">You haven&apos;t started any writing tasks yet.</p>
              <Link href="/" className="btn-primary text-sm">Browse Tasks</Link>
            </div>
          ) : (
            sortedMine.map(p => (
              <ItemRow
                key={p.id}
                href={`/write/${p.id}`}
                type={p.source_task?.type}
                details={p.title && <span className="text-base font-extrabold text-black truncate">{p.title}</span>}
                prompt={p.source_task?.prompt}
                date={date(p)}
                actions={
                  <>
                    <RowButton title="Manage contributors" onClick={() => onManage(p)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
                    </RowButton>
                    <RowButton title="Delete writing" danger onClick={() => onDelete(p)}><TrashIcon /></RowButton>
                  </>
                }
              />
            ))
          )}
        </div>
      )}

      {subTab === 'contributor' && (
        <div className="space-y-3">
          {contributing.length === 0 ? (
            <div className="empty-state">
              <p className="text-sm">You&apos;re not contributing to any writing projects yet.</p>
            </div>
          ) : (
            sortedContributing.map(p => (
              <ItemRow key={p.id} href={`/write/${p.id}`} type={p.source_task?.type} prompt={p.source_task?.prompt} date={date(p)} />
            ))
          )}
        </div>
      )}
    </div>
  )
}
