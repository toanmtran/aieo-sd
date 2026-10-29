'use client'

import { useMemo, useState } from 'react'
import TaskPreview from '@/components/task/TaskPreview'

// A task as it stands at one point: a version, a contributor's proposed
// update, or a draft in the editor. SnapshotTabs shows one as the task
// would look (Preview) and field by field (Details); given the version it
// was based on, Details highlights what changed. Used by the owner's pending
// requests and version history, the contributor's own requests, and the
// editor's "Review changes" tab, so a proposer sees what the owner will.

// Task 2 illustrations are hidden for now. The DB columns and rendering logic
// are kept intact — flip this to true to re-enable the feature.
const SHOW_TASK2_ILLUSTRATION: boolean = false

// ─── Diff utilities ──────────────────────────────────────────────────────────
type DiffOp = { tag: 'equal' | 'insert' | 'delete'; value: string }

function tokenize(text: string): string[] {
  return text.match(/\w+|[^\w\s]|\s+/g) || []
}

function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+/g) || []
}

// The LCS table is (a.length + 1) × (b.length + 1) cells; past this size the
// diff works line by line instead (see computeTextDiff).
const MAX_LCS_CELLS = 2_000_000

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const m = a.length, n = b.length, w = n + 1
  const dp = new Uint32Array((m + 1) * w)
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i * w + j] = a[i - 1] === b[j - 1]
        ? dp[(i - 1) * w + j - 1] + 1
        : Math.max(dp[(i - 1) * w + j], dp[i * w + j - 1])
  const ops: DiffOp[] = []
  let i = m, j = n
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.push({ tag: 'equal', value: a[i - 1] }); i--; j--
    } else if (j > 0 && (i === 0 || dp[i * w + j - 1] >= dp[(i - 1) * w + j])) {
      ops.push({ tag: 'insert', value: b[j - 1] }); j--
    } else {
      ops.push({ tag: 'delete', value: a[i - 1] }); i--
    }
  }
  return ops.reverse()
}

// An edit usually touches a small part of the text, so only the span between
// the common start and end goes through the LCS table. Null when that span
// is still too big.
function diffParts(a: string[], b: string[]): DiffOp[] | null {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  if ((endA - start + 1) * (endB - start + 1) > MAX_LCS_CELLS) return null
  return [
    { tag: 'equal', value: a.slice(0, start).join('') },
    ...lcsOps(a.slice(start, endA), b.slice(start, endB)),
    { tag: 'equal', value: a.slice(endA).join('') },
  ]
}

// After a line diff, diff the words inside each block of changed lines, so
// a rewritten chart still shows which words changed.
function refineLineDiff(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = []
  let deleted = '', inserted = ''
  const flush = () => {
    const words = deleted && inserted ? diffParts(tokenize(deleted), tokenize(inserted)) : null
    if (words) out.push(...words)
    else {
      if (deleted) out.push({ tag: 'delete', value: deleted })
      if (inserted) out.push({ tag: 'insert', value: inserted })
    }
    deleted = ''; inserted = ''
  }
  for (const op of ops) {
    if (op.tag === 'delete') deleted += op.value
    else if (op.tag === 'insert') inserted += op.value
    else { flush(); out.push(op) }
  }
  flush()
  return out
}

function computeTextDiff(a: string, b: string): DiffOp[] {
  if (a === b) return [{ tag: 'equal', value: a }]
  const ops = diffParts(tokenize(a), tokenize(b))
    ?? refineLineDiff(diffParts(splitLines(a), splitLines(b)) ?? [{ tag: 'delete', value: a }, { tag: 'insert', value: b }])
  // One span per run of the same kind.
  const merged: DiffOp[] = []
  for (const op of ops) {
    if (!op.value) continue
    const last = merged[merged.length - 1]
    if (last && last.tag === op.tag) last.value += op.value
    else merged.push({ ...op })
  }
  return merged
}

function DiffInline({ base, revised }: { base: string; revised: string }) {
  const ops = useMemo(() => computeTextDiff(base, revised), [base, revised])
  return (
    <>
      {ops.map((op, i) => {
        if (op.tag === 'equal') return <span key={i}>{op.value}</span>
        if (op.tag === 'insert') return (
          <span key={i} style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>{op.value}</span>
        )
        return (
          <span key={i} style={{ color: 'var(--color-red)', textDecoration: 'line-through', opacity: 0.8 }}>{op.value}</span>
        )
      })}
    </>
  )
}

// ─── Two-tab snapshot view (Info + Preview) ──────────────────────────────────
export type SnapshotData = {
  type: 'task1' | 'task2'
  prompt: string
  diagram_code: string | null
  diagram_image_url: string | null
  tags_snapshot: string[]
}

export function SnapshotTabs({
  data,
  baseData,
}: {
  data: SnapshotData
  baseData?: SnapshotData
}) {
  const [tab, setTab] = useState<'info' | 'preview'>('preview')
  const hasDiff = !!baseData

  return (
    <div>
      <div className="flex gap-1 mb-4 border-b-2 border-black">
        {(['preview', 'info'] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm font-extrabold transition-colors border-b-[3px] -mb-0.5 capitalize ${
              tab === t ? 'text-black border-black' : 'text-dim border-transparent hover:text-black'
            }`}
          >
            {t === 'preview' ? 'Preview' : 'Details'}
          </button>
        ))}
      </div>

      {tab === 'preview' && (
        <TaskPreview
          type={data.type}
          prompt={data.prompt}
          diagramCode={data.diagram_code || ''}
          diagramImageUrl={data.diagram_image_url || ''}
          tags={data.tags_snapshot}
        />
      )}

      {tab === 'info' && (
        <div className="space-y-4 text-base">
          {/* Type */}
          <div>
            <span className="text-xs font-extrabold text-black uppercase tracking-wider">Type</span>
            <p className="text-base font-medium text-black mt-1">
              {hasDiff && baseData!.type !== data.type ? (
                <>
                  <span style={{ color: 'var(--color-red)', textDecoration: 'line-through', opacity: 0.8 }}>
                    {baseData!.type === 'task1' ? 'Task 1 — Visual data' : 'Task 2 — Essay / Argument'}
                  </span>
                  {' '}
                  <span style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>
                    {data.type === 'task1' ? 'Task 1 — Visual data' : 'Task 2 — Essay / Argument'}
                  </span>
                </>
              ) : (
                data.type === 'task1' ? 'Task 1 — Visual data' : 'Task 2 — Essay / Argument'
              )}
            </p>
          </div>

          {/* Prompt */}
          <div>
            <span className="text-xs font-extrabold text-black uppercase tracking-wider">Prompt</span>
            <p className="text-base font-medium text-dark-gray mt-1 leading-relaxed whitespace-pre-wrap">
              {hasDiff
                ? <DiffInline base={baseData!.prompt} revised={data.prompt} />
                : data.prompt
              }
            </p>
          </div>

          {/* Tags */}
          <div>
            <span className="text-xs font-extrabold text-black uppercase tracking-wider">Tags</span>
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {hasDiff ? (() => {
                const baseSet = new Set(baseData!.tags_snapshot)
                const newSet = new Set(data.tags_snapshot)
                const removed = baseData!.tags_snapshot.filter(t => !newSet.has(t))
                const kept = data.tags_snapshot.filter(t => baseSet.has(t))
                const added = data.tags_snapshot.filter(t => !baseSet.has(t))
                return (
                  <>
                    {removed.map(t => (
                      <span key={t} className="px-2 py-0.5 rounded-md border-2 border-black bg-white text-sm font-bold" style={{ color: 'var(--color-red)', textDecoration: 'line-through' }}>
                        {t}
                      </span>
                    ))}
                    {kept.map(t => (
                      <span key={t} className="px-2 py-0.5 rounded-md border-2 border-black bg-white text-sm font-bold text-black">{t}</span>
                    ))}
                    {added.map(t => (
                      <span key={t} className="px-2 py-0.5 rounded-md border-2 border-black bg-white text-sm font-bold" style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>
                        {t}
                      </span>
                    ))}
                  </>
                )
              })() : (
                data.tags_snapshot.map(t => (
                  <span key={t} className="px-2 py-0.5 rounded-md border-2 border-black bg-white text-sm font-bold text-black">{t}</span>
                ))
              )}
            </div>
          </div>

          {/* Illustration (Task 2) — hidden for now, kept for future use. */}
          {SHOW_TASK2_ILLUSTRATION && (data.type === 'task2' || (hasDiff && baseData!.type === 'task2')) && (() => {
            const baseCode = hasDiff ? (baseData!.diagram_code || null) : null
            const newCode  = data.diagram_code || null

            if (!hasDiff) {
              return newCode ? (
                <div>
                  <span className="text-xs text-dim uppercase tracking-wider">Illustration Code</span>
                  <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm text-dim overflow-x-auto whitespace-pre-wrap">{newCode}</pre>
                </div>
              ) : null
            }

            if (!baseCode && !newCode) return null

            if (baseCode && newCode) {
              return (
                <div>
                  <span className="text-xs text-dim uppercase tracking-wider">Illustration Code</span>
                  <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap">
                    <DiffInline base={baseCode} revised={newCode} />
                  </pre>
                </div>
              )
            }
            if (baseCode && !newCode) {
              return (
                <div>
                  <span className="text-xs text-dim uppercase tracking-wider">Illustration Code</span>
                  <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap" style={{ color: 'var(--color-red)', textDecoration: 'line-through', opacity: 0.8 }}>{baseCode}</pre>
                </div>
              )
            }
            return (
              <div>
                <span className="text-xs text-dim uppercase tracking-wider">Illustration Code</span>
                <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap" style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>{newCode}</pre>
              </div>
            )
          })()}

          {/* Diagram (Task 1) */}
          {(data.type === 'task1' || (hasDiff && baseData!.type === 'task1')) && (() => {
            const baseCode = hasDiff ? (baseData!.diagram_code || null) : null
            const baseUrl  = hasDiff ? (baseData!.diagram_image_url || null) : null
            const newCode  = data.diagram_code || null
            const newUrl   = data.diagram_image_url || null

            if (!hasDiff) {
              return (
                <>
                  {newUrl && (
                    <div>
                      <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Image URL</span>
                      <p className="text-dark-gray font-medium mt-1 text-sm break-all">{newUrl}</p>
                    </div>
                  )}
                  {newCode && (
                    <div>
                      <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Code</span>
                      <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm text-dim overflow-x-auto whitespace-pre-wrap">{newCode}</pre>
                    </div>
                  )}
                </>
              )
            }

            const parts: React.ReactNode[] = []
            // An unchanged diagram is noted, not repeated: chart code runs to
            // hundreds of lines and would bury the actual change.
            const unchanged = (key: string, label: string) => (
              <div key={key}>
                <span className="text-xs font-extrabold text-black uppercase tracking-wider">{label}</span>
                <p className="mt-1 text-sm font-semibold text-dim">Unchanged</p>
              </div>
            )

            // URL field
            if (baseUrl || newUrl) {
              if (baseUrl && baseUrl === newUrl) {
                parts.push(unchanged('url', 'Diagram Image URL'))
              } else if (baseUrl && newUrl) {
                parts.push(
                  <div key="url">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Image URL</span>
                    <p className="mt-1 text-sm font-medium break-all text-dark-gray">
                      <DiffInline base={baseUrl} revised={newUrl} />
                    </p>
                  </div>
                )
              } else if (baseUrl && !newUrl) {
                parts.push(
                  <div key="url-removed">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Image URL</span>
                    <p className="mt-1 text-sm font-medium break-all" style={{ color: 'var(--color-red)', textDecoration: 'line-through', opacity: 0.8 }}>{baseUrl}</p>
                  </div>
                )
              } else if (!baseUrl && newUrl) {
                parts.push(
                  <div key="url-added">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Image URL</span>
                    <p className="mt-1 text-sm font-medium break-all" style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>{newUrl}</p>
                  </div>
                )
              }
            }

            // Code field
            if (baseCode || newCode) {
              if (baseCode && baseCode === newCode) {
                parts.push(unchanged('code', 'Diagram Code'))
              } else if (baseCode && newCode) {
                parts.push(
                  <div key="code">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Code</span>
                    <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap">
                      <DiffInline base={baseCode} revised={newCode} />
                    </pre>
                  </div>
                )
              } else if (baseCode && !newCode) {
                parts.push(
                  <div key="code-removed">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Code</span>
                    <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap" style={{ color: 'var(--color-red)', textDecoration: 'line-through', opacity: 0.8 }}>{baseCode}</pre>
                  </div>
                )
              } else if (!baseCode && newCode) {
                parts.push(
                  <div key="code-added">
                    <span className="text-xs font-extrabold text-black uppercase tracking-wider">Diagram Code</span>
                    <pre className="mt-1 p-3 rounded-lg border-2 border-black bg-off-white text-sm overflow-x-auto whitespace-pre-wrap" style={{ color: 'var(--color-teal)', textDecoration: 'underline' }}>{newCode}</pre>
                  </div>
                )
              }
            }

            if (parts.length === 0) return null
            return <>{parts}</>
          })()}
        </div>
      )}
    </div>
  )
}
