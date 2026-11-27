import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'

export async function createServerSupabaseClient() {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // Server Component — ignore
          }
        },
      },
    }
  )
}

/**
 * A true service-role client.
 *
 * IMPORTANT: this MUST use `@supabase/supabase-js`'s createClient — NOT
 * `@supabase/ssr`'s createServerClient. The SSR variant reads the user's
 * session from cookies and uses the user's JWT as the Authorization
 * header, even when you pass the service-role key as the supabaseKey
 * argument (the service-role key only ends up in the `apikey` header in
 * that path). PostgREST then sets the Postgres role to `authenticated`,
 * which means RLS applies AND any operation that hasn't been explicitly
 * granted to `authenticated` fails with 42501 ("permission denied").
 *
 * Using @supabase/supabase-js with no cookies/sessions guarantees the
 * service-role key is sent as both `apikey` AND `Authorization`, so
 * PostgREST sets the Postgres role to `service_role` — bypassing RLS
 * and giving full table access (subject to GRANTs, which the migrations
 * set explicitly for service_role).
 */
export function createServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        // No session persistence — every request stands on its own.
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: {
        // Defence-in-depth: even if some library tried to swap in a user
        // token, the explicit Authorization header forces service_role.
        headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY!}` },
      },
    }
  )
}
