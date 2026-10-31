import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createClient } from '@supabase/supabase-js'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

// Direct REST upsert using raw fetch — guarantees service role headers
async function ensureProfile(userId: string, email: string, displayName: string, avatarUrl: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SERVICE_KEY,
      'Authorization': `Bearer ${SERVICE_KEY}`,
      'Prefer': 'resolution=ignore-duplicates,return=minimal',
    },
    body: JSON.stringify({ id: userId, email, display_name: displayName, avatar_url: avatarUrl }),
  })
  if (!res.ok) {
    const text = await res.text()
    return { error: text }
  }
  return { error: null }
}

// Admin client for subsequent inserts
function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${SERVICE_KEY}` } },
  })
}

export async function POST(request: Request) {
  // Try cookie-based auth first; fall back to Bearer token if cookies are unavailable
  // (e.g. browser tracking prevention blocking Supabase cookie refresh)
  let user: any = null
  const supabase = createServerSupabaseClient()
  const { data: { user: cookieUser } } = await supabase.auth.getUser()
  user = cookieUser

  if (!user) {
    const authHeader = request.headers.get('Authorization')
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null
    if (token) {
      const adminSup = adminClient()
      const { data: { user: tokenUser } } = await adminSup.auth.getUser(token)
      user = tokenUser
    }
  }

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`project-create-${user.id}`, 20, 3600_000)
  if (!rl.success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { type, source_task_id } = body

  if (!type || !['task_edit', 'writing'].includes(type)) {
    return NextResponse.json({ error: 'Invalid project type' }, { status: 400 })
  }
  if (typeof source_task_id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(source_task_id)) {
    return NextResponse.json({ error: 'source_task_id required' }, { status: 400 })
  }

  const admin = adminClient()

  const { error: profileErr } = await ensureProfile(
    user.id, user.email || '',
    user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'User',
    user.user_metadata?.avatar_url || user.user_metadata?.picture || '',
  )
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
