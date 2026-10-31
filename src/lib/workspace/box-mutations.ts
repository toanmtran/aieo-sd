import { createClient } from '@/lib/supabase/client'
import { acknowledged } from '@/lib/mutations'
import type { WritingBox, PlanningBox } from '@/types/database'

export async function changeBoxes<T extends WritingBox | PlanningBox>(
  projectId: string, kind: 'writing' | 'planning', action: 'add' | 'move',
  options: { boxId?: string; afterId?: string; direction?: 'up' | 'down' } = {},
): Promise<T[] | null> {
  return acknowledged<T[]>(createClient().rpc('change_workspace_boxes', {
    p_project_id: projectId, p_kind: kind, p_action: action,
    p_box_id: options.boxId ?? null, p_after_id: options.afterId ?? null,
    p_direction: options.direction ?? null,
  }))
}

// Structural responses may arrive while the user is typing. Take only the
// acknowledged order for existing boxes, preserving their current contents.
export function mergeBoxOrder<T extends { id: string; box_order: number }>(current: T[], saved: T[]): T[] {
  const existing = new Map(current.map(box => [box.id, box]))
  return saved.map(box => ({ ...(existing.get(box.id) ?? box), box_order: box.box_order }))
}
