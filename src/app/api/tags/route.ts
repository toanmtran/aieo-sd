import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

// Public anon client — tags are readable by everyone (RLS: select using true)
// Using a plain anon client avoids any cookie/SSR issues.
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

// GET /api/tags?q=env&limit=8
// Returns tags whose name contains q, sorted by task_count desc.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const q = searchParams.get('q')?.toLowerCase().trim() || ''
  const limit = Math.min(parseInt(searchParams.get('limit') || '8'), 20)

  let query = supabase
    .from('tags')
    .select('id, name, task_count')
    .order('task_count', { ascending: false })
    .limit(limit)

  if (q) {
    query = query.ilike('name', `%${q}%`)
  }

  const { data, error } = await query

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data || [])
}
