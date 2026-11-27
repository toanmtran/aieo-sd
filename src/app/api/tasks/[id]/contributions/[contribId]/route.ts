import { readJsonObject } from '@/lib/http'
import { saveTaskRevision, revisionErrorStatus } from '@/lib/tasks/revisions'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

// PATCH /api/tasks/[id]/contributions/[contribId]
// body: { action: 'accept' | 'decline' }
export async function PATCH(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string; contribId: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Verify ownership — owner or admin (admins act as owner on any task)
  const { data: task } = await supabase
    .from('tasks')
    .select('creator_id')
    .eq('id', params.id)
    .single()

  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })

  const { data: isAdmin } = await supabase.rpc('is_app_admin')
  if (task.creator_id !== user.id && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await readJsonObject(request)
  const { action } = body

  if ((action !== 'accept' && action !== 'decline')) {
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  }

  const rl = rateLimit(`contrib-review-${user.id}`, 20, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many review actions. Please wait a moment.' }, { status: 429 })
  }

  const { error } = await saveTaskRevision(supabase, params.id, action, {}, params.contribId)
  if (error) return NextResponse.json({ error: error.message }, { status: revisionErrorStatus(error) })
  return NextResponse.json({ success: true })
}
