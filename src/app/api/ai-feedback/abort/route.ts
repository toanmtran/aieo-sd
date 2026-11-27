import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

// Flips an in-progress AI feedback job to status='aborted'. The AI worker
// polls the job row's status every ~2s and bails out when it sees the
// abort flag. Idempotent — safe to call multiple
// times. Only the job's owner may abort it.
export const runtime = 'nodejs'
export const maxDuration = 10
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await readJsonObject(request)
  const job_id = typeof body.job_id === 'string' ? body.job_id : ''
  if (!job_id) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })

  // Service role: only flip status when (a) the caller owns the job
  // and (b) the job is still in a non-terminal state. The .eq filter on
  // user_id is the ownership check (defence-in-depth alongside RLS) and
  // the .in filter on status keeps the call idempotent — re-aborting a
  // already-finished job is a silent no-op.
  const service = createServiceRoleClient()
  const { error } = await service
    .from('ai_feedback_jobs')
    .update({ status: 'aborted' })
    .eq('id', job_id)
    .eq('user_id', user.id)
    .in('status', ['pending', 'running'])
  if (error) {
    console.error('[ai-feedback/abort] update error', error)
    return NextResponse.json({ error: 'Failed to abort' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
