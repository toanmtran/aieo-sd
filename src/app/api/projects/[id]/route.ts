import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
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
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only the project owner can update
  const { data: projCheck } = await supabase
    .from('projects')
    .select('creator_id')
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

  const body = await request.json()

  // Build update payload — only include fields that were sent
  const update: Record<string, unknown> = {}
  if (body.title !== undefined) update.title = body.title
  if (body.question_version_id !== undefined) update.question_version_id = body.question_version_id
  if (body.question_snapshot !== undefined) update.question_snapshot = body.question_snapshot

  const { data, error } = await supabase
    .from('projects')
    .update(update)
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
