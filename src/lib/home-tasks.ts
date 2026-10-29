// The task lists on the homepage, beside the featured system tasks: public
// user tasks a page at a time (kept a minute, and read ahead of clicks), and
// every public task with a set of tags.
import { createClient } from '@/lib/supabase/client'
import type { MiniProfile, Task } from '@/types/database'

// Who made a task and who helped: the avatars on its card.
export type StackData = { creator: MiniProfile | null; isSystem: boolean; contributors: MiniProfile[] }

export const SYSTEM_STACK: StackData = { creator: null, isSystem: true, contributors: [] }

export const PAGE_SIZE_OPTIONS = [6, 18] as const
export type PageSize = typeof PAGE_SIZE_OPTIONS[number]
export type ViewMode = 'grid' | 'list'
export type TypeFilter = 'all' | 'task1' | 'task2'

// ── User tasks shown beside the featured ones ─────────────────────────────
// The curated 6-card view shows featured tasks only; every other view fills
// the rest of its page with public user tasks, most used first. Page 0
// leaves room for the featured cards pinned to that type.
export type UserTaskQuery = { type: TypeFilter; from: number; to: number }
export type UserTaskPage = { tasks: Task[]; total: number; stacks: Record<string, StackData> }

export function userTaskQuery(type: TypeFilter, size: PageSize, page: number, pinned: number): UserTaskQuery | null {
  if (type === 'all' && size === 6) return null
  const page0Limit = Math.max(size - pinned, 1)
  const from = page === 0 ? 0 : page0Limit + (page - 1) * size
  return { type, from, to: from + (page === 0 ? page0Limit : size) - 1 }
}

function loadUserTasks(q: UserTaskQuery): Promise<UserTaskPage | null> {
  const supabase = createClient()
  let countQ = supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('visibility', 'public')
    .eq('is_system', false)
  let dataQ = supabase
    .from('tasks')
    .select('id, short_id, type, prompt, visibility, like_count, workspace_count, is_system, creator_id, created_at, updated_at, diagram_code, diagram_image_url, creator:profiles!creator_id(id, display_name, avatar_url)')
    .eq('visibility', 'public')
    .eq('is_system', false)
    .order('workspace_count', { ascending: false })
    .order('like_count', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(q.from, q.to)
  if (q.type !== 'all') { countQ = countQ.eq('type', q.type); dataQ = dataQ.eq('type', q.type) }
  return Promise.all([countQ, dataQ]).then(([{ count }, { data }]) => {
    if (!data) return null
    const stacks: Record<string, StackData> = {}
    const tasks = (data as any[]).map(({ creator, ...task }) => {
      const profile = (Array.isArray(creator) ? creator[0] : creator) as MiniProfile | undefined
      stacks[task.id] = { creator: profile ?? null, isSystem: false, contributors: [] }
      return task as Task
    })
    return { tasks, total: count ?? 0, stacks }
  })
}

// Pages fetched in the last minute, by query, so switching back to a view or
// clicking a filter the pointer has been resting on (see prefetchUserTasks)
// needs no new round trip. They're public lists, so a minute-old copy is fine.
const PAGE_FRESH_MS = 60_000
const userTaskPages = new Map<string, { at: number; page: Promise<UserTaskPage | null>; value?: UserTaskPage }>()

export function freshUserTaskPage(key: string) {
  const entry = userTaskPages.get(key)
  return entry && Date.now() - entry.at < PAGE_FRESH_MS ? entry : null
}

export function cachedUserTasks(q: UserTaskQuery): Promise<UserTaskPage | null> {
  const key = JSON.stringify(q)
  const fresh = freshUserTaskPage(key)
  if (fresh) return fresh.page
  const entry: { at: number; page: Promise<UserTaskPage | null>; value?: UserTaskPage } = {
    at: Date.now(),
    page: loadUserTasks(q).catch(() => null),
  }
  entry.page.then((value) => {
    if (value) entry.value = value
    else if (userTaskPages.get(key) === entry) userTaskPages.delete(key) // don't keep a failure
  })
  userTaskPages.set(key, entry)
  return entry.page
}

// ── Tasks with every chosen tag ───────────────────────────────────────────
// Every public task (system ones too), most used first, filtered by
// tasks.tags_snapshot. The avatars come from a second read: see
// fetchTaskStacks.
export type TaggedTaskPage = { tasks: Task[]; total: number; creators: Record<string, { creator: MiniProfile | null; isSystem: boolean }> }

export async function fetchTaggedTasks(type: TypeFilter, tags: string[], from: number, to: number): Promise<TaggedTaskPage | null> {
  let query = createClient()
    .from('tasks')
    .select('id, short_id, type, prompt, visibility, like_count, workspace_count, is_system, creator_id, created_at, updated_at, diagram_code, diagram_image_url, creator:profiles!tasks_creator_id_fkey(id, display_name, avatar_url)', { count: 'exact' })
    .eq('visibility', 'public')
    .order('workspace_count', { ascending: false })
    .order('like_count', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to)
  if (type !== 'all') query = query.eq('type', type)
  if (tags.length > 0) query = query.filter('tags_snapshot', 'cs', `{${tags.join(',')}}`)

  const { data, count, error } = await query
  if (error) console.error('[tag filter]', error)
  if (error || !data) return null
  const creators: TaggedTaskPage['creators'] = {}
  const tasks = (data as any[]).map(({ creator: raw, ...task }) => {
    const creator = (Array.isArray(raw) ? raw[0] : raw) as MiniProfile | undefined
    creators[task.id] = { creator: task.is_system ? null : (creator ?? null), isSystem: !!task.is_system }
    return task as Task
  })
  return { tasks, total: count || 0, creators }
}

/** The avatars for a page of tagged tasks: its creators, and the
 *  contributors whose changes were accepted. */
export async function fetchTaskStacks(page: TaggedTaskPage): Promise<Record<string, StackData>> {
  const ids = page.tasks.map(t => t.id)
  if (ids.length === 0) return {}
  const { data: rows } = await createClient()
    .from('task_contributions')
    .select('task_id, contributor:profiles!contributor_id(id, display_name, avatar_url)')
    .in('task_id', ids)
    .eq('status', 'accepted')
  const stacks: Record<string, StackData> = {}
  for (const id of ids) {
    const contributors = (rows || [])
      .filter((r: any) => r.task_id === id)
      .map((r: any) => r.contributor as MiniProfile)
      .filter(Boolean)
    stacks[id] = { ...page.creators[id], contributors }
  }
  return stacks
}
