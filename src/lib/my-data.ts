// The signed-in user's own pages, the dashboard's lists and AI usage, read
// ahead and kept for the session, so opening either shows it at once.
//
// Read ahead on hover/focus, and in stages after the visible page loads.
// Dashboard links warm the first tab; the dashboard warms the rest. A page shows
// what's kept at once and re-reads it quietly unless it was read moments
// ago; its own edits (a deleted workspace, say) are kept too. Memory only:
// a reload starts afresh, and signing out reloads.

import { createClient } from '@/lib/supabase/client'
import type { Task, Project, TaskContribution, VocabItem, MiniProfile } from '@/types/database'
import type { AiProvider } from '@/lib/ai-feedback/providers'
import { withTags } from '@/lib/vocab'

// A page re-reads what it shows unless it was read this recently.
export const REREAD_AFTER_MS = 5_000
// Reading ahead skips anything read this recently.
const READ_AHEAD_AFTER_MS = 30_000

type Entry<T> = { value?: T; at: number; revision: number; pending?: Promise<T | null> }

export interface KeptPerUser<T> {
  peek(uid: string): T | undefined
  age(uid: string): number
  load(uid: string): Promise<T | null>
  keep(uid: string, value: T): void
}

// One kept answer per user, with at most one read of it in flight.
function keptPerUser<T>(read: (uid: string) => Promise<T | null>): KeptPerUser<T> {
  const entries = new Map<string, Entry<T>>()
  return {
    peek: (uid: string): T | undefined => entries.get(uid)?.value,
    // How long ago it was read: Infinity if never.
    age(uid: string): number {
      const entry = entries.get(uid)
      return entry?.value !== undefined ? Date.now() - entry.at : Infinity
    },
    // Reads it, or joins the read already under way. Null if it failed.
    load(uid: string): Promise<T | null> {
      const entry = entries.get(uid) ?? { at: 0, revision: 0 }
      entries.set(uid, entry)
      if (entry.pending) return entry.pending
      const revision = entry.revision
      entry.pending = read(uid).catch(() => null).then((value) => {
        entry.pending = undefined
        // An acknowledged edit made during this read wins, including for
        // the caller awaiting load(), not just for the next peek().
        if (entry.revision !== revision) return entry.value ?? null
        if (value !== null) { entry.value = value; entry.at = Date.now() }
        return value
      })
      return entry.pending
    },
    // A page's own change, kept so coming back shows it.
    keep(uid: string, value: T) {
      const entry = entries.get(uid) ?? { at: Date.now(), revision: 0 }
      entry.value = value
      entry.revision += 1
      // Keeping rendered state must not make an old server read fresh.
      entries.set(uid, entry)
    },
  }
}

// ── Dashboard ───────────────────────────────────────────────────────────────

// Columns the dashboard lists show. Never select tasks(*) here: a task row
// also holds its chart HTML (diagram_code), a 384-number embedding and a
// search vector — about 13 KB per row, where the lists need ~0.4 KB.
const PROJECT_COLUMNS = 'id, type, title, creator_id, source_task_id, created_at, updated_at, source_task:tasks(id, short_id, type, prompt)'

export interface DashboardWriting {
  mine: Project[]
  contributing: Project[]
}

export interface DashboardQuestions {
  tasks: Task[]
  requests: TaskContribution[]
  // Tasks with an update request waiting, and each task's accepted
  // contributors.
  withPending: Set<string>
  contributors: Record<string, MiniProfile[]>
}

export type DashboardVocab = VocabItem & { projectTitle?: string; projectId?: string }

// The session must be attached before the first read, or row-level security
// answers as if signed out.
async function hasSession(uid?: string): Promise<boolean> {
  const { data: { session }, error } = await createClient().auth.getSession()
  return !error && !!session && (!uid || session.user.id === uid)
}

export const dashboardWriting = keptPerUser<DashboardWriting>(async (uid) => {
  if (!await hasSession(uid)) return null
  const supabase = createClient()
  const [{ data: writing, error }, { data: contribs, error: contribError }] = await Promise.all([
    supabase.from('projects').select(PROJECT_COLUMNS).eq('creator_id', uid).eq('type', 'writing').order('created_at', { ascending: false }),
    supabase.from('project_contributors').select(`project_id, projects(${PROJECT_COLUMNS})`).eq('user_id', uid).eq('role', 'contributor'),
  ])
  if (error || contribError) return null
  return {
    mine: (writing || []) as unknown as Project[],
    contributing: (contribs || []).map((c: any) => c.projects).filter(Boolean),
  }
})

export const dashboardQuestions = keptPerUser<DashboardQuestions>(async (uid) => {
  if (!await hasSession(uid)) return null
  const supabase = createClient()
  const [{ data: tasks, error }, { data: requests, error: requestError }, { data: pendingRows, error: pendingError }, { data: acceptedRows, error: acceptedError }] = await Promise.all([
    supabase.from('tasks').select('id, short_id, type, prompt, visibility, created_at, updated_at').eq('creator_id', uid).order('created_at', { ascending: false }),
    supabase.from('task_contributions').select('id, task_id, status, type, prompt, created_at, updated_at, task:tasks(id, short_id, type, prompt)').eq('contributor_id', uid).order('created_at', { ascending: false }),
    supabase.from('task_contributions').select('task_id, task:tasks!inner(creator_id)').eq('status', 'pending').eq('task.creator_id', uid),
    supabase.from('task_contributions').select('task_id, contributor:profiles!contributor_id(id, display_name, avatar_url), task:tasks!inner(creator_id)').eq('status', 'accepted').eq('task.creator_id', uid),
  ])
  if (error || requestError || pendingError || acceptedError) return null
  const contributors: Record<string, MiniProfile[]> = {}
  for (const r of (acceptedRows || []) as any[]) {
    if (!contributors[r.task_id]) contributors[r.task_id] = []
    if (r.contributor) contributors[r.task_id].push(r.contributor as MiniProfile)
  }
  return {
    tasks: (tasks || []) as Task[],
    requests: (requests || []) as unknown as TaskContribution[],
    withPending: new Set((pendingRows || []).map((r: any) => r.task_id)),
    contributors,
  }
})

export const dashboardVocab = keptPerUser<DashboardVocab[]>(async (uid) => {
  if (!await hasSession(uid)) return null
  const { data, error } = await createClient()
    .from('vocab_items')
    .select('*, project:projects(id, title, source_task:tasks(type, prompt)), vocab_item_tags(vocab_tag:vocab_tags(id, name))')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
  if (error) return null
  return (data || []).map((v: any) => ({
    ...withTags(v),
    projectTitle: v.project?.title || (v.project?.source_task?.type === 'task1' ? 'Task 1' : 'Task 2') || 'Workspace',
    projectId: v.project?.id,
  }))
})

// ── AI usage ────────────────────────────────────────────────────────────────

export const USAGE_PAGE_SIZE = 50

export interface UsageJob {
  id: string
  writing_box_id: string | null
  project_id: string | null
  ai_provider: AiProvider | null
  high_thinking: boolean | null
  status: string | null
  task_type: 'task1' | 'task2' | null
}

export interface UsageTransaction {
  id: string
  amount: number
  type: 'usage' | 'chat_usage' | 'topup' | 'bonus' | 'adjustment' | 'refund'
  status: 'success' | 'error'
  user_input: number
  user_output: number
  app_input: number
  app_output: number
  notes: string | null
  created_at: string
  job: UsageJob | null
}

export interface ChatWorkspaceUsage {
  project_id: string
  project_title: string
  task_type: 'task1' | 'task2' | null
  credits_spent: number
  conversation_count: number
  // When chat was last used in the workspace and what that chat cost
  // (migration 065; missing until it has run).
  last_used_at?: string | null
  last_credits?: number | null
}

export interface BillingTransaction {
  id: string
  amount: number
  type: string
  notes: string | null
  created_at: string
}

export interface UsageResponse {
  credits: number
  transactions: UsageTransaction[]
  chat_usage: ChatWorkspaceUsage[]
  billing: BillingTransaction[]
  limit: number
  offset: number
}

// One page of the usage history; only the first is kept.
export async function readUsage(offset: number): Promise<UsageResponse | null> {
  if (!await hasSession()) return null
  // One database call, straight from the browser (migration 057).
  const { data, error } = await createClient()
    .rpc('get_my_usage', { p_limit: USAGE_PAGE_SIZE, p_offset: offset })
  return error || !data ? null : (data as UsageResponse)
}

export const myUsage = keptPerUser<UsageResponse>(() => readUsage(0))

// ── Reading ahead ───────────────────────────────────────────────────────────

export type MyPage = 'dashboard' | 'usage'

const kept = {
  dashboard: [dashboardWriting],
  usage: [myUsage],
} as const

// Reads these pages' data, skipping whatever was read in the last half
// minute (or is being read now).
export function readAhead(uid: string, pages: MyPage[]): void {
  for (const page of pages) {
    for (const k of kept[page]) {
      if (k.age(uid) > READ_AHEAD_AFTER_MS) k.load(uid)
    }
  }
}

// Call only after the visible page's reads succeed. Warm one list at a
// time, yield between lists, and stop on failure or navigation. An already
// running read can still finish and be reused by a click on its destination.
export function readAheadInOrder(
  uid: string,
  lists: readonly Pick<KeptPerUser<unknown>, 'age' | 'load'>[],
): () => void {
  let cancelled = false
  let cancelIdle = () => {}
  const next = async (index: number) => {
    if (cancelled || index >= lists.length) return
    const list = lists[index]
    if (list.age(uid) > READ_AHEAD_AFTER_MS && await list.load(uid) === null) return
    if (!cancelled && index + 1 < lists.length) {
      cancelIdle = whenIdle(() => { void next(index + 1) })
    }
  }
  cancelIdle = whenIdle(() => { void next(0) })
  return () => { cancelled = true; cancelIdle() }
}

// Once the browser has nothing better to do.
export function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: 4000 })
    return () => window.cancelIdleCallback(handle)
  }
  const timer = setTimeout(run, 1500)
  return () => clearTimeout(timer)
}
