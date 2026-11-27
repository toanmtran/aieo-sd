// Reading a workspace's content: its writing boxes, comments, plan boxes
// and remarks. The page reads these once it holds the lock — usually all
// together from open_workspace (migration 066); these are the separate
// reads for when that wasn't used, and the shaping both paths share.
import { createClient } from '@/lib/supabase/client'
import { dateFormat } from '@/lib/time'
import type { PlanningBox, WritingBox } from '@/types/database'
import type { BoxRemark, LocalComment } from '@/lib/workspace/types'

/** Comment rows as the editor keeps them (their highlights link up when
 *  each box mounts). */
export function toLocalComments(rows: any[] | null): LocalComment[] {
  return (rows ?? []).map((c: any) => ({
    id: c.id,
    gid: c.writing_box_id,
    hlEl: null as unknown as HTMLSpanElement,
    quote: c.quoted_text || '',
    text: c.text || '',
    authorId: c.author_id,
    author: c.profiles?.display_name || 'Unknown',
    time: dateFormat('default', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(c.created_at)),
    createdAt: c.created_at || new Date().toISOString(),
    anchorPrefix: c.span_data?.anchorPrefix || '',
    anchorSuffix: c.span_data?.anchorSuffix || '',
  }))
}

/** Remark rows grouped by box; null if they couldn't be read. */
export function groupRemarks(rows: any[] | null): Record<string, BoxRemark[]> | null {
  if (!rows) return null
  const grouped: Record<string, BoxRemark[]> = {}
  for (const r of rows) {
    const arr = grouped[r.writing_box_id] || (grouped[r.writing_box_id] = [])
    arr.push({
      id: r.id,
      text: r.text,
      author_id: r.author_id,
      author_name: r.profiles?.display_name || 'Unknown',
      author_avatar: r.profiles?.avatar_url || '',
    })
  }
  return grouped
}

export async function readBoxes(projectId: string): Promise<WritingBox[]> {
  const { data, error } = await createClient().from('writing_boxes').select('*').eq('project_id', projectId).order('box_order', { ascending: true })
  if (error || !data) throw new Error('Could not load writing boxes')
  return (data || []) as WritingBox[]
}

/** Comments, plan boxes and remarks. Comments and remarks are read by
 *  workspace (through their box), so this needn't wait for the boxes. */
export async function readBoxExtras(projectId: string) {
  const supabase = createClient()
  const [commentsRes, planRes, remarksRes] = await Promise.all([
    supabase
      .from('comments')
      .select('id, writing_box_id, author_id, text, quoted_text, span_data, created_at, profiles!author_id(display_name), writing_boxes!inner(project_id)')
      .eq('writing_boxes.project_id', projectId)
      .order('created_at', { ascending: true }),
    supabase
      .from('planning_boxes')
      .select('*')
      .eq('project_id', projectId)
      .order('box_order', { ascending: true }),
    supabase
      .from('writing_box_remarks')
      .select('id, writing_box_id, author_id, text, profiles!author_id(display_name, avatar_url), writing_boxes!inner(project_id)')
      .eq('writing_boxes.project_id', projectId)
      .order('created_at', { ascending: true }),
  ])
  if (commentsRes.error || planRes.error || remarksRes.error) throw new Error('Could not load workspace notes')
  return {
    comments: toLocalComments(commentsRes.data as any[] | null),
    plans: (planRes.data || []) as PlanningBox[],
    remarks: groupRemarks(remarksRes.data as any[] | null),
  }
}

/** A workspace always has a plan box: the first is made when it has none. */
export async function withPlanBox(projectId: string, plans: PlanningBox[]): Promise<PlanningBox[]> {
  if (plans.length > 0) return plans
  const { data: seeded, error } = await createClient().rpc('ensure_workspace_plan', { p_project_id: projectId })
  if (error || !seeded) throw new Error('Could not initialize the plan')
  return seeded as PlanningBox[]
}
