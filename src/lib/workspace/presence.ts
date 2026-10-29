/**
 * Workspace presence — which members currently have a workspace open.
 *
 * Only one member can edit at a time (see workspace/lock.ts). Presence is
 * what lets the member holding the lock see who else is here, for example
 * someone waiting for it. It uses a Supabase Realtime presence channel
 * keyed by user id, so a member with several tabs open counts once and
 * drops off when their last tab disconnects.
 *
 * Usage from a React component:
 *   const online = useWorkspacePresence(supabase, projectId, me, observer)
 *   // online: everyone else currently in the workspace (never includes me)
 */

import { useEffect, useRef, useState } from 'react'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { getUserColor } from '@/lib/user-colors'

export interface PresentUser {
  userId: string
  displayName: string
  avatarUrl: string
  color: string
}

// When `observer` is true (admin mode), the hook lists who is present but
// never announces itself, so members never see the admin.
export function useWorkspacePresence(
  supabase: SupabaseClient,
  projectId: string | null,
  me: { userId: string; displayName: string; avatarUrl: string } | null,
  observer: boolean = false,
): PresentUser[] {
  const [online, setOnline] = useState<PresentUser[]>([])
  const userId = me?.userId ?? null
  const displayName = me?.displayName ?? ''
  const avatarUrl = me?.avatarUrl ?? ''

  // The name and avatar can change after we've joined (the profile loads
  // separately from the session). They're read through a ref and re-tracked
  // below rather than being channel dependencies: supabase.channel() hands
  // back an existing channel with the same name while the old one is still
  // closing, so re-joining on every change would reuse a dying channel.
  const meRef = useRef({ displayName, avatarUrl })
  meRef.current = { displayName, avatarUrl }
  const joined = useRef<RealtimeChannel | null>(null)

  useEffect(() => {
    if (!projectId || !userId) return

    const channel = supabase.channel(`presence-${projectId}`, {
      config: { presence: { key: userId } },
    })
    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresentUser>()
        setOnline(
          Object.entries(state)
            .filter(([key]) => key !== userId)
            .map(([, metas]) => metas[0])
            .filter(Boolean),
        )
      })
      .subscribe(async (status) => {
        if (status !== 'SUBSCRIBED' || observer) return
        joined.current = channel
        await channel.track({ userId, ...meRef.current, color: getUserColor(userId) })
      })

    return () => {
      joined.current = null
      supabase.removeChannel(channel)
      setOnline([])
    }
  }, [supabase, projectId, userId, observer])

  useEffect(() => {
    if (!joined.current || !userId) return
    joined.current.track({ userId, displayName, avatarUrl, color: getUserColor(userId) })
  }, [userId, displayName, avatarUrl])

  return online
}
