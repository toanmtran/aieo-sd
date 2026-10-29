import { createServerSupabaseClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

// POST /api/workspace-lock/release
//   body: { project_id, writes?: [{ kind: 'box' | 'plan', id, content }] }
//
// Runs as the user's page closes: applies the edits whose save the page
// hadn't confirmed yet, then releases the caller's workspace lock. The
// browser cancels ordinary requests from an unloading page, so the client
// sends this with navigator.sendBeacon, which can't set Supabase's auth
// headers. Hence this same-origin route, acting as the user through their
// session cookie, so RLS applies exactly as for the page's own writes
// (box writes need the lock, which is still held until the release below).
// release_workspace_lock only deletes a lock the caller holds.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_WRITES = 50   // far more boxes than one workspace has

interface Write { kind: 'box' | 'plan'; id: string; content: string }

function isWrite(w: unknown): w is Write {
  if (!w || typeof w !== 'object') return false
  const { kind, id, content } = w as Record<string, unknown>
  return (kind === 'box' || kind === 'plan')
    && typeof id === 'string' && UUID_RE.test(id)
    && typeof content === 'string'
}

export async function POST(request: Request) {
  // sendBeacon posts a plain-text body, so parse it by hand.
  let body: { project_id?: unknown; writes?: unknown } = {}
  try { body = JSON.parse(await request.text()) } catch { /* invalid body */ }
  const projectId = body.project_id
  const writes = Array.isArray(body.writes) ? body.writes : []
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)
      || writes.length > MAX_WRITES || !writes.every(isWrite)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const supabase = createServerSupabaseClient()

  await Promise.all(writes.map((w) =>
    w.kind === 'box'
      ? supabase.from('writing_boxes').update({ content_html: w.content, ai_review_dirty: true }).eq('id', w.id).eq('project_id', projectId)
      : supabase.from('planning_boxes').update({ content_md: w.content }).eq('id', w.id).eq('project_id', projectId),
  ))

  const { error } = await supabase.rpc('release_workspace_lock', { p_project_id: projectId })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return new NextResponse(null, { status: 204 })
}
