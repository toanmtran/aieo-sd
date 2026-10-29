import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

// PATCH /api/tasks/[id]/contributions/[contribId]
// body: { action: 'accept' | 'decline' }
export async function PATCH(
  request: Request,
  { params }: { params: { id: string; contribId: string } }
) {
  const supabase = createServerSupabaseClient()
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

  const body = await request.json()
  const { action } = body

  if (!['accept', 'decline'].includes(action)) {
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  }

  const rl = rateLimit(`contrib-review-${user.id}`, 20, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many review actions. Please wait a moment.' }, { status: 429 })
  }

  // Fetch the pending contribution
  const { data: contrib } = await supabase
    .from('task_contributions')
    .select('*')
    .eq('id', params.contribId)
    .eq('task_id', params.id)
    .eq('status', 'pending')
    .single()

  if (!contrib) return NextResponse.json({ error: 'Pending contribution not found' }, { status: 404 })

  const now = new Date().toISOString()

  if (action === 'decline') {
    const { error } = await supabase
      .from('task_contributions')
      .update({ status: 'declined', reviewed_at: now, reviewed_by: user.id })
      .eq('id', params.contribId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true })
  }

  // ── Accept ──────────────────────────────────────────────
  // 1. Update the task
  const { error: taskUpdateErr } = await supabase
    .from('tasks')
    .update({
      type: contrib.type,
      prompt: contrib.prompt,
      diagram_code: contrib.diagram_code,
      diagram_image_url: contrib.diagram_image_url,
    })
    .eq('id', params.id)

  if (taskUpdateErr) return NextResponse.json({ error: taskUpdateErr.message }, { status: 500 })

  // 2. Replace tags
  const tagNames: string[] = contrib.tags_snapshot || []
  if (tagNames.length > 0) {
    const { data: tagRows } = await supabase
      .from('tags')
      .upsert(tagNames.map(name => ({ name })), { onConflict: 'name' })
      .select('id, name')

    if (tagRows && tagRows.length > 0) {
      await supabase.from('task_tags').delete().eq('task_id', params.id)
      await supabase
        .from('task_tags')
        .insert(tagRows.map((t: { id: string }) => ({ task_id: params.id, tag_id: t.id })))
    }
  }

  // 3. Determine next version number
  const { data: lastVersion } = await supabase
    .from('task_versions')
    .select('version_number')
    .eq('task_id', params.id)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  const nextVersionNumber = (lastVersion?.version_number ?? 0) + 1

  // 4. Insert new version snapshot
  await supabase.from('task_versions').insert({
    task_id: params.id,
    version_number: nextVersionNumber,
    created_by: user.id,
    contribution_id: contrib.id,
    type: contrib.type,
    prompt: contrib.prompt,
    diagram_code: contrib.diagram_code,
    diagram_image_url: contrib.diagram_image_url,
    tags_snapshot: contrib.tags_snapshot,
  })

  // 5. Mark contribution accepted
  await supabase
    .from('task_contributions')
    .update({ status: 'accepted', reviewed_at: now, reviewed_by: user.id })
    .eq('id', params.contribId)

  return NextResponse.json({ success: true })
}
