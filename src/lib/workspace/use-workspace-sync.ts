'use client'

import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PlanningBox, WritingBox } from '@/types/database'
import type { BoxRemark } from '@/lib/workspace/types'
import type { ProjectMember } from '@/lib/project-members'

export interface WorkspaceSyncHandlers {
  setBoxes: Dispatch<SetStateAction<WritingBox[]>>
  setPlanBoxes: Dispatch<SetStateAction<PlanningBox[]>>
  setBoxRemarks: Dispatch<SetStateAction<Record<string, BoxRemark[]>>>
  /** A box's saved HTML changed (an admin observer mirrors it). */
  onBoxHtml: (box: WritingBox) => void
  /** Whether a box is mid-AI-feedback: changes to its remarks wait until
   *  the review has finished showing (onAiComplete reconciles them). */
  isBoxBusy: (boxId: string) => boolean
  /** Only observers mirror document bodies; editors already own their drafts. */
  mirrorDocumentContent: boolean
  hasPendingWriting: (boxId: string) => boolean
  /** To name a remark's author without a read. */
  members: ProjectMember[]
}

const byOrder = <T extends { box_order: number }>(a: T, b: T) => a.box_order - b.box_order

// Changes to the workspace made elsewhere — by the member holding the lock
// (seen by an admin observer), by the AI worker, or by this page's own saves
// echoing back — over Supabase Realtime: writing boxes, plan boxes and
// remarks. One channel each; handlers are read when an event arrives, so
// passing new ones doesn't resubscribe.
export function useWorkspaceSync(supabase: SupabaseClient, projectId: string | null, handlers: WorkspaceSyncHandlers) {
  const h = useRef(handlers)
  h.current = handlers

  // Writing boxes.
  useEffect(() => {
    if (!projectId) return
    const ch = supabase.channel(`ws-${projectId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'writing_boxes', filter: `project_id=eq.${projectId}` }, ({ eventType, new: n, old: o }) => {
        if (eventType === 'INSERT') {
          const row = n as WritingBox
          h.current.setBoxes(prev => prev.find(b => b.id === row.id) ? prev : [...prev, row].sort(byOrder))
        }
        if (eventType === 'UPDATE') {
          const updated = n as WritingBox
          // A completed AI review must update the cached box even while the
          // Write tab is unmounted. The animation owns it while still visible.
          const mirror = h.current.mirrorDocumentContent || (!h.current.isBoxBusy(updated.id)
            && !h.current.hasPendingWriting(updated.id) && updated.ai_review_dirty === false)
          h.current.setBoxes(prev => prev.map(b => b.id === updated.id
            ? { ...b, ...updated, content_html: mirror ? updated.content_html : b.content_html } : b))
          if (updated.content_html !== undefined) h.current.onBoxHtml(updated)
        }
        if (eventType === 'DELETE') h.current.setBoxes(prev => prev.filter(b => b.id !== (o as WritingBox).id))
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [projectId, supabase])

  // Plan boxes.
  useEffect(() => {
    if (!projectId) return
    const ch = supabase.channel(`ws-plan-${projectId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'planning_boxes', filter: `project_id=eq.${projectId}` }, ({ eventType, new: n, old: o }) => {
        if (eventType === 'INSERT') {
          const row = n as PlanningBox
          h.current.setPlanBoxes(prev => prev.find(b => b.id === row.id) ? prev : [...prev, row].sort(byOrder))
        }
        if (eventType === 'UPDATE') {
          const row = n as PlanningBox
          h.current.setPlanBoxes(prev => prev.map(b => b.id === row.id
            ? { ...b, ...row, content_md: h.current.mirrorDocumentContent ? row.content_md : b.content_md } : b).sort(byOrder))
        }
        if (eventType === 'DELETE') {
          const row = o as PlanningBox
          h.current.setPlanBoxes(prev => prev.filter(b => b.id !== row.id))
        }
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [projectId, supabase])

  // Remarks. RLS limits the events to boxes this user can see.
  useEffect(() => {
    if (!projectId) return
    const ch = supabase.channel(`ws-remarks-${projectId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'writing_box_remarks' }, async ({ eventType, new: n, old: o }) => {
        const { setBoxRemarks, isBoxBusy, members } = h.current
        if (eventType === 'DELETE') {
          const removedId = (o as any)?.id
          if (!removedId) return
          setBoxRemarks(prev => {
            // DELETE payloads carry only the id, so find the owning box in
            // local state. A box mid-AI keeps its remark on screen until
            // the review has finished showing.
            let owningBoxId: string | undefined
            for (const [bid, rows] of Object.entries(prev)) {
              if (rows.some(r => r.id === removedId)) { owningBoxId = bid; break }
            }
            if (owningBoxId && isBoxBusy(owningBoxId)) return prev
            const next: Record<string, BoxRemark[]> = {}
            for (const k of Object.keys(prev)) next[k] = prev[k].filter(r => r.id !== removedId)
            return next
          })
          return
        }
        const row = n as any
        if (!row?.writing_box_id) return
        const boxId = row.writing_box_id as string
        // Nor does a remark pop into view while a review is still showing.
        if (isBoxBusy(boxId)) return
        const authorId = row.author_id as string
        // The author's name and avatar: from the member list, else a read.
        let authorName = ''
        let authorAvatar = ''
        const memberMatch = members.find(m => m.user_id === authorId)
        if (memberMatch) {
          authorName = memberMatch.display_name || memberMatch.email || 'Unknown'
          authorAvatar = memberMatch.avatar_url || ''
        } else {
          const { data: prof } = await supabase
            .from('profiles')
            .select('display_name, avatar_url')
            .eq('id', authorId)
            .single()
          authorName = prof?.display_name || 'Unknown'
          authorAvatar = prof?.avatar_url || ''
        }
        setBoxRemarks(prev => {
          const cur = prev[boxId] || []
          if (eventType === 'INSERT') {
            if (cur.some(r => r.id === row.id)) return prev // already applied optimistically
            // Replace a temporary entry from the same author (optimistic insert).
            const tempIdx = cur.findIndex(r => r.id.startsWith('__temp_') && r.author_id === authorId)
            if (tempIdx !== -1) {
              const updated = [...cur]
              updated[tempIdx] = { ...updated[tempIdx], id: row.id, text: row.text }
              return { ...prev, [boxId]: updated }
            }
            return { ...prev, [boxId]: [...cur, {
              id: row.id,
              text: row.text,
              author_id: authorId,
              author_name: authorName,
              author_avatar: authorAvatar,
            }] }
          }
          if (eventType === 'UPDATE') {
            // Already up to date after an optimistic update: no re-render.
            const existing = cur.find(r => r.id === row.id)
            if (existing && existing.text === row.text) return prev
            return { ...prev, [boxId]: cur.map(r => r.id === row.id ? { ...r, text: row.text } : r) }
          }
          return prev
        })
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [projectId, supabase])
}
