'use client'

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import Link from 'next/link'
import { useAuth } from '@/components/auth/AuthProvider'
import Sidebar from '@/components/layout/Sidebar'
import Loading from '@/components/ui/Loading'
import { SortToggle } from '@/components/ui/Segmented'
import { SignInRequired } from '@/components/ui/AccessDenied'
import { timeAgo } from '@/lib/time'
import {
  myUsage, readUsage, REREAD_AFTER_MS, USAGE_PAGE_SIZE as PAGE_SIZE,
  type UsageTransaction, type ChatWorkspaceUsage, type UsageResponse,
} from '@/lib/my-data'

// The chat list: most recently used first, or most credits first.
type ChatSort = 'recent' | 'credits'
const CHAT_SORT_KEY = 'aieo.chatUsageSort'

function formatCredits(n: number): string {
  const sign = n < 0 ? '-' : n > 0 ? '+' : ''
  return `${sign}${Math.abs(n).toLocaleString()}`
}

function formatDateTime(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString('default', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

function typeLabel(t: UsageTransaction['type']): string {
  switch (t) {
    case 'usage': return 'AI feedback'
    case 'chat_usage': return 'AI chat'
    case 'topup': return 'Top-up'
    case 'bonus': return 'Bonus'
    case 'adjustment': return 'Adjustment'
    case 'refund': return 'Refund'
    default: return t
  }
}

/** Billing-row label — only top-ups and bonuses get a specific name;
 *  everything else is grouped as an uncategorized balance update. */
function billingLabel(t: string): string {
  if (t === 'topup') return 'Top-up'
  if (t === 'bonus') return 'Bonus'
  return 'Uncategorized balance update'
}

export default function UsagePage() {
  const { user, loading: authLoading } = useAuth()
  const userId = user?.id

  // The first page shows at once if it was read ahead (see my-data.ts).
  const [data, setData] = useState<UsageResponse | null>(() => (userId && myUsage.peek(userId)) || null)
  const [loading, setLoading] = useState(() => !(userId && myUsage.peek(userId)))
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const [chatSort, setChatSort] = useState<ChatSort>('recent')
  useEffect(() => {
    try { if (localStorage.getItem(CHAT_SORT_KEY) === 'credits') setChatSort('credits') } catch {}
  }, [])
  const changeChatSort = (v: ChatSort) => {
    setChatSort(v)
    try { localStorage.setItem(CHAT_SORT_KEY, v) } catch {}
  }
  const chatUsage = useMemo(() => {
    const rows = [...(data?.chat_usage ?? [])]
    const lastUsed = (r: ChatWorkspaceUsage) => (r.last_used_at ? Date.parse(r.last_used_at) : 0)
    return chatSort === 'recent'
      ? rows.sort((a, b) => lastUsed(b) - lastUsed(a) || b.credits_spent - a.credits_spent)
      : rows.sort((a, b) => b.credits_spent - a.credits_spent || lastUsed(b) - lastUsed(a))
  }, [data, chatSort])

  // The first page is kept for the session (shown at once, re-read quietly
  // unless it was read moments ago); later pages are read when asked for.
  // A newer request supersedes an older one still in flight.
  const request = useRef(0)
  const load = useCallback(async (uid: string, off: number) => {
    const current = ++request.current
    setError(null)
    const kept = off === 0 ? myUsage.peek(uid) : undefined
    if (kept) {
      setData(kept)
      setLoading(false)
      if (myUsage.age(uid) <= REREAD_AFTER_MS) return
    } else {
      setLoading(true)
    }
    const body = off === 0 ? await myUsage.load(uid) : await readUsage(off)
    if (current !== request.current) return
    if (body) setData(body)
    else if (!kept) setError('Couldn’t load your usage. Try again in a moment.')
    setLoading(false)
  }, [])

  useEffect(() => {
    if (userId) load(userId, offset)
  }, [userId, offset, load])

  if (authLoading) return <Loading />
  if (!user) return <SignInRequired />

  const transactions = data?.transactions ?? []
  const hasNext = transactions.length === PAGE_SIZE
  // Render the balance only after the first fetch resolves. Showing "0
  // credits" while the request is in flight is confusing — the value
  // can flip from 0 to a real number a moment later and looks like a
  // bug. Holding the slot empty (just the label) is cleaner.
  const balanceLoaded = data !== null
  const credits = data?.credits ?? 0

  const pagerCls = (enabled: boolean) =>
    `inline-flex items-center px-4 py-2 rounded-lg border-2 border-black bg-white text-sm font-extrabold transition-all ${
      enabled
        ? 'shadow-nb-sm hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-bright-yellow hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none'
        : 'opacity-40 cursor-not-allowed'
    }`

  return (
    <div className="flex">
      <Sidebar />
      <div className="flex-1 lg:ml-64 p-6 lg:p-10 max-w-5xl">
        <h1 className="text-3xl font-extrabold text-black mb-8">AI Usage</h1>

        {/* Balance */}
        <div className="mb-10">
          <div className="text-xs font-extrabold uppercase tracking-[1.5px] text-dim mb-2">Balance</div>
          {balanceLoaded ? (
            <>
              <div className="flex items-baseline gap-2">
                <span
                  className="text-4xl font-extrabold tabular-nums"
                  style={{ color: credits >= 0 ? 'var(--color-teal)' : 'var(--color-red)' }}
                >
                  {credits.toLocaleString()}
                </span>
                <span className="text-sm font-bold text-dark-gray">credits</span>
              </div>
              {credits < 0 && (
                <p className="text-xs font-medium text-dark-gray mt-2 max-w-sm leading-relaxed">
                  Negative balance means a recent AI job cost slightly more than you had at start.
                  Top up to keep using AI feedback.
                </p>
              )}
            </>
          ) : (
            <div style={{ height: 44 }} aria-hidden="true" />
          )}
        </div>

        {/* Chat — credits spent on Aieo chat, totalled per workspace.
            Not a per-message history: one row per workspace, its total
            climbing as the user keeps chatting anywhere in that workspace. */}
        <div className="mb-10">
          <div className="section-hdr">Chat</div>
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <p className="text-sm font-medium text-dark-gray leading-relaxed">
              Credits spent chatting with Aieo AI, totalled per workspace
            </p>
            <SortToggle
              value={chatSort}
              options={[{ value: 'recent', label: 'Last used' }, { value: 'credits', label: 'Most credits' }]}
              onChange={changeChatSort}
            />
          </div>
          {loading && !data ? (
            <Loading />
          ) : !data || data.chat_usage.length === 0 ? (
            <p className="text-sm font-semibold text-dim italic">No chat usage yet.</p>
          ) : (
            <div className="space-y-2">
              {chatUsage.map(cu => (
                <div
                  key={cu.project_id}
                  className="rounded-xl px-4 py-3 border-2 border-black bg-white"
                >
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-base font-extrabold text-black shrink-0 truncate max-w-[240px]">
                      {cu.project_title}
                    </span>
                    {cu.task_type && (
                      <span className={`badge ${cu.task_type === 'task2' ? 'badge-amber' : 'badge-teal'}`}>
                        {cu.task_type === 'task2' ? 'Task 2' : 'Task 1'}
                      </span>
                    )}
                    <span className="text-sm font-bold text-dim shrink-0">
                      {cu.conversation_count} conversation{cu.conversation_count === 1 ? '' : 's'}
                    </span>
                    <div className="ml-auto flex items-center gap-3 shrink-0">
                      <span
                        className="text-base font-extrabold tabular-nums"
                        style={{ color: cu.credits_spent > 0 ? 'var(--color-red)' : 'var(--color-dim)' }}
                      >
                        {cu.credits_spent > 0 ? `-${cu.credits_spent.toLocaleString()}` : '0'}
                      </span>
                      <Link
                        href={`/write/${cu.project_id}`}
                        className="link-underline text-sm font-extrabold text-black shrink-0"
                      >
                        Open workspace →
                      </Link>
                    </div>
                  </div>
                  {cu.last_used_at && cu.last_credits != null && (
                    <p className="mt-1.5 text-sm font-medium text-dark-gray">
                      Last chat{' '}
                      <time dateTime={cu.last_used_at} title={new Date(cu.last_used_at).toLocaleString()} className="font-bold text-black">
                        {timeAgo(cu.last_used_at)}
                      </time>
                      {' · '}
                      <span className="font-bold text-black tabular-nums">{Number(cu.last_credits).toLocaleString()}</span> credits
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Feedback — one row per AI-feedback run. */}
        <div className="section-hdr">Feedback</div>
        <p className="text-sm font-medium text-dark-gray mb-4 leading-relaxed">
          Credits spent on AI feedback: spending for the same job may vary due
          to the probabilistic nature of generative models and potential rate
          updates.
        </p>

        {error && (
          <div className="border-2 border-black bg-red text-white text-sm font-bold px-4 py-3 rounded-lg mb-4">{error}</div>
        )}

        {loading && !data ? (
          <Loading />
        ) : transactions.length === 0 ? (
          <p className="text-sm font-semibold text-dim italic">No AI feedback usage yet.</p>
        ) : (
          <div className="space-y-2">
            {transactions.map(tx => {
              const amountColor = tx.amount < 0 ? 'var(--color-red)' : 'var(--color-teal)'
              return (
                <div
                  key={tx.id}
                  className="rounded-xl px-4 py-3 border-2 border-black bg-white"
                >
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-base font-extrabold text-black shrink-0">
                      {typeLabel(tx.type)}
                    </span>
                    {tx.job?.task_type && (
                      <span className={`badge ${tx.job.task_type === 'task2' ? 'badge-amber' : 'badge-teal'}`}>
                        {tx.job.task_type === 'task2' ? 'Task 2' : 'Task 1'}
                      </span>
                    )}
                    <span className="text-sm font-bold text-dim shrink-0">
                      {formatDateTime(tx.created_at)}
                    </span>
                    <div className="ml-auto flex items-center gap-3 shrink-0">
                      <span className="text-base font-extrabold tabular-nums" style={{ color: amountColor }}>
                        {formatCredits(tx.amount)}
                      </span>
                      {tx.job?.project_id && (
                        <Link
                          href={`/write/${tx.job.project_id}`}
                          className="link-underline text-sm font-extrabold text-black shrink-0"
                        >
                          Open workspace →
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Pagination (Feedback only) */}
        <div className="flex items-center justify-between mt-8 mb-12">
          <button
            disabled={offset === 0 || loading}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            className={pagerCls(offset !== 0 && !loading)}
          >
            ← Previous
          </button>
          <button
            disabled={!hasNext || loading}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            className={pagerCls(hasNext && !loading)}
          >
            Next →
          </button>
        </div>

        {/* Billing — every balance change that is not usage. */}
        <div className="section-hdr">Billing</div>
        <p className="text-sm font-medium text-dark-gray mb-4 leading-relaxed">
          Top-ups, bonuses, and any other change to your balance.
        </p>
        {loading && !data ? (
          <Loading />
        ) : !data || data.billing.length === 0 ? (
          <p className="text-sm font-semibold text-dim italic">No billing activity yet.</p>
        ) : (
          <div className="space-y-2">
            {data.billing.map(b => {
              const amountColor = b.amount < 0 ? 'var(--color-red)' : 'var(--color-teal)'
              return (
                <div
                  key={b.id}
                  className="rounded-xl px-4 py-3 border-2 border-black bg-white"
                >
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-base font-extrabold text-black shrink-0">
                      {billingLabel(b.type)}
                    </span>
                    <span className="text-sm font-bold text-dim shrink-0">
                      {formatDateTime(b.created_at)}
                    </span>
                    <span className="text-base font-extrabold tabular-nums ml-auto shrink-0" style={{ color: amountColor }}>
                      {formatCredits(b.amount)}
                    </span>
                  </div>
                  {b.notes && (
                    <div className="text-sm font-medium text-dark-gray mt-1.5">
                      {b.notes}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
