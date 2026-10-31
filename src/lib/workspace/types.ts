// Browser workspace contracts shared by data adapters, hooks and UI.
// DOM handles belong to the editor model; database row types live in types/database.

import type { WritingBox, PlanningBox } from '@/types/database'

// ─── Comments ────────────────────────────────────────────────────────────────
export interface LocalComment {
  id: string           // UUID from the database
  gid: string          // writing_box_id
  hlEl: HTMLSpanElement
  quote: string
  text: string
  authorId: string     // user UUID
  author: string       // display name
  time: string
  createdAt: string    // ISO 8601 — stable tie-breaker for tray ordering
  anchorPrefix?: string   // text before the highlighted quote (for re-anchoring)
  anchorSuffix?: string   // text after the highlighted quote (for re-anchoring)
}

// ─── Comment Tray ordered item ────────────────────────────────────────────────
export type TrayItemKind = 'comment' | 'add' | 'del'
export interface TrayOrderedItem {
  kind: TrayItemKind
  id: string          // comment id OR tracked change id
  orderIdx: number    // first-span index in document order
  createdAt: string   // ISO for tie-breaking
  quote: string       // quoted/added/deleted text
  text?: string       // comment body (comments only)
  author: string
  authorId: string
  time: string        // display timestamp
}

export interface TrayState {
  open: boolean
  activeId: string | null          // string for both comment UUIDs and tracked change IDs
  activeIdType: 'comment' | 'tracked' | null
  editingId: string | null
  pendingHl: { hlEl: HTMLSpanElement; quote: string; gid: string } | null
  text: string
}

export interface BoxRemark {
  id: string
  text: string
  author_id: string
  author_name: string
  author_avatar: string
}

// What open_workspace (migration 066) reads under the lock.
export interface OpenedContent {
  boxes: WritingBox[]
  plans: PlanningBox[]
  comments: any[]
  remarks: any[]
  ai_job_boxes: string[]
}
