import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/server'
import { getEmbedding, toVectorLiteral } from '@/lib/embeddings'

// One-time route to backfill embeddings for all tasks that don't have one yet.
// Protected: requires SUPABASE_SERVICE_ROLE_KEY as Bearer token.
export async function POST(request: Request) {
  const auth = request.headers.get('authorization') ?? ''
  if (auth !== `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createServiceRoleClient()

  const { data: tasks, error } = await supabase
    .from('tasks')
    .select('id, prompt')
    .is('embedding', null)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!tasks?.length) return NextResponse.json({ done: true, updated: 0 })

  let updated = 0
  const errors: string[] = []

  for (const task of tasks) {
    try {
      const embedding = await getEmbedding(task.prompt)
      const { error: upErr } = await supabase
        .from('tasks')
        .update({ embedding: toVectorLiteral(embedding) })
        .eq('id', task.id)
      if (upErr) errors.push(`${task.id}: ${upErr.message}`)
      else updated++
    } catch (e) {
      errors.push(`${task.id}: ${String(e)}`)
    }
  }

  return NextResponse.json({ done: true, updated, total: tasks.length, errors })
}
