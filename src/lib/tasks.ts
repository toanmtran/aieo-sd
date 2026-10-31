// A task and what surrounds it: who made it and helped, likes, update
// requests and versions (read from Supabase), and the app's task routes
// for changes (src/app/api/tasks). Each route call resolves to the reply or
// to an error message to show.
import { acknowledged } from '@/lib/mutations'
import { createClient } from '@/lib/supabase/client'
import type { Profile, Task, TaskContribution, TaskVersion } from '@/types/database'

type Tag = { id: string; name: string }

// The parts of a task draft the routes take (see TaskEditorDialog).
export interface TaskFields {
  type: 'task1' | 'task2'
  visibility: 'public' | 'private'
  prompt: string
  diagramImageUrl: string
  diagramCode: string
  tags: { name: string }[]
}

// ── Reads ───────────────────────────────────────────────────────────────────

export type TaskWithPeople = { task: Task; tags: Tag[]; contributors: Profile[] }

/** A task with its creator and tags embedded, and the people whose update
 *  requests were accepted (each once). Two parallel requests; contributors
 *  are a separate query so a permission problem on task_contributions can't
 *  fail the whole page. Null if the task can't be read. */
export async function fetchTask(taskId: string): Promise<TaskWithPeople | null> {
  const supabase = createClient()
  const [{ data, error }, acceptedRes] = await Promise.all([
    supabase
      .from('tasks')
      .select(`id, short_id, creator_id, type, prompt, diagram_code, diagram_image_url, visibility, is_system, like_count, workspace_count, created_at, updated_at,
        creator:profiles!creator_id(id, display_name, avatar_url),
        task_tags(tag:tags(id, name))`)
      .eq('id', taskId)
      .single(),
    supabase
      .from('task_contributions')
      .select('contributor:profiles!contributor_id(id, display_name, avatar_url)')
      .eq('task_id', taskId)
      .eq('status', 'accepted'),
  ])
  if (error || !data) return null
  const contributors = new Map<string, Profile>()
  for (const row of (acceptedRes.data ?? []) as any[]) {
    if (row.contributor) contributors.set(row.contributor.id, row.contributor as Profile)
  }
  const { task_tags, ...task } = data as any
  return {
    task: task as Task,
    tags: ((task_tags ?? []) as any[]).map(r => r.tag).filter(Boolean),
    contributors: Array.from(contributors.values()),
  }
}

export async function fetchLiked(taskId: string, userId: string): Promise<boolean> {
  const { data } = await createClient()
    .from('task_likes')
    .select('task_id')
    .eq('task_id', taskId)
    .eq('user_id', userId)
    .maybeSingle()
  return !!data
}

/** Likes or unlikes; false if that failed. */
export async function setLiked(taskId: string, userId: string, liked: boolean): Promise<boolean> {
  const supabase = createClient()
  const { error } = liked
    ? await supabase.from('task_likes').insert({ task_id: taskId, user_id: userId })
    : await supabase.from('task_likes').delete().eq('task_id', taskId).eq('user_id', userId)
  return !error
}

/** A task's update requests, newest first, with who sent each: all of them,
 *  or only those `fromUserId` sent. */
export async function fetchRequests(taskId: string, fromUserId?: string): Promise<TaskContribution[] | null> {
  let query = createClient()
    .from('task_contributions')
    .select('*, contributor:profiles!contributor_id(id, display_name, avatar_url)')
    .eq('task_id', taskId)
    .order('created_at', { ascending: false })
  if (fromUserId) query = query.eq('contributor_id', fromUserId)
  const { data } = await query
  return data as TaskContribution[] | null
}

// A task with no saved versions shows itself as version 1.
export const SYNTHETIC_V1 = 'v1-synthetic'

/** A task's versions, newest first. */
export async function fetchVersions(task: Task, tags: Tag[]): Promise<TaskVersion[]> {
  const { data } = await createClient()
    .from('task_versions')
    .select('*, creator:profiles(id, display_name, avatar_url)')
    .eq('task_id', task.id)
    .order('version_number', { ascending: false })
  if (data && data.length > 0) return data as TaskVersion[]
  return [{
    id: SYNTHETIC_V1,
    task_id: task.id,
    version_number: 1,
    created_by: task.creator_id,
    contribution_id: null,
    type: task.type,
    prompt: task.prompt,
    diagram_code: task.diagram_code,
    diagram_image_url: task.diagram_image_url,
    tags_snapshot: tags.map(t => t.name),
    created_at: new Date().toISOString(),
    creator: null,
  } as unknown as TaskVersion]
}

/** The version an update request was written against: the latest one made
 *  before it was sent (version 1 always counts). */
export function requestBase(versions: TaskVersion[], request: TaskContribution): TaskVersion | undefined {
  const sentAt = new Date(request.created_at).getTime()
  let base: TaskVersion | undefined
  for (const v of [...versions].sort((a, b) => a.version_number - b.version_number)) {
    if (v.id === SYNTHETIC_V1 || new Date(v.created_at).getTime() <= sentAt) base = v
    else break
  }
  return base
}

export async function deleteTask(taskId: string): Promise<boolean> {
  return !!await acknowledged(createClient().from('tasks').delete().eq('id', taskId).select('id').single())
}

// ── Routes ──────────────────────────────────────────────────────────────────

type Reply<T> = { data: T; error: null } | { data: null; error: string }

async function call<T>(url: string, method: string, body: unknown, fallback: string, headers: Record<string, string> = {}): Promise<Reply<T>> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const reply = await res.json().catch(() => ({}))
    return { data: null, error: reply.error || fallback }
  }
  return { data: await res.json().catch(() => null), error: null }
}

function fieldsBody(f: TaskFields) {
  return {
    type: f.type,
    prompt: f.prompt.trim(),
    diagram_image_url: f.type === 'task1' && f.diagramImageUrl.trim() ? f.diagramImageUrl.trim() : null,
    diagram_code: f.diagramCode.trim() ? f.diagramCode.trim() : null,
    tags: f.tags.map(t => t.name),
  }
}

export const createTask = (f: TaskFields) =>
  call<{ id: string }>('/api/tasks', 'POST', { ...fieldsBody(f), visibility: f.visibility }, 'Failed to create task. Please try again.')

export const updateTask = (taskId: string, f: TaskFields) =>
  call<Task>(`/api/tasks/${taskId}`, 'PUT', { ...fieldsBody(f), visibility: f.visibility }, 'The task couldn’t be saved. Please try again.')

export const sendUpdateRequest = (taskId: string, f: TaskFields) =>
  call<{ id?: string } | null>(`/api/tasks/${taskId}/contributions`, 'POST', fieldsBody(f), 'The request couldn’t be sent. Please try again.')

export const reviewRequest = (taskId: string, requestId: string, action: 'accept' | 'decline') =>
  call<unknown>(`/api/tasks/${taskId}/contributions/${requestId}`, 'PATCH', { action }, 'Failed')

export const revertTask = (taskId: string, versionId: string) =>
  call<unknown>(`/api/tasks/${taskId}/versions`, 'POST', { action: 'revert', version_id: versionId }, 'Failed to revert')

/** A new writing workspace for this task. */
export async function startWorkspace(taskId: string): Promise<Reply<{ id: string }>> {
  const { data: { session } } = await createClient().auth.getSession()
  return call<{ id: string }>('/api/projects', 'POST', { type: 'writing', source_task_id: taskId }, 'Failed to create workspace',
    session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
}
