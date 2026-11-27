import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`search-${user.id}`, 30, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many searches. Please wait a moment.' }, { status: 429 })
  }

  const { searchParams } = new URL(request.url)
  const q = searchParams.get('q')?.trim()

  if (!q) {
    return NextResponse.json({ results: [] })
  }

  // Search by short_id or full text
  const { data, error } = await supabase
    .from('tasks')
    .select('id, short_id, type, prompt, visibility, created_at')
    .or(`short_id.eq.${q},search_vector.fts.${q.split(/\s+/).join('&')}`)
    .eq('visibility', 'public')
    .order('created_at', { ascending: false })
    .limit(10)

  if (error) {
    return NextResponse.json({ results: [], error: error.message }, { status: 500 })
  }

  return NextResponse.json({ results: data || [] })
}
