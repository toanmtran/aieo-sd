'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

// Subscription status gates the "AI usage" sidebar link, the workspace AI
// button, the credits pill and the chat panel. A wrong answer here hides
// paid features from someone who is paying, so the lookup has to fail
// safe. Three ways it used to lie:
//
//   1. Slow        — the query had no timeout, so it could hang forever
//                    and the feature silently never appeared.
//   2. Errored     — a transient failure read as "not subscribed".
//   3. Unauthenticated-yet — the RLS policy on subscriptions is
//                    `user_id = auth.uid()`. If the client hasn't attached
//                    the session yet, the query SUCCEEDS with zero rows,
//                    which is indistinguishable from "no subscription".
//
// So: bound each attempt, retry with backoff, treat failure as *unknown*
// rather than false, and refuse to trust a negative when no session is
// attached. Only positives are cached (with a TTL), which means a false
// negative can never become sticky and a real expiry can't linger.

const ATTEMPT_TIMEOUT_MS = 8_000
const RETRY_DELAYS_MS = [600, 1_800, 5_000]
const CACHE_TTL_MS = 6 * 60 * 60 * 1_000

const cacheKeyFor = (userId: string) => `aieo:subscribed:${userId}`

/** Whether this user was recently confirmed as subscribed, from the cached
 *  positive alone (no query): for deciding what's worth reading ahead. */
export function knownSubscribed(userId: string): boolean {
  try {
    const at = Number(window.localStorage.getItem(cacheKeyFor(userId)))
    return Number.isFinite(at) && at > 0 && Date.now() - at < CACHE_TTL_MS
  } catch {
    return false
  }
}

/** null = unknown; never act on it, keep the previous answer. */
type Verdict = boolean | null

export function useIsSubscribed(userId: string | null | undefined): boolean {
  const [isSubscribed, setIsSubscribed] = useState(false)

  useEffect(() => {
    if (!userId) {
      setIsSubscribed(false)
      return
    }

    const supabase = createClient()
    const cacheKey = cacheKeyFor(userId)
    let cancelled = false

    // Seed from a previously confirmed positive so the link is there on
    // first paint instead of popping in a second later.
    if (knownSubscribed(userId)) setIsSubscribed(true)

    const attempt = async (): Promise<Verdict> => {
      try {
        // Local read — no network unless the token actually expired.
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return null

        const res = await Promise.race([
          supabase
            .from('subscriptions')
            .select('user_id, expires_at')
            .eq('user_id', userId)
            .maybeSingle(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), ATTEMPT_TIMEOUT_MS)
          ),
        ]) as { data: { expires_at: string | null } | null; error: unknown }

        if (res.error) return null
        const row = res.data
        return (
          !!row &&
          (!row.expires_at || new Date(row.expires_at).getTime() > Date.now())
        )
      } catch {
        return null
      }
    }

    ;(async () => {
      let verdict = await attempt()
      for (const delay of RETRY_DELAYS_MS) {
        if (cancelled || verdict !== null) break
        await new Promise(resolve => setTimeout(resolve, delay))
        verdict = await attempt()
      }
      // Still unknown after every retry: leave whatever is on screen
      // rather than asserting a negative we can't stand behind.
      if (cancelled || verdict === null) return

      setIsSubscribed(verdict)
      try {
        if (verdict) window.localStorage.setItem(cacheKey, String(Date.now()))
        else window.localStorage.removeItem(cacheKey)
      } catch { /* storage blocked */ }
    })()

    return () => { cancelled = true }
  }, [userId])

  return isSubscribed
}
