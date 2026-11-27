import { parseWritingInput } from '@/lib/workspace/writing-input'
import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`writing-save-${user.id}`, 120, 60_000) // 120 saves/min
  if (!rl.success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const body = await readJsonObject(request)
  const { project_id } = body
  if (typeof project_id !== 'string' || !project_id) return NextResponse.json({ error: 'project_id required' }, { status: 400 })
  const parsed = parseWritingInput(body)
  if (parsed.error !== null) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const { data, error } = await supabase
    .from('writing_boxes')
    .insert({
      project_id, box_order: 0, title: '', content_html: '', mode: 'editing',
      ...parsed.data,
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}
