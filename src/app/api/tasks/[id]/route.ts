import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { MAX_TASK_PROMPT_WORDS } from '@/lib/utils'
import { countWords } from '@/lib/word-count'
import { NextResponse } from 'next/server'

const MAX_OWNER_EDITS_PER_TASK = 50  // lifetime cap on personal edits (excludes accepted contributions)

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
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
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json()
  const { type, prompt, diagram_image_url, diagram_code, visibility, tags } = body
  const promptText = prompt !== undefined && typeof prompt === 'string' ? prompt.trim() : undefined

  if (type && !['task1', 'task2'].includes(type)) {
    return NextResponse.json({ error: 'Invalid task type' }, { status: 400 })
  }

  // Task type is permanently locked after creation — cannot be changed by anyone
  // (including admins). Look up by id only so admins also hit this gate.
  if (type) {
    const { data: taskCheck } = await supabase
      .from('tasks')
      .select('type')
      .eq('id', params.id)
      .single()
    if (taskCheck && type !== taskCheck.type) {
      return NextResponse.json({ error: 'Task type cannot be changed after the task has been created' }, { status: 403 })
    }
  }
  if (prompt !== undefined && (!promptText || promptText.length < 20)) {
    return NextResponse.json({ error: 'Prompt too short' }, { status: 400 })
  }
  if (promptText && countWords(promptText) > MAX_TASK_PROMPT_WORDS) {
    return NextResponse.json({ error: `Prompt must be ${MAX_TASK_PROMPT_WORDS} words or fewer` }, { status: 400 })
  }

  // ── Abuse prevention: cap owner's personal edits ───────────────────────────
  // Count task_versions where contribution_id IS NULL (owner's own edits, not
  // accepted contributions). This is database-enforced and survives restarts.
  const { count: ownerEditCount } = await supabase
    .from('task_versions')
    .select('id', { count: 'exact', head: true })
    .eq('task_id', params.id)
    .is('contribution_id', null)

  if ((ownerEditCount ?? 0) >= MAX_OWNER_EDITS_PER_TASK) {
    return NextResponse.json(
      { error: 'You have reached the maximum number of edits for this task.' },
      { status: 429 }
    )
  }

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

  // Compute cleaned tag names before update so we can include in the task row
  let cleanedTagNames: string[] | null = null
  if (Array.isArray(tags) && tags.length > 0) {
    cleanedTagNames = tags
      .slice(0, 10)
      .map((t: string) => String(t).trim().toLowerCase().replace(/\s+/g, ' '))
      .filter((t: string) => t && t.split(' ').length <= 3)
  }

  // Authorization is enforced by RLS: the "Creator can update task" policy
  // matches the owner; the "Admins can update any task" policy (migration 050)
  // matches admins. Filtering by id alone lets both pass.
  const { data, error } = await supabase
    .from('tasks')
    .update({
      ...(type && { type }),
      ...(promptText !== undefined && { prompt: promptText }),
      ...(diagram_image_url !== undefined && { diagram_image_url: diagram_image_url?.trim() || null }),
      ...(diagram_code !== undefined && { diagram_code: diagram_code?.trim() || null }),
      ...(visibility && { visibility }),
      ...(cleanedTagNames !== null && { tags_snapshot: cleanedTagNames }),
    })
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Determine savedTagNames for version snapshot
  let savedTagNames: string[] = cleanedTagNames ?? []

  if (cleanedTagNames && cleanedTagNames.length > 0) {
    // Also maintain task_tags for counts (non-fatal if fails)
    try {
      await supabase
        .from('tags')
        .upsert(cleanedTagNames.map(name => ({ name })), { onConflict: 'name', ignoreDuplicates: true })
      const { data: tagRows } = await supabase
        .from('tags')
        .select('id, name')
        .in('name', cleanedTagNames)
      if (tagRows && tagRows.length > 0) {
        await supabase.from('task_tags').delete().eq('task_id', params.id)
        await supabase
          .from('task_tags')
          .insert(tagRows.map((tag: { id: string }) => ({ task_id: params.id, tag_id: tag.id })))
        savedTagNames = tagRows.map((t: { name: string }) => t.name)
      }
    } catch (tagErr) {
      console.error('[Aieo] Tag update failed (non-fatal):', tagErr)
    }
  } else if (!cleanedTagNames) {
    // No tags in request — read current from tasks.tags_snapshot for version record
    savedTagNames = data.tags_snapshot ?? []
  }

  // Create new version
  try {
    const { data: lastVersion } = await supabase
      .from('task_versions')
      .select('version_number')
      .eq('task_id', params.id)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle()

    const nextVersionNumber = (lastVersion?.version_number ?? 0) + 1

    await supabase.from('task_versions').insert({
      task_id: params.id,
      version_number: nextVersionNumber,
      created_by: user.id,
      contribution_id: null,
      type: data.type,
      prompt: data.prompt,
      diagram_code: data.diagram_code,
      diagram_image_url: data.diagram_image_url,
      tags_snapshot: savedTagNames,
    })
  } catch (vErr) {
    console.error('[Aieo] Version creation failed (non-fatal):', vErr)
  }

  return NextResponse.json(data)
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rlDel = rateLimit(`task-delete-${user.id}`, 10, 3600_000)
  if (!rlDel.success) {
    return NextResponse.json({ error: 'Too many deletions. Please try again later.' }, { status: 429 })
  }

  // RLS gates this: owner via "Creator can delete non-system task", admin
  // via "Admins can delete any non-system task" (migration 050).
  const { error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', params.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
