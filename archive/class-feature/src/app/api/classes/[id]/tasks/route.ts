import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only teachers (creator or co-teachers) can assign tasks
  const { data: membership } = await supabase
    .from('class_members')
    .select('role')
    .eq('class_id', params.id)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'teacher') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rl = rateLimit(`class-task-${user.id}`, 30, 3600_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many task changes. Please try again later.' }, { status: 429 })
  }

  const body = await request.json()
  if (!body.task_id) return NextResponse.json({ error: 'task_id required' }, { status: 400 })

  const { error } = await supabase.from('class_tasks').insert({
    class_id: params.id,
    task_id: body.task_id,
  } as any)

  if (error) return NextResponse.json({ error: 'Already assigned or failed' }, { status: 400 })
  return NextResponse.json({ success: true })
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only teachers (creator or co-teachers) can remove tasks
  const { data: membership } = await supabase
    .from('class_members')
    .select('role')
    .eq('class_id', params.id)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'teacher') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const taskId = searchParams.get('taskId')
  if (!taskId) return NextResponse.json({ error: 'taskId required' }, { status: 400 })

  const { error } = await supabase
    .from('class_tasks')
    .delete()
    .eq('class_id', params.id)
    .eq('task_id', taskId)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
