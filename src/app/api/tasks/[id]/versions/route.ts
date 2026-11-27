import { readJsonObject } from '@/lib/http'
import { saveTaskRevision, revisionErrorStatus } from '@/lib/tasks/revisions'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

const MAX_OWNER_EDITS_PER_TASK = 50

// GET /api/tasks/[id]/versions — returns version history for a task (any authenticated user)
export async function GET(
  _request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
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
  { params: routeParams }: { params: Promise<{ id: string }> }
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
  const { action, version_id } = body

  if (action !== 'revert' || typeof version_id !== 'string' || !version_id) {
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

  const { error } = await saveTaskRevision(supabase, params.id, 'revert', {}, version_id)
  if (error) return NextResponse.json({ error: error.message }, { status: revisionErrorStatus(error) })
  return NextResponse.json({ success: true })
}
