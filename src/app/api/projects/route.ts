import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import type { User } from '@supabase/supabase-js'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  // Try cookie-based auth first; fall back to Bearer token if cookies are unavailable
  // (e.g. browser tracking prevention blocking Supabase cookie refresh)
  let user: User | null = null
  const supabase = await createServerSupabaseClient()
  const { data: { user: cookieUser } } = await supabase.auth.getUser()
  user = cookieUser

  if (!user) {
    const authHeader = request.headers.get('Authorization')
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null
    if (token) {
      const adminSup = createServiceRoleClient()
      const { data: { user: tokenUser } } = await adminSup.auth.getUser(token)
      user = tokenUser
    }
  }

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`project-create-${user.id}`, 20, 3600_000)
  if (!rl.success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const body = await readJsonObject(request).catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { type, source_task_id } = body

  if (type !== 'task_edit' && type !== 'writing') {
    return NextResponse.json({ error: 'Invalid project type' }, { status: 400 })
  }
  if (typeof source_task_id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(source_task_id)) {
    return NextResponse.json({ error: 'source_task_id required' }, { status: 400 })
  }

  const admin = createServiceRoleClient()

  const { error: profileErr } = await admin.from('profiles').upsert({
    id: user.id, email: user.email || '',
    display_name: user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'User',
    avatar_url: user.user_metadata?.avatar_url || user.user_metadata?.picture || '',
  }, { onConflict: 'id', ignoreDuplicates: true })
  if (profileErr) return NextResponse.json({ error: 'Could not initialize profile' }, { status: 500 })

  // The database checks source visibility before granting membership and
  // commits the snapshot, owner and initial box in the same transaction.
  const { data, error } = await admin.rpc('create_workspace', {
    p_user_id: user.id, p_type: type, p_task_id: source_task_id,
  })
  if (error) {
    const denied = error.code === '42501'
    return NextResponse.json({ error: denied ? 'Task unavailable' : 'Could not create workspace' }, { status: denied ? 404 : 500 })
  }
  return NextResponse.json(data, { status: 201 })
}
