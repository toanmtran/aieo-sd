import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only teachers (creator or co-teachers) can add members
  const { data: membership } = await supabase
    .from('class_members')
    .select('role')
    .eq('class_id', params.id)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'teacher') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rl = rateLimit(`class-member-${user.id}`, 30, 3600_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many member changes. Please try again later.' }, { status: 429 })
  }

  const body = await request.json()
  const { email, role = 'student' } = body

  if (!email) return NextResponse.json({ error: 'Email required' }, { status: 400 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('email', email.trim().toLowerCase())
    .single()

  if (!profile) {
    return NextResponse.json({ error: 'User not found. They must sign up first.' }, { status: 404 })
  }

  const { error } = await supabase.from('class_members').insert({
    class_id: params.id,
    user_id: profile.id,
    role: role === 'teacher' ? 'teacher' : 'student',
  } as any)

  if (error) return NextResponse.json({ error: 'Already a member or failed' }, { status: 400 })
  return NextResponse.json({ success: true })
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Only teachers (creator or co-teachers) can remove members
  const { data: membership } = await supabase
    .from('class_members')
    .select('role')
    .eq('class_id', params.id)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'teacher') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const userId = searchParams.get('userId')
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })

  const { error } = await supabase
    .from('class_members')
    .delete()
    .eq('class_id', params.id)
    .eq('user_id', userId)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
