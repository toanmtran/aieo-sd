// The system tasks featured on the homepage: the built-in list (shown on a
// first visit, and if the database can't be reached), the copy this browser
// kept from its last visit, and the live list from featured_tasks.
import { createClient } from '@/lib/supabase/client'
import { SYSTEM_CHARTS } from '@/lib/system-charts'
import type { Task } from '@/types/database'

export interface FeaturedEntry {
  taskId: string
  title: string
  type: 'task1' | 'task2'
  prompt: string
  shortId: string
  previewFile: string
  likeCount: number
  workspaceCount: number
}

// The last featured list this browser fetched, so return visits render the
// real titles and counts immediately.
const FEATURED_CACHE_KEY = 'aieo:featured-tasks'

function isFeaturedEntry(v: unknown): v is FeaturedEntry {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return typeof e.taskId === 'string' && typeof e.title === 'string'
    && (e.type === 'task1' || e.type === 'task2') && typeof e.prompt === 'string'
    && typeof e.shortId === 'string' && typeof e.previewFile === 'string'
    && typeof e.likeCount === 'number' && typeof e.workspaceCount === 'number'
}

export const HARDCODED_FEATURED: FeaturedEntry[] = [
  {
    taskId: 'a0000001-0000-0000-0000-000000000001',
    title: 'Monthly Temperature & Precipitation',
    type: 'task1',
    prompt: 'The climograph below shows average monthly temperatures and rainfall in the city of Kolkata. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
    shortId: 'kt01',
    previewFile: '/charts/chart-kolkata.html',
    likeCount: 0,
    workspaceCount: 0,
  },
  {
    taskId: 'a0000001-0000-0000-0000-000000000002',
    title: 'Internet Users by Country',
    type: 'task1',
    prompt: 'The graph below shows the internet users as percentage of population in USA, Mexico and Canada. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
    shortId: 'iu02',
    previewFile: '/charts/chart-internet.html',
    likeCount: 0,
    workspaceCount: 0,
  },
  {
    taskId: 'a0000001-0000-0000-0000-000000000003',
    title: 'Hotel Customer Service Satisfaction',
    type: 'task1',
    prompt: 'The charts below show the results of a questionnaire that asked visitors to the Parkway Hotel how they rated the hotel\'s customer service. The same questionnaire was given to 100 guests in the years 2005 and 2010. Summarize the information by selecting and reporting the main features, and make comparisons where relevant.',
    shortId: 'hc03',
    previewFile: '/charts/chart-hotel.html',
    likeCount: 0,
    workspaceCount: 0,
  },
  {
    taskId: 'a0000001-0000-0000-0000-000000000004',
    title: 'Media Influence on Society',
    type: 'task2',
    prompt: 'Nowadays, news plays an important role in people\'s lives, and the media is more influential than in the past. Why is this the case? Do you think this is a positive or negative development?',
    shortId: 'mi04',
    previewFile: '',
    likeCount: 0,
    workspaceCount: 0,
  },
  {
    taskId: 'a0000001-0000-0000-0000-000000000005',
    title: 'Prison vs Community Service',
    type: 'task2',
    prompt: 'Some people believe that all offenders should be sent to prison, while others argue that there are more effective alternatives for those who commit minor crimes, such as requiring them to do community service. Discuss both views and give your own opinion.',
    shortId: 'pv05',
    previewFile: '',
    likeCount: 0,
    workspaceCount: 0,
  },
  {
    taskId: 'a0000001-0000-0000-0000-000000000006',
    title: 'Responsibility for the Environment',
    type: 'task2',
    prompt: 'Environmental protection is the responsibility of politicians, not individuals, as individuals can only do so much. To what extent do you agree or disagree?',
    shortId: 'er06',
    previewFile: '',
    likeCount: 0,
    workspaceCount: 0,
  },
]

// Tags for each system task — used to filter featured cards when tag filter is active
// (System tasks are not in the DB so they can't be found via task_tags queries)
export const SYSTEM_TASK_TAGS: Record<string, string[]> = {
  'a0000001-0000-0000-0000-000000000001': ['bar chart', 'combo chart', 'line graph'],
  'a0000001-0000-0000-0000-000000000002': ['line graph', 'internet'],
  'a0000001-0000-0000-0000-000000000003': ['pie chart', 'customer'],
  'a0000001-0000-0000-0000-000000000004': ['news', 'media'],
  'a0000001-0000-0000-0000-000000000005': ['crime', 'community service'],
  'a0000001-0000-0000-0000-000000000006': ['environment', 'government'],
}

/** The list kept from this browser's last visit, if it's readable. */
export function readKeptFeatured(): FeaturedEntry[] | null {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(FEATURED_CACHE_KEY) ?? 'null')
    if (Array.isArray(kept) && kept.length > 0 && kept.every(isFeaturedEntry)) return kept
  } catch { /* storage unavailable or unreadable */ }
  return null
}

/** The live list, kept for the next visit; null if it can't be read within
 *  5 s or is empty. */
export async function fetchFeatured(): Promise<FeaturedEntry[] | null> {
  try {
    const fetchPromise = createClient()
      .from('featured_tasks')
      .select('*, task:tasks(id, short_id, type, prompt, like_count, workspace_count, visibility, is_system)')
      .order('display_order', { ascending: true })
    const { data, error } = await Promise.race([
      fetchPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ])
    if (error || !data) return null
    const entries: FeaturedEntry[] = data
      .filter((row: any) => row.task && row.task.is_system)
      .map((row: any) => ({
        taskId: row.task.id,
        title: row.title,
        type: row.task.type,
        prompt: row.task.prompt,
        shortId: row.task.short_id,
        previewFile: SYSTEM_CHARTS[row.task.id]?.src || '',
        likeCount: row.task.like_count || 0,
        workspaceCount: row.task.workspace_count || 0,
      }))
    if (entries.length === 0) return null
    try { window.localStorage.setItem(FEATURED_CACHE_KEY, JSON.stringify(entries)) } catch { /* storage unavailable */ }
    return entries
  } catch {
    return null
  }
}

/** A featured entry as a task row, for the list view. */
export function featuredAsTask(f: FeaturedEntry): Task {
  return {
    id: f.taskId, short_id: f.shortId, type: f.type, prompt: f.prompt,
    like_count: f.likeCount, workspace_count: f.workspaceCount, visibility: 'public', is_system: true,
    creator_id: null, diagram_code: null, diagram_image_url: null,
    created_at: '', updated_at: '',
  }
}

/** Whether a featured task has every one of these tags. */
export function featuredHasTags(f: FeaturedEntry, tags: string[]): boolean {
  const own = SYSTEM_TASK_TAGS[f.taskId] || []
  return tags.every(tag => own.includes(tag))
}
