import { NextResponse } from 'next/server'
import { requireAdmin } from '../_lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/admin/api-keys
// Returns all known API keys (names only — never the secret).
export async function GET() {
  const gate = await requireAdmin()
  if (!gate.ok) return gate.response
  const { service } = gate

  const { data, error } = await service
    .from('api_keys')
    .select('id, name, key_fingerprint, created_at, retired_at')
    .order('created_at', { ascending: true })

  if (error) {
    console.error('[admin/api-keys] query error', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // Return only the first 8 chars of the fingerprint so the UI can show a
  // disambiguator when names collide, without exposing enough to recompute
  // the secret (which would require finding a SHA-256 preimage anyway).
  const sanitised = (data ?? []).map((k) => ({
    id: k.id,
    name: k.name,
    fingerprint_prefix: typeof k.key_fingerprint === 'string'
      ? k.key_fingerprint.slice(0, 8)
      : '',
    created_at: k.created_at,
    retired_at: k.retired_at,
  }))

  return NextResponse.json({ keys: sanitised })
}
