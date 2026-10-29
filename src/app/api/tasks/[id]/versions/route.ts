import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

const MAX_OWNER_EDITS_PER_TASK = 50

// GET /api/tasks/[id]/versions — returns version history for a task (any authenticated user)
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: task } = await supabase
    .from('tasks')
    .select('creator_id, type, prompt, diagram_code, diagram_image_url')
    .eq('id', params.id)
    .single()

  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })

  const { data: versions, error } = await supabase
    .from('task_versions')
    .select('*, creator:profiles(id, display_name, avatar_url)')
    .eq('task_id', params.id)
    .order('version_number', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // If no versions exist yet, synthesize version 1 from the current task state
  if (!versions || versions.length === 0) {
    const { data: tagRows } = await supabase
      .from('task_tags')
      .select('tag_id, tags(name)')
      .eq('task_id', params.id)

    const tagsSnapshot = (tagRows || []).map((r: any) => r.tags?.name).filter(Boolean)

    return NextResponse.json([{
      id: 'v1-synthetic',
      task_id: params.id,
      version_number: 1,
      created_by: task.creator_id,
      contribution_id: null,
      type: task.type,
      prompt: task.prompt,
      diagram_code: task.diagram_code,
      diagram_image_url: task.diagram_image_url,
      tags_snapshot: tagsSnapshot,
      created_at: new Date().toISOString(),
      creator: null,
    }])
  }

  return NextResponse.json(versions)
}

// POST /api/tasks/[id]/versions — revert to a specific version
// body: { action: 'revert', version_id: string }
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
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
  const { action, version_id } = body

  if (action !== 'revert' || !version_id) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  // ── Abuse prevention: cap owner's personal edits (reverts count) ───────────
  const { count: ownerEditCount } = await supabase
    .from('task_versions')
    .select('id', { count: 'exact', head: true })
    .eq('task_id', params.id)
    .is('contribution_id', null)

  if ((ownerEditCount ?? 0) >= MAX_OWNER_EDITS_PER_TASK) {
    return NextResponse.json(
      { error: 'You have reached the maximum number of edits for this task.' },
      { status: 429 }
    )
  }

  const rlMin = rateLimit(`task-edit-min-${user.id}`, 10, 60_000)
  if (!rlMin.success) {
    return NextResponse.json(
      { error: 'Too many edits. Please wait a moment before trying again.' },
      { status: 429 }
    )
  }

  // Fetch the version to revert to
  const { data: version } = await supabase
    .from('task_versions')
    .select('*')
    .eq('id', version_id)
    .eq('task_id', params.id)
    .single()

  if (!version) return NextResponse.json({ error: 'Version not found' }, { status: 404 })

  // 1. Update the task
  await supabase
    .from('tasks')
    .update({
      type: version.type,
      prompt: version.prompt,
      diagram_code: version.diagram_code,
      diagram_image_url: version.diagram_image_url,
    })
    .eq('id', params.id)

  // 2. Replace tags
  const tagNames: string[] = version.tags_snapshot || []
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

  // 4. Create new version (copy of reverted version)
  await supabase.from('task_versions').insert({
    task_id: params.id,
    version_number: nextVersionNumber,
    created_by: user.id,
    contribution_id: null,
    type: version.type,
    prompt: version.prompt,
    diagram_code: version.diagram_code,
    diagram_image_url: version.diagram_image_url,
    tags_snapshot: version.tags_snapshot,
  })

  return NextResponse.json({ success: true })
}
