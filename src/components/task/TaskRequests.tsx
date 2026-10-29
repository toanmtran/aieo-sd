'use client'

import type { ReactNode } from 'react'
import Avatar from '@/components/ui/Avatar'
import Loading from '@/components/ui/Loading'
import { SnapshotTabs } from '@/components/task/TaskChanges'
import { requestBase } from '@/lib/tasks'
import type { TaskContribution, TaskVersion } from '@/types/database'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

// The colors of an update request's status chip.
export const STATUS_CHIP: Record<TaskContribution['status'], string> = {
  pending: 'bg-golden-yellow text-black',
  accepted: 'bg-teal text-white',
  declined: 'bg-gray text-black',
}

// A request or version as a card: its header row, and what it changed once
// opened. `highlighted` outlines it for a moment (opened from a
// notification); `domId` lets the page scroll to it.
function ExpandCard({ domId, highlighted, open, onToggle, header, actions, children }: {
  domId: string
  highlighted: boolean
  open: boolean
  onToggle: () => void
  header: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div id={domId} className={`glass-card-flat overflow-hidden scroll-mt-24 transition-shadow duration-500 ${highlighted ? 'ring-4 ring-golden-yellow' : ''}`}>
      <div className="p-4 flex items-center gap-3">
        <div className="flex-1 min-w-0">{header}</div>
        <div className="flex items-center gap-2 shrink-0">
          {actions}
          <button type="button" onClick={onToggle} aria-label={open ? 'Hide changes' : 'Show changes'} aria-expanded={open} className="text-black hover:text-dim transition-colors ml-1">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 0.2s' }}>
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </button>
        </div>
      </div>
      {open && <div className="border-t-2 border-black p-4">{children}</div>}
    </div>
  )
}

export type OwnerTab = 'pending' | 'history'

// For the task's owner: update requests waiting for review (accept or
// decline each), and every version of the task (revert to any but the
// current one).
export function OwnerRequests({
  tab, onTab, pending, versions, pendingLoading, versionsLoading, highlighted,
  openRequest, onOpenRequest, openVersion, onOpenVersion,
  reviewingId, revertingId, onAccept, onDecline, onRevert,
}: {
  tab: OwnerTab
  onTab: (tab: OwnerTab) => void
  pending: TaskContribution[]
  versions: TaskVersion[]
  pendingLoading: boolean
  versionsLoading: boolean
  highlighted: string | null
  openRequest: string | null
  onOpenRequest: (id: string | null) => void
  openVersion: string | null
  onOpenVersion: (id: string | null) => void
  reviewingId: string | null
  revertingId: string | null
  onAccept: (request: TaskContribution) => void
  onDecline: (request: TaskContribution) => void
  onRevert: (version: TaskVersion) => void
}) {
  return (
    <div id="owner-requests" className="mt-16 border-t-2 border-black pt-8 scroll-mt-24">
      <div className="flex gap-1 mb-6 border-b-2 border-black" role="tablist">
        {(['pending', 'history'] as const).map(t => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => onTab(t)}
            className={`relative px-4 py-3 text-base font-extrabold transition-colors border-b-[3px] -mb-0.5 ${
              tab === t ? 'text-black border-black' : 'text-dim border-transparent hover:text-black'
            }`}
          >
            {t === 'pending' ? 'Pending Requests' : 'Version History'}
            {t === 'pending' && pending.length > 0 && (
              <span className="absolute top-1 right-0.5 w-2.5 h-2.5 rounded-full bg-red border border-black" />
            )}
          </button>
        ))}
      </div>

      {tab === 'pending' && (
        pendingLoading ? <Loading /> : pending.length === 0 ? (
          <p className="text-base font-medium text-dim text-center py-8">No pending requests.</p>
        ) : (
          <div className="space-y-3">
            {pending.map(c => (
              <ExpandCard
                key={c.id}
                domId={`request-${c.id}`}
                highlighted={highlighted === c.id}
                open={openRequest === c.id}
                onToggle={() => onOpenRequest(openRequest === c.id ? null : c.id)}
                header={
                  <div className="flex items-center gap-3">
                    {c.contributor?.avatar_url && <Avatar name={c.contributor.display_name} src={c.contributor.avatar_url} size={28} bordered={false} />}
                    <div className="min-w-0">
                      <span className="text-base font-extrabold text-black">{c.contributor?.display_name || 'User'}</span>
                      <span className="text-sm font-medium text-dim ml-2">{day(c.created_at)}</span>
                    </div>
                  </div>
                }
                actions={
                  <>
                    <button
                      type="button"
                      onClick={() => onDecline(c)}
                      disabled={reviewingId === c.id}
                      className="text-sm font-extrabold px-3 py-1.5 rounded-lg border-2 border-black bg-white text-black hover:bg-red hover:text-white transition-colors disabled:opacity-40"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => onAccept(c)}
                      disabled={reviewingId === c.id}
                      className="text-sm font-extrabold px-3 py-1.5 rounded-lg border-2 border-black bg-teal text-white hover:bg-bright-yellow hover:text-black transition-colors disabled:opacity-40"
                    >
                      Accept
                    </button>
                  </>
                }
              >
                <SnapshotTabs data={c} baseData={requestBase(versions, c)} />
              </ExpandCard>
            ))}
          </div>
        )
      )}

      {tab === 'history' && (
        versionsLoading ? <Loading /> : versions.length === 0 ? (
          <p className="text-base font-medium text-dim text-center py-8">No version history yet.</p>
        ) : (
          <div className="space-y-3">
            {versions.map((v, idx) => {
              const isLatest = idx === 0
              return (
                <ExpandCard
                  key={v.id}
                  domId={`version-${v.id}`}
                  highlighted={highlighted === v.id}
                  open={openVersion === v.id}
                  onToggle={() => onOpenVersion(openVersion === v.id ? null : v.id)}
                  header={
                    <>
                      <div className="flex items-center gap-2">
                        <span className="text-base font-extrabold text-black">Version {v.version_number}</span>
                        {isLatest && <span className="badge badge-teal">Current</span>}
                      </div>
                      <span className="text-sm font-medium text-dim">
                        {day(v.created_at)}{' '}
                        {new Date(v.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        {v.contribution_id && <span className="ml-1 text-teal font-bold">· from contribution</span>}
                      </span>
                    </>
                  }
                  actions={!isLatest && (
                    <button
                      type="button"
                      onClick={() => onRevert(v)}
                      disabled={revertingId === v.id}
                      className="text-sm font-extrabold px-3 py-1.5 rounded-lg border-2 border-black bg-white text-black hover:bg-bright-yellow transition-colors disabled:opacity-40"
                    >
                      {revertingId === v.id ? 'Reverting…' : 'Revert'}
                    </button>
                  )}
                >
                  <SnapshotTabs data={v} baseData={idx < versions.length - 1 ? versions[idx + 1] : undefined} />
                </ExpandCard>
              )
            })}
          </div>
        )
      )}
    </div>
  )
}

// For anyone else signed in: the update requests they sent to this task.
export function MyRequests({ requests, versions, highlighted, openRequest, onOpenRequest }: {
  requests: TaskContribution[]
  versions: TaskVersion[]
  highlighted: string | null
  openRequest: string | null
  onOpenRequest: (id: string | null) => void
}) {
  return (
    <div id="my-update-requests" className="mt-16 border-t-2 border-black pt-8 scroll-mt-24">
      <h3 className="text-base font-extrabold text-black uppercase tracking-wider mb-4">My Update Requests</h3>
      <div className="space-y-3">
        {requests.map(c => (
          <ExpandCard
            key={c.id}
            domId={`request-${c.id}`}
            highlighted={highlighted === c.id}
            open={openRequest === c.id}
            onToggle={() => onOpenRequest(openRequest === c.id ? null : c.id)}
            header={<span className="text-sm font-medium text-dim">{day(c.created_at)}</span>}
            actions={
              <span className={`text-sm px-2.5 py-0.5 rounded-md border-2 border-black font-extrabold ${STATUS_CHIP[c.status] ?? STATUS_CHIP.declined}`}>
                {c.status.charAt(0).toUpperCase() + c.status.slice(1)}
              </span>
            }
          >
            <SnapshotTabs data={c} baseData={requestBase(versions, c)} />
          </ExpandCard>
        ))}
      </div>
    </div>
  )
}
