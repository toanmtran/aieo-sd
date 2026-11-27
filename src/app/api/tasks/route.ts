import { readJsonObject } from '@/lib/http'
import { saveTaskRevision, revisionErrorStatus } from '@/lib/tasks/revisions'
import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { parseTaskInput } from '@/lib/tasks/input'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const type = searchParams.get('type')
  const requestedLimit = Number(searchParams.get('limit') ?? 10)
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.floor(requestedLimit), 50)) : 10

  const supabase = await createServerSupabaseClient()
  let query = supabase
    .from('tasks')
    .select('*, creator:profiles(display_name, avatar_url)')
    .eq('visibility', 'public')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (type && ['task1', 'task2'].includes(type)) {
    query = query.eq('type', type)
  }

  const { data, error } = await query

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

// ── Task creation limits ─────────────────────────────────────────────────────
// Regular users: 10 tasks/day, 90s cooldown between creations
// Elevated users (team + admins): 50 tasks/day, 30s cooldown
const REGULAR_DAILY_LIMIT = 10
const ELEVATED_DAILY_LIMIT = 50
const REGULAR_COOLDOWN_SECONDS = 90
const ELEVATED_COOLDOWN_SECONDS = 30
const BURST_LIMIT_PER_MINUTE = 3  // hard cap for everyone, even elevated

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ── Layer 1: per-minute burst limit (in-memory, applies to everyone) ───────
  const rlBurst = rateLimit(`task-create-burst-${user.id}`, BURST_LIMIT_PER_MINUTE, 60_000)
  if (!rlBurst.success) {
    return NextResponse.json(
      { error: 'You are creating tasks too quickly. Please wait a moment.' },
      { status: 429 }
    )
  }

  // ── Layer 2: check if user is elevated (team member) ───────────────────────
  const { data: isElevated } = await supabase.rpc('is_elevated_user')
  const dailyLimit = isElevated ? ELEVATED_DAILY_LIMIT : REGULAR_DAILY_LIMIT
  const cooldownSeconds = isElevated ? ELEVATED_COOLDOWN_SECONDS : REGULAR_COOLDOWN_SECONDS

  // ── Layer 3: daily task count (database-enforced) ──────────────────────────
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)

  const { count: todayCount } = await supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('creator_id', user.id)
    .gte('created_at', todayStart.toISOString())

  if ((todayCount ?? 0) >= dailyLimit) {
    return NextResponse.json(
      { error: `You have reached the daily limit of ${dailyLimit} tasks. Please try again tomorrow.` },
      { status: 429 }
    )
  }

  // ── Layer 4: cooldown since last task creation (database-enforced) ─────────
  const { data: lastTask } = await supabase
    .from('tasks')
    .select('created_at')
    .eq('creator_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lastTask) {
    const elapsed = (Date.now() - new Date(lastTask.created_at).getTime()) / 1000
    if (elapsed < cooldownSeconds) {
      const wait = Math.ceil(cooldownSeconds - elapsed)
      return NextResponse.json(
        { error: `Please wait ${wait} seconds before creating another task.` },
        { status: 429 }
      )
    }
  }

  const body = await readJsonObject(request)
  const parsed = parseTaskInput(body)
  if (parsed.error !== null) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const promptText = parsed.data.prompt!
  const { data, error } = await saveTaskRevision(supabase, null, 'create', { ...parsed.data })
  if (error) return NextResponse.json({ error: error.message }, { status: revisionErrorStatus(error) })

  // Generate and store embedding for semantic similarity search (non-fatal)
  try {
    const { getEmbedding, toVectorLiteral } = await import('@/lib/embeddings')
    const embedding = await getEmbedding(promptText)
    const serviceClient = createServiceRoleClient()
    const { error: embErr } = await serviceClient
      .from('tasks')
      .update({ embedding: toVectorLiteral(embedding) })
      .eq('id', data.id)
      .eq('prompt', promptText)
    if (embErr) console.error('[Aieo] Embedding store failed:', embErr.message)
  } catch (embErr) {
    console.error('[Aieo] Embedding generation failed (non-fatal):', embErr)
  }

  return NextResponse.json(data, { status: 201 })
}
