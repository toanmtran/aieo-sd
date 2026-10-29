import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data } = await supabase
    .from('classes')
    .select('*')
    .or(`creator_id.eq.${user.id}`)
    .order('created_at', { ascending: false })

  return NextResponse.json(data || [])
}

export async function POST(request: Request) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`class-create-${user.id}`, 5, 3600_000)
  if (!rl.success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const body = await request.json()
  if (!body.name?.trim()) {
    return NextResponse.json({ error: 'Name required' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('classes')
    .insert({
      name: body.name.trim().slice(0, 100),
      description: (body.description || '').trim().slice(0, 500),
      creator_id: user.id,
    } as any)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Auto-add creator as teacher
  await supabase.from('class_members').insert({
    class_id: data.id,
    user_id: user.id,
    role: 'teacher',
  } as any)

  return NextResponse.json(data, { status: 201 })
}
