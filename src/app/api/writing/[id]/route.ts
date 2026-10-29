import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('writing_boxes')
    .select('*')
    .eq('id', params.id)
    .single()

  if (error) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(data)
}

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`writing-update-${user.id}`, 60, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many updates. Please wait a moment.' }, { status: 429 })
  }

  const body = await request.json()

  if (body.content_html && body.content_html.length > 100_000) {
    return NextResponse.json({ error: 'Content too large' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('writing_boxes')
    .update({
      ...(body.title !== undefined && { title: (body.title || '').slice(0, 100) }),
      ...(body.content_html !== undefined && { content_html: body.content_html }),
      ...(body.mode && { mode: body.mode }),
      ...(body.box_order !== undefined && { box_order: body.box_order }),
    })
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
