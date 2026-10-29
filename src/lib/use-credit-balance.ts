'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

// A subscriber's credit balance, kept current; null while it's unknown and
// for anyone not subscribed. It's read through get_my_profile(), since
// credits aren't readable from the profiles table (migration 061), and read
// again whenever realtime reports a change to the user's profile row (the
// worker's charges, another tab). Whoever learns the new balance first (an
// AI review or chat reply reports it) can set it directly.
export function useCreditBalance(
  userId: string | undefined,
  isSubscribed: boolean,
): [number | null, (balance: number) => void] {
  const [balance, setBalance] = useState<number | null>(null)

  useEffect(() => {
    if (!userId || !isSubscribed) { setBalance(null); return }
    const supabase = createClient()
    let cancelled = false
    const read = async () => {
      const { data } = await supabase.rpc('get_my_profile')
      if (!cancelled && typeof data?.credits === 'number') setBalance(data.credits)
    }
    read()
    const channel = supabase
      .channel(`profile-credits-${userId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` }, () => { read() })
      .subscribe()
    return () => {
      cancelled = true
      try { supabase.removeChannel(channel) } catch { /* already gone */ }
    }
  }, [userId, isSubscribed])

  return [balance, setBalance]
}
