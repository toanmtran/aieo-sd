import { parseWritingInput } from '@/lib/workspace/writing-input'
import { readJsonObject } from '@/lib/http'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rateLimit } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'

export async function GET(
  request: Request,
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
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
  { params: routeParams }: { params: Promise<{ id: string }> }
) {
  const params = await routeParams
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = rateLimit(`writing-update-${user.id}`, 60, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many updates. Please wait a moment.' }, { status: 429 })
  }

  const body = await readJsonObject(request)

  const parsed = parseWritingInput(body)
  if (parsed.error !== null) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (!Object.keys(parsed.data).length) return NextResponse.json({ error: 'No changes supplied' }, { status: 400 })

  const { data, error } = await supabase
    .from('writing_boxes')
    .update(parsed.data)
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
