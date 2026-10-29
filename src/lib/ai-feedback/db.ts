// The worker's service-role Supabase client. It bypasses RLS: only the
// worker and its helpers, all server side, use it.
import { createClient } from '@supabase/supabase-js'

/* eslint-disable @typescript-eslint/no-explicit-any */
const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  process.env.SUPABASE_URL?.trim() ||
  ''
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || ''
// Lazily-built service-role client. We defer construction until first
// use so the Next.js build (which loads this module to type-check the
// route handler) doesn't crash when env vars aren't set at build time.
// Typed as `any` — keeping types strict would require porting every
// call site in this file to typed Supabase generics.
let _supabase: any = null
function getSupabase(): any {
  if (_supabase) return _supabase
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error(
      'ai-feedback worker misconfigured: NEXT_PUBLIC_SUPABASE_URL and ' +
        'SUPABASE_SERVICE_ROLE_KEY must be set in the runtime env.',
    )
  }
  _supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  return _supabase
}
// Most call sites use the existing `supabase` identifier; expose it as a
// Proxy so the original code paths work unchanged.
export const supabase: any = new Proxy(
  {},
  {
    get(_target, prop) {
      const client = getSupabase()
      const value = client[prop as string]
      return typeof value === 'function' ? value.bind(client) : value
    },
  },
)
