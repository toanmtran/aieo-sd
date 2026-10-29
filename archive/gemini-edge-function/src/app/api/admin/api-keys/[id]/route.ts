import { NextResponse } from 'next/server'
import { requireAdmin } from '../../_lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// PATCH /api/admin/api-keys/[id]   { name?: string, retired?: boolean }
// Rename or retire an API key. Retirement is a soft-delete: the row stays
// so historical call rows still reference it; new fingerprints will get
// a fresh row via admin_register_api_key.
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } },
) {
  const gate = await requireAdmin()
  if (!gate.ok) return gate.response
  const { service } = gate

  let body: { name?: unknown; retired?: unknown }
  try { body = await request.json() } catch { body = {} }

  const update: Record<string, unknown> = {}
  if (typeof body.name === 'string') {
    const trimmed = body.name.trim()
    if (!trimmed) return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 })
    if (trimmed.length > 80) return NextResponse.json({ error: 'Name too long (max 80)' }, { status: 400 })
    update.name = trimmed
  }
  if (typeof body.retired === 'boolean') {
    update.retired_at = body.retired ? new Date().toISOString() : null
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
  }

  const { data, error } = await service
    .from('api_keys')
    .update(update)
    .eq('id', params.id)
    .select('id, name, retired_at')
    .maybeSingle()

  if (error) {
    console.error('[admin/api-keys PATCH] error', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return NextResponse.json({ key: data })
}
