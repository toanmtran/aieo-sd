import { authReturnPath } from '@/lib/auth-redirect'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'

// Resolve the public origin to redirect to after OAuth.
//
// On Render, the Node process binds to localhost:10000 and traffic is
// terminated by Render's edge proxy. `new URL(request.url).origin` then
// reports `http://localhost:10000`, which is the internal binding —
// useless for the user's browser. Prefer (in order):
//   1. NEXT_PUBLIC_SITE_URL  (explicit canonical, e.g. https://aieo.space)
//   2. X-Forwarded-Host + X-Forwarded-Proto (set by Render's proxy)
//   3. request.url's own origin (correct in local dev)
function resolvePublicOrigin(request: NextRequest): string {
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, '')
  if (fromEnv) return fromEnv
  const fwdHost = request.headers.get('x-forwarded-host')
  const fwdProto = request.headers.get('x-forwarded-proto') || 'https'
  if (fwdHost) return `${fwdProto}://${fwdHost}`
  return new URL(request.url).origin
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const origin = resolvePublicOrigin(request)
  const code = searchParams.get('code')

  const nextCookie = request.cookies.get('nextPath')?.value
  const next = authReturnPath(nextCookie, searchParams.get('next'))

  if (code) {
    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      // Sync avatar_url + display_name from latest Google metadata on every login.
      // The handle_new_user DB trigger only fires on first signup (INSERT), so
      // profile pictures would otherwise be stuck on the original value forever.
      const meta = data.user.user_metadata
      const avatarUrl = meta?.avatar_url ?? meta?.picture ?? ''
      const displayName = meta?.full_name ?? meta?.name ?? data.user.email?.split('@')[0] ?? ''

      // Grant the starting subscription + credits and send the welcome
      // message here rather than from a trigger inside GoTrue's signup
      // transaction (see migrations 052 and 064). Both RPCs are idempotent
      // and derive the user from auth.uid(), so running them on every
      // login costs a no-op round-trip and self-heals any account whose
      // first attempt failed.
      //
      // The calls are independent, so run them together — this adds no
      // serial latency to the redirect. allSettled: none is worth failing
      // a successful sign-in over.
      await Promise.allSettled([
        supabase
          .from('profiles')
          .update({ avatar_url: avatarUrl, display_name: displayName })
          .eq('id', data.user.id),
        supabase.rpc('ensure_profile_entitlements'),
        supabase.rpc('deliver_welcome_message'),
      ])

      const response = NextResponse.redirect(`${origin}${next}`)
      response.cookies.delete('nextPath')
      return response
    }
  }

  // Auth error — redirect to home
  return NextResponse.redirect(`${origin}/?error=auth`)
}
