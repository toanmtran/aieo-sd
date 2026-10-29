'use client'

import { useMemo } from 'react'
import type { MiniProfile, Task, TaskContribution } from '@/types/database'
import ContributorStack from '@/components/task/ContributorStack'
import { SortToggle } from '@/components/ui/Segmented'
import { ItemRow, RowButton, SubTabs, TrashIcon } from '@/components/dashboard/ItemRow'
import { ItemDate, SORT_OPTIONS, byTime, type SortBy } from '@/components/dashboard/sort'
import type { SubTab } from '@/components/dashboard/WritingTab'
import { STATUS_CHIP } from '@/components/task/TaskRequests'

// My Questions: the tasks I created (a red dot on those with update requests
// waiting, and who has contributed), and the update requests I sent.
export default function QuestionsTab({ tasks, requests, withPending, contributors, me, subTab, onSubTab, sortBy, onSort, onDelete }: {
  tasks: Task[]
  requests: TaskContribution[]
  withPending: Set<string>
  contributors: Record<string, MiniProfile[]>
  me: MiniProfile
  subTab: SubTab
  onSubTab: (v: SubTab) => void
  sortBy: SortBy
  onSort: (v: SortBy) => void
  onDelete: (t: Task) => void
}) {
  const sortedTasks = useMemo(() => byTime(tasks, sortBy), [tasks, sortBy])
  const sortedRequests = useMemo(() => byTime(requests, sortBy), [requests, sortBy])
  const date = (item: Task | TaskContribution) => <ItemDate item={item} sortBy={sortBy} className="text-sm hidden sm:inline" />
  const shortId = (id?: string) => id && <span className="text-[13px] text-dark-gray font-mono">{id}</span>

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
        <SubTabs
          value={subTab}
          onChange={onSubTab}
          tabs={[
            { value: 'owner', label: `Owner (${tasks.length})` },
            { value: 'contributor', label: `Contributor (${requests.length})` },
          ]}
        />
        <SortToggle value={sortBy} options={SORT_OPTIONS} onChange={onSort} />
      </div>

      {subTab === 'owner' && (
        <div className="space-y-3">
          {tasks.length === 0 ? (
            <div className="empty-state">
              <p className="text-sm">You haven&apos;t created any tasks yet.</p>
            </div>
          ) : (
            sortedTasks.map(t => (
              <ItemRow
                key={t.id}
                href={`/task/${t.id}`}
                type={t.type}
                dot={withPending.has(t.id) ? 'Has pending update requests' : undefined}
                details={
                  <>
                    {shortId(t.short_id)}
                    {t.visibility === 'private' && <span className="badge badge-dim text-[9px]">Private</span>}
                  </>
                }
                prompt={t.prompt}
                date={date(t)}
                extra={<ContributorStack creator={me} contributors={contributors[t.id] || []} />}
                actions={<RowButton title="Delete task" danger onClick={() => onDelete(t)}><TrashIcon /></RowButton>}
              />
            ))
          )}
        </div>
      )}

      {subTab === 'contributor' && (
        <div className="space-y-3">
          {requests.length === 0 ? (
            <div className="empty-state">
              <p className="text-sm">You haven&apos;t submitted any update requests yet.</p>
              <p className="text-xs text-dark-gray mt-2">Browse tasks and click &ldquo;Update Request&rdquo; to propose improvements.</p>
            </div>
          ) : (
            sortedRequests.map(c => (
              <ItemRow
                key={c.id}
                href={`/task/${c.task_id}`}
                type={c.type}
                details={
                  <>
                    {shortId(c.task?.short_id)}
                    <span className={`text-[10px] px-2 py-0.5 rounded-md border-2 border-black font-extrabold uppercase tracking-wide ${STATUS_CHIP[c.status] ?? STATUS_CHIP.declined}`}>
                      {c.status.charAt(0).toUpperCase() + c.status.slice(1)}
                    </span>
                  </>
                }
                prompt={c.task?.prompt || c.prompt}
                date={date(c)}
              />
            ))
          )}
        </div>
      )}
    </div>
  )
}
