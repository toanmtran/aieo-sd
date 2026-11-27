import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase
    .from('projects')
    .select('*, source_task:tasks(*), creator:profiles(display_name, avatar_url)')
    .eq('id', params.id)
    .single()

  if (error) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(data)
}

export async function PUT(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only the project owner can update
  const { data: projCheck } = await supabase
    .from('projects')
    .select('creator_id, source_task_id')
    .eq('id', params.id)
    .single()

  if (!projCheck) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  if (projCheck.creator_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rl = rateLimit(`proj-update-${user.id}`, 20, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many updates. Please wait a moment.' }, { status: 429 })
  }

  const body = await readJsonObject(request)

  // The server derives question snapshots from an authorized source version.
  const update: Record<string, unknown> = {}
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.length > 100) return NextResponse.json({ error: 'Invalid title' }, { status: 400 })
    update.title = body.title.trim()
  }
  if (body.question_version_id !== undefined) {
    if (typeof body.question_version_id !== 'string' || !projCheck.source_task_id) return NextResponse.json({ error: 'Invalid question version' }, { status: 400 })
    const { data: version, error } = await supabase.from('task_versions')
      .select('id, version_number, type, prompt, diagram_code, diagram_image_url, tags_snapshot, task:tasks!task_id(short_id)')
      .eq('id', body.question_version_id).eq('task_id', projCheck.source_task_id).maybeSingle()
    if (error || !version) return NextResponse.json({ error: 'Question version unavailable' }, { status: 400 })
    const task = version.task as unknown as { short_id: string } | null
    update.question_version_id = version.id
    update.question_snapshot = {
      type: version.type, prompt: version.prompt, diagram_code: version.diagram_code,
      diagram_image_url: version.diagram_image_url, tags_snapshot: version.tags_snapshot ?? [],
      version_number: version.version_number, task_short_id: task?.short_id ?? '',
    }
  }
  if (!Object.keys(update).length) return NextResponse.json({ error: 'No changes supplied' }, { status: 400 })

  const { data, error } = await supabase
    .from('projects')
    .update(update)
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
