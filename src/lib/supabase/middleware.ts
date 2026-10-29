import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const maintenance = process.env.MAINTENANCE_MODE === 'true'

  // ─── Session refresh ────────────────────────────────────────────────
  // getSession() reads the JWT out of the request cookies and only goes
  // to the network when the access token has actually expired — in which
  // case it refreshes and the setAll callback above writes the new
  // cookies back. getUser() instead calls the Auth server on EVERY
  // request to re-verify the token.
  //
  // That verification cost 0.4-1.2s per request even when Supabase was
  // healthy, and it ran on every page, every API route, and every static
  // file the matcher didn't exclude — so a single logged-in homepage load
  // paid it four times (once for the page, once per chart iframe) before
  // anything could render. Nothing below consumes the result unless
  // maintenance mode is on, so that cost bought nothing.
  //
  // The maintenance gate is the one place here that makes a real
  // authorization decision, so it still uses the server-verified
  // getUser() — but only when maintenance mode is actually enabled.
  if (!maintenance) {
    await supabase.auth.getSession()
    return supabaseResponse
  }

  const { data: { user } } = await supabase.auth.getUser()

  // ─── Maintenance gate ───────────────────────────────────────────────
  // Controlled by the MAINTENANCE_MODE env var on Render. When "true",
  // every visitor is redirected to /maintenance. Set MAINTENANCE_ALLOW_ADMINS
  // to "false" to block admins too; otherwise admins (profiles.is_admin)
  // still get through. Changing either var restarts the service.
  const pathname = request.nextUrl.pathname
  // The maintenance page and auth routes stay reachable, so an allowed
  // admin can still sign in and be recognised.
  const exempt = pathname === '/maintenance' || pathname.startsWith('/auth')

  if (!exempt) {
    const allowAdmins = process.env.MAINTENANCE_ALLOW_ADMINS !== 'false'
    let isAdmin = false
    if (allowAdmins && user) {
      const { data } = await supabase.rpc('is_app_admin')
      isAdmin = data === true
    }

    if (!isAdmin) {
      const url = request.nextUrl.clone()
      url.pathname = '/maintenance'
      url.search = ''
      return NextResponse.redirect(url)
    }
  }

  return supabaseResponse
}
