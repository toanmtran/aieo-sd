import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`writing-save-${user.id}`, 120, 60_000) // 120 saves/min
  if (!rl.success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const body = await request.json()
  const { project_id, box_order, title, content_html, mode } = body

  if (!project_id) return NextResponse.json({ error: 'project_id required' }, { status: 400 })

  // Limit content size (prevent abuse)
  if (content_html && content_html.length > 100_000) {
    return NextResponse.json({ error: 'Content too large' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('writing_boxes')
    .insert({
      project_id,
      box_order: box_order || 0,
      title: (title || '').slice(0, 100),
      content_html: content_html || '',
      mode: mode || 'editing',
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}
