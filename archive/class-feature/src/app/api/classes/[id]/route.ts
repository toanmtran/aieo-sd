import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('classes')
    .select('*, creator:profiles(display_name, avatar_url)')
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

  const rl = rateLimit(`class-update-${user.id}`, 20, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many updates. Please wait a moment.' }, { status: 429 })
  }

  const body = await request.json()
  const { data, error } = await supabase
    .from('classes')
    .update({
      ...(body.name && { name: body.name.trim() }),
      ...(body.description !== undefined && { description: body.description.trim() }),
    } as any)
    .eq('id', params.id)
    .eq('creator_id', user.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`class-delete-${user.id}`, 10, 3600_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many deletions. Please try again later.' }, { status: 429 })
  }

  const { error } = await supabase
    .from('classes')
    .delete()
    .eq('id', params.id)
    .eq('creator_id', user.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
