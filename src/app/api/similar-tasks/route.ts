import { NextResponse } from 'next/server'
import { getEmbedding, toVectorLiteral } from '@/lib/embeddings'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Embedding generation is expensive (external API call) — tight rate limit
  const rl = rateLimit(`similar-tasks-${user.id}`, 10, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many similarity searches. Please wait a moment.' }, { status: 429 })
  }

  const { searchParams } = new URL(request.url)
  const q = searchParams.get('q')?.trim()
  const type = searchParams.get('type')

  if (!q || q.length < 10 || !type || !['task1', 'task2'].includes(type)) {
    return NextResponse.json({ results: [] })
  }

  try {
    const embedding = await getEmbedding(q)

    const { data, error } = await supabase.rpc('find_similar_tasks', {
      query_embedding: toVectorLiteral(embedding),
      task_type: type,
      match_count: 5,
      similarity_threshold: 0.25,
    })

    if (error) {
      console.error('[similar-tasks] RPC error:', error)
      return NextResponse.json({ results: [] })
    }

    return NextResponse.json({ results: data || [] })
  } catch (e) {
    console.error('[similar-tasks] Error:', e)
    return NextResponse.json({ results: [] })
  }
}
