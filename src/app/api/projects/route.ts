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

  const body = await request.json()
  const { type, source_task_id } = body

  if (!type || !['task_edit', 'writing'].includes(type)) {
    return NextResponse.json({ error: 'Invalid project type' }, { status: 400 })
  }
  if (!source_task_id) {
    return NextResponse.json({ error: 'source_task_id required' }, { status: 400 })
  }

  const admin = adminClient()

  // In parallel: make sure the profile row exists (satisfies the FK on
  // projects.creator_id), and snapshot the question at workspace creation
  // time so the workspace has a stable copy even if the question is later
  // edited or deleted.
  const [{ error: profileErr }, { data: taskData }, { data: latestVer }] = await Promise.all([
    ensureProfile(
      user.id,
      user.email!,
      user.user_metadata?.full_name || user.user_metadata?.name || user.email!.split('@')[0],
      user.user_metadata?.avatar_url || user.user_metadata?.picture || '',
    ),
    admin.from('tasks').select('short_id').eq('id', source_task_id).single(),
    admin.from('task_versions')
      .select('id, version_number, type, prompt, diagram_code, diagram_image_url, tags_snapshot')
      .eq('task_id', source_task_id)
      .order('version_number', { ascending: false })
      .limit(1)
      .single(),
  ])
  if (profileErr) return NextResponse.json({ error: 'Profile error: ' + profileErr }, { status: 500 })

  const questionSnapshot = (latestVer && taskData) ? {
    type: latestVer.type,
    prompt: latestVer.prompt,
    diagram_code: latestVer.diagram_code ?? null,
    diagram_image_url: latestVer.diagram_image_url ?? null,
    tags_snapshot: latestVer.tags_snapshot ?? [],
    version_number: latestVer.version_number,
    task_short_id: taskData.short_id,
  } : null

  const { data, error } = await admin
    .from('projects')
    .insert({
      type,
      source_task_id,
      creator_id: user.id,
      question_version_id: latestVer?.id ?? null,
      question_snapshot: questionSnapshot,
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await Promise.all([
    admin.from('project_contributors').insert({ project_id: data.id, user_id: user.id, role: 'owner' }),
    admin.from('writing_boxes').insert({ project_id: data.id, box_order: 0 }),
  ])

  return NextResponse.json(data, { status: 201 })
}
