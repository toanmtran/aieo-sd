import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { MAX_TASK_PROMPT_WORDS } from '@/lib/utils'
import { countWords } from '@/lib/word-count'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const type = searchParams.get('type')
  const limit = Math.min(parseInt(searchParams.get('limit') || '10'), 50)

  const supabase = createServerSupabaseClient()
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
  const supabase = createServerSupabaseClient()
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

  const body = await request.json()
  const { type, prompt, visibility, diagram_image_url, diagram_code, tags } = body
  const promptText = typeof prompt === 'string' ? prompt.trim() : ''

  if (!type || !['task1', 'task2'].includes(type)) {
    return NextResponse.json({ error: 'Invalid task type' }, { status: 400 })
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

  // Compute cleaned tag names before task insert so we can store them immediately
  const cleanedTagNames: string[] = tags
    .slice(0, 10)
    .map((t: string) =>
      String(t).trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s+$/, '')
    )
    .filter((t: string) => t && t.split(' ').length <= 3)

  const { data, error } = await supabase
    .from('tasks')
    .insert({
      creator_id: user.id,
      type,
      prompt: promptText,
      visibility: visibility === 'private' ? 'private' : 'public',
      diagram_image_url: diagram_image_url?.trim() || null,
      diagram_code: diagram_code?.trim() || null,
      tags_snapshot: cleanedTagNames,
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Also maintain task_tags for counts/discovery (non-fatal if fails)
  let savedTagNames: string[] = cleanedTagNames

  if (cleanedTagNames.length > 0) {
    try {
      await supabase
        .from('tags')
        .upsert(
          cleanedTagNames.map(name => ({ name })),
          { onConflict: 'name', ignoreDuplicates: true }
        )
      const { data: tagRows } = await supabase
        .from('tags')
        .select('id, name')
        .in('name', cleanedTagNames)
      if (tagRows && tagRows.length > 0) {
        await supabase
          .from('task_tags')
          .insert(tagRows.map((tag: { id: string; name: string }) => ({ task_id: data.id, tag_id: tag.id })))
        savedTagNames = tagRows.map((t: { name: string }) => t.name)
      }
    } catch (tagErr) {
      console.error('[Aieo] Tag insertion failed (non-fatal):', tagErr)
    }
  }

  // Create initial version (version 1)
  try {
    await supabase.from('task_versions').insert({
      task_id: data.id,
      version_number: 1,
      created_by: user.id,
      type: data.type,
      prompt: data.prompt,
      diagram_code: data.diagram_code,
      diagram_image_url: data.diagram_image_url,
      tags_snapshot: savedTagNames,
    })
  } catch (vErr) {
    console.error('[Aieo] Version creation failed (non-fatal):', vErr)
  }

  // Generate and store embedding for semantic similarity search (non-fatal)
  try {
    const { getEmbedding, toVectorLiteral } = await import('@/lib/embeddings')
    const embedding = await getEmbedding(promptText)
    const serviceClient = createServiceRoleClient()
    const { error: embErr } = await serviceClient
      .from('tasks')
      .update({ embedding: toVectorLiteral(embedding) })
      .eq('id', data.id)
    if (embErr) console.error('[Aieo] Embedding store failed:', embErr.message)
  } catch (embErr) {
    console.error('[Aieo] Embedding generation failed (non-fatal):', embErr)
  }

  return NextResponse.json(data, { status: 201 })
}
