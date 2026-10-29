'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { User, AuthChangeEvent, Session } from '@supabase/supabase-js'
import type { Profile } from '@/types/database'

interface AuthContextType {
  user: User | null
  profile: Profile | null
  loading: boolean
  signInWithGoogle: (nextPath?: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  signInWithGoogle: async () => {},
  signOut: async () => {},
})

// Profile lookups get a timeout and a few retries, so a genuine network
// blip costs a late avatar rather than a missing one.
const PROFILE_ATTEMPT_TIMEOUT_MS = 8000
const PROFILE_RETRY_DELAYS_MS = [500, 1500, 4000]

// The profile this browser last loaded, shown straight away on the next
// visit (name, avatar, the sidebar's admin link) while a fresh copy loads,
// instead of after a database round trip. It only decides what the page
// shows: every admin read is checked in the database. Cleared on sign-out.
const PROFILE_CACHE_KEY = 'aieo.profile'

function cachedProfile(userId: string): Profile | null {
  try {
    const p = JSON.parse(window.localStorage.getItem(PROFILE_CACHE_KEY) ?? 'null')
    return p && p.id === userId ? (p as Profile) : null
  } catch {
    return null // storage unavailable or unreadable
  }
}

function rememberProfile(p: Profile | null) {
  try {
    if (p) window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(p))
    else window.localStorage.removeItem(PROFILE_CACHE_KEY)
  } catch { /* storage unavailable */ }
}

async function fetchProfileOnce(
  supabase: ReturnType<typeof createClient>,
  userId: string
): Promise<Profile | null> {
  // Through get_my_profile(): a user's email and admin flag aren't readable
  // from the profiles table, not even their own (migration 061). Credits come
  // back too but aren't kept here; the workspace reads its balance itself.
  try {
    const { data } = await Promise.race([
      supabase.rpc('get_my_profile'),
      new Promise<{ data: null }>(resolve =>
        setTimeout(() => resolve({ data: null }), PROFILE_ATTEMPT_TIMEOUT_MS)
      ),
    ]) as { data: (Profile & { credits?: number }) | null }
    if (!data || data.id !== userId) return null
    const { id, email, display_name, avatar_url, created_at, is_admin } = data
    return { id, email, display_name, avatar_url, created_at, is_admin }
  } catch {
    return null
  }
}

async function fetchProfile(supabase: ReturnType<typeof createClient>, userId: string): Promise<Profile | null> {
  const first = await fetchProfileOnce(supabase, userId)
  if (first) return first

  for (const delay of PROFILE_RETRY_DELAYS_MS) {
    await new Promise(resolve => setTimeout(resolve, delay))
    const retry = await fetchProfileOnce(supabase, userId)
    if (retry) return retry
  }
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const supabase = createClient()

  useEffect(() => {
    const getSession = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const currentUser = session?.user ?? null

      // Check for fallback redirect explicitly during initial session fetch
      if (currentUser) {
        const fallbackNext = window.localStorage.getItem('nextPath')
        if (fallbackNext) {
          window.localStorage.removeItem('nextPath')
          if (window.location.pathname !== fallbackNext) {
            window.location.href = fallbackNext
            return
          }
        }
      }

      setUser(currentUser)
      setLoading(false) // don't block on profile fetch
      if (currentUser) {
        const remembered = cachedProfile(currentUser.id)
        if (remembered) setProfile(prev => prev ?? remembered)
        const p = await fetchProfile(supabase, currentUser.id)
        if (p !== null) { setProfile(p); rememberProfile(p) }
      }
    }

    getSession()

    // auth-js runs this callback while holding its internal auth lock, and
    // every Supabase query needs that same lock to read the session. So the
    // callback must not wait on a query: it would deadlock until the query's
    // own timeout, and every other request in the tab would queue behind it.
    // auth-js re-emits SIGNED_IN whenever the tab becomes visible again, so
    // that used to freeze the whole tab for the length of the profile
    // retries (~38s). Update state here and do the Supabase calls after the
    // callback has returned.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event: AuthChangeEvent, session: Session | null) => {
        // TOKEN_REFRESHED means the same user; profile is already loaded, don't re-fetch
        if (event === 'TOKEN_REFRESHED') return

        const currentUser = session?.user ?? null
        setUser(currentUser)
        setLoading(false)
        if (!currentUser) {
          setProfile(null)
          rememberProfile(null)
          return
        }
        const remembered = cachedProfile(currentUser.id)
        if (remembered) setProfile(prev => prev ?? remembered)

        // Check for fallback redirect before doing anything else
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
          const fallbackNext = window.localStorage.getItem('nextPath')
          if (fallbackNext) {
            window.localStorage.removeItem('nextPath')
            if (window.location.pathname !== fallbackNext) {
              window.location.href = fallbackNext
              return
            }
          }
        }

        setTimeout(async () => {
          // On SIGNED_IN, sync avatar_url from the Google identity (it may have changed).
          if (event === 'SIGNED_IN') {
            const freshAvatar =
              currentUser.user_metadata?.avatar_url ||
              currentUser.user_metadata?.picture ||
              null
            if (freshAvatar) {
              supabase
                .from('profiles')
                .update({ avatar_url: freshAvatar })
                .eq('id', currentUser.id)
                .then(() => {}) // intentionally not awaited
            }
          }
          const p = await fetchProfile(supabase, currentUser.id)
          // Only update profile if we got data — don't overwrite a loaded profile with null (timeout)
          if (p !== null) { setProfile(p); rememberProfile(p) }
        }, 0)
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  const signInWithGoogle = async (nextPath?: string) => {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin
    const redirectUrl = `${siteUrl}/auth/callback`
    if (nextPath) {
      document.cookie = `nextPath=${encodeURIComponent(nextPath)}; path=/; max-age=300; SameSite=Lax`
      window.localStorage.setItem('nextPath', nextPath)
    }
    
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: redirectUrl,
        queryParams: { prompt: 'select_account' },
      },
    })
  }

  const signOut = async () => {
    setUser(null)
    setProfile(null)
    rememberProfile(null)
    await supabase.auth.signOut()
    window.location.href = '/'
  }

  return (
    <AuthContext.Provider value={{ user, profile, loading, signInWithGoogle, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
