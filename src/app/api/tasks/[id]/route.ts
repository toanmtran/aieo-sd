import { readJsonObject } from '@/lib/http'
import { saveTaskRevision, revisionErrorStatus } from '@/lib/tasks/revisions'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { parseTaskInput } from '@/lib/tasks/input'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase
    .from('tasks')
    .select('*, creator:profiles(display_name, avatar_url)')
    .eq('id', params.id)
    .single()

  if (error) return NextResponse.json({ error: 'Task not found' }, { status: 404 })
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

  const body = await readJsonObject(request)
  const parsed = parseTaskInput(body, true)
  if (parsed.error !== null) return NextResponse.json({ error: parsed.error }, { status: 400 })
  // Ownership, immutable type and lifetime edit cap are checked under the
  // transaction's task lock, so simultaneous requests cannot bypass them.

  // In-memory rate limit: prevent rapid-fire edits (10/min, 30/hour)
  const rlMin = rateLimit(`task-edit-min-${user.id}`, 10, 60_000)
  if (!rlMin.success) {
    return NextResponse.json(
      { error: 'Too many edits. Please wait a moment before trying again.' },
      { status: 429 }
    )
  }
  const rlHour = rateLimit(`task-edit-hour-${user.id}`, 30, 3_600_000)
  if (!rlHour.success) {
    return NextResponse.json(
      { error: 'You have reached the hourly edit limit. Please try again later.' },
      { status: 429 }
    )
  }

  const { data, error } = await saveTaskRevision(supabase, params.id, 'edit', { ...parsed.data })
  if (error) return NextResponse.json({ error: error.message }, { status: revisionErrorStatus(error) })

  return NextResponse.json(data)
}

export async function DELETE(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rlDel = rateLimit(`task-delete-${user.id}`, 10, 3600_000)
  if (!rlDel.success) {
    return NextResponse.json({ error: 'Too many deletions. Please try again later.' }, { status: 429 })
  }

  // RLS gates this: owner via "Creator can delete non-system task", admin
  // via "Admins can delete any non-system task" (migration 050).
  const { data, error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', params.id)
    .select('id')
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Task unavailable or cannot be deleted' }, { status: 403 })
  return NextResponse.json({ success: true })
}
