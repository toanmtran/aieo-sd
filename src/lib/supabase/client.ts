import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'

// ─── Singleton ────────────────────────────────────────────────────────────────
// One client per tab prevents lock contention between component instances.
// Typed as SupabaseClient<any> so that TypeScript 5's ReturnType inference does
// not collapse unregistered table generics to `never`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _client: SupabaseClient<any> | null = null

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createClient(): SupabaseClient<any> {
  if (_client) return _client

  // Use @supabase/ssr's createBrowserClient so the session lives in cookies,
  // not localStorage. This is CRITICAL for server-side auth: our API routes
  // and middleware read the session from cookies via createServerClient. If
  // the browser only wrote to localStorage (as plain @supabase/supabase-js
  // does), the server would see stale/missing cookies after the first token
  // refresh — causing 401 Unauthorized on every authenticated API call.
  _client = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        // ── Lock override ───────────────────────────────────────────────────
        // Edge / Firefox "Tracking Prevention" blocks navigator.locks for
        // requests toward the Supabase domain.  @supabase/gotrue-js uses
        // navigator.locks to serialise token refreshes; when it is blocked
        // the library waits 5 s then forcefully recovers — leaving
        // auth.uid() = null for that entire window, which makes every RLS
        // policy return zero rows ("Start Work" re-appears even though the
        // workspace exists).
        //
        // The singleton above guarantees only one client exists, so there is
        // no concurrent-refresh race that the lock was protecting against.
        lock: async <R,>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> => fn(),
      },
    }
  )

  return _client
}
