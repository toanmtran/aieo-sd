import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { MAX_TASK_PROMPT_WORDS } from '@/lib/utils'
import { countWords } from '@/lib/word-count'
import { NextResponse } from 'next/server'

// ── Abuse-prevention constants ───────────────────────────────────────────────
const MAX_PENDING_PER_USER_PER_TASK = 1   // only 1 pending request at a time per task
const MAX_TOTAL_PER_USER_PER_TASK   = 20  // lifetime cap (pending + accepted + declined)
const COOLDOWN_SECONDS              = 60  // min seconds between submissions to same task
const RATE_LIMIT_PER_MINUTE         = 5   // max submissions across ALL tasks per minute
const RATE_LIMIT_PER_HOUR           = 20  // max submissions across ALL tasks per hour

export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: task } = await supabase
    .from('tasks')
    .select('creator_id')
    .eq('id', params.id)
    .single()

  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })

  let query = supabase
    .from('task_contributions')
    .select('*, contributor:profiles!contributor_id(id, display_name, avatar_url)')
    .eq('task_id', params.id)
    .order('created_at', { ascending: false })

  // Owners and admins see all contributions; everyone else sees only their own.
  const { data: isAdmin } = await supabase.rpc('is_app_admin')
  if (task.creator_id !== user.id && !isAdmin) {
    query = query.eq('contributor_id', user.id)
  }

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data || [])
}

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ── Rate limiting (in-memory, per serverless instance) ─────────────────────
  // Layer 1: per-minute global rate limit for this user
  const rlMin = rateLimit(`contrib-min-${user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)
  if (!rlMin.success) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute before trying again.' },
      { status: 429 }
    )
  }
  // Layer 2: per-hour global rate limit for this user
  const rlHour = rateLimit(`contrib-hour-${user.id}`, RATE_LIMIT_PER_HOUR, 3_600_000)
  if (!rlHour.success) {
    return NextResponse.json(
      { error: 'You have reached the hourly limit for update requests. Please try again later.' },
      { status: 429 }
    )
  }

  const { data: task } = await supabase
    .from('tasks')
    .select('creator_id, type, workspace_count')
    .eq('id', params.id)
    .single()

  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })
  if (task.creator_id === user.id) {
    return NextResponse.json({ error: 'You cannot submit a request to your own task' }, { status: 403 })
  }

  // ── Database-enforced abuse prevention ─────────────────────────────────────
  // These checks survive serverless restarts and multi-instance deployments.

  // Layer 3: only 1 pending contribution per user per task
  const { count: pendingCount } = await supabase
    .from('task_contributions')
    .select('id', { count: 'exact', head: true })
    .eq('task_id', params.id)
    .eq('contributor_id', user.id)
    .eq('status', 'pending')

  if ((pendingCount ?? 0) >= MAX_PENDING_PER_USER_PER_TASK) {
    return NextResponse.json(
      { error: 'You already have a pending update request for this task. Please wait for it to be reviewed.' },
      { status: 409 }
    )
  }

  // Layer 4: lifetime cap per user per task
  const { count: totalCount } = await supabase
    .from('task_contributions')
    .select('id', { count: 'exact', head: true })
    .eq('task_id', params.id)
    .eq('contributor_id', user.id)

  if ((totalCount ?? 0) >= MAX_TOTAL_PER_USER_PER_TASK) {
    return NextResponse.json(
      { error: 'You have reached the maximum number of update requests for this task.' },
      { status: 409 }
    )
  }

  // Layer 5: cooldown — min time since last submission to this task
  const { data: lastContrib } = await supabase
    .from('task_contributions')
    .select('created_at')
    .eq('task_id', params.id)
    .eq('contributor_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lastContrib) {
    const elapsed = (Date.now() - new Date(lastContrib.created_at).getTime()) / 1000
    if (elapsed < COOLDOWN_SECONDS) {
      const wait = Math.ceil(COOLDOWN_SECONDS - elapsed)
      return NextResponse.json(
        { error: `Please wait ${wait} seconds before submitting another update request for this task.` },
        { status: 429 }
      )
    }
  }

  // ── Input validation ───────────────────────────────────────────────────────
  const body = await request.json()
  const { type, prompt, diagram_code, diagram_image_url, tags } = body
  const promptText = typeof prompt === 'string' ? prompt.trim() : ''

  if (!type || !['task1', 'task2'].includes(type)) {
    return NextResponse.json({ error: 'Invalid task type' }, { status: 400 })
  }

  // Task type is permanently locked — contributors cannot change it either
  if (type !== task.type) {
    return NextResponse.json({ error: 'Task type cannot be changed' }, { status: 403 })
  }
  if (!promptText || promptText.length < 20) {
    return NextResponse.json({ error: 'Prompt too short' }, { status: 400 })
  }
  if (countWords(promptText) > MAX_TASK_PROMPT_WORDS) {
    return NextResponse.json({ error: `Prompt must be ${MAX_TASK_PROMPT_WORDS} words or fewer` }, { status: 400 })
  }
  if (promptText.length > 5000) {
    return NextResponse.json({ error: 'Prompt too long' }, { status: 400 })
  }
  if (!Array.isArray(tags) || tags.length === 0) {
    return NextResponse.json({ error: 'At least one tag is required' }, { status: 400 })
  }

  const cleanedTags = tags
    .slice(0, 10)
    .map((t: string) => String(t).trim().toLowerCase().replace(/\s+/g, ' '))
    .filter((t: string) => t && t.split(' ').length <= 3)

  const { data, error } = await supabase
    .from('task_contributions')
    .insert({
      task_id: params.id,
      contributor_id: user.id,
      status: 'pending',
      type,
      prompt: promptText,
      diagram_code: diagram_code?.trim() || null,
      diagram_image_url: diagram_image_url?.trim() || null,
      tags_snapshot: cleanedTags,
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}
