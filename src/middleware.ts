import { type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    // Skip Next's own static output AND anything under /public that is
    // served as a plain file. The featured-chart previews on the homepage
    // are iframes pointing at /charts/*.html — without `html` listed here
    // each one dragged a full Supabase Auth round-trip along with it
    // before the static file could be served.
    '/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico|html|txt|css|js|mjs|map|json|woff|woff2|ttf|otf)$).*)',
  ],
}
