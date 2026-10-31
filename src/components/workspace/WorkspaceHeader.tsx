'use client'

import Link from 'next/link'
import type { ProjectMember } from '@/lib/project-members'
import type { PresentUser } from '@/lib/workspace/presence'

interface WorkspaceHeaderProps {
  members: ProjectMember[]
  onlineMembers: PresentUser[]
  isOwner: boolean
  saving: boolean
  isSubscribed: boolean
  creditsBalance: number | null
  leftTab: 'write' | 'plan'
  onSelectTab: (tab: 'write' | 'plan') => void
  onOpenMembers: () => void
}

// Presentation only: presence, credits and save state come from the page's
// existing hooks. Actions are callbacks, so the header owns no data writes.
export default function WorkspaceHeader({
  members, onlineMembers, isOwner, saving, isSubscribed, creditsBalance,
  leftTab, onSelectTab, onOpenMembers,
}: WorkspaceHeaderProps) {
  return (
    <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '0 24px', minHeight: 41, background: 'var(--color-off-white)', borderBottom: '2px solid var(--color-black)', position: 'relative', zIndex: 110 }}>
      <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '3px', textTransform: 'uppercase', color: 'var(--color-black)', flexShrink: 0 }}>Your Work</span>
      {/* Contributor avatars — show members + any online users not yet in members list */}
      <div style={{ display: 'flex', alignItems: 'center', marginLeft: 4 }}>
        {(() => {
          // Merge members list with online presence (presence is always fresh even if RPC failed)
          const seen = new Set<string>()
          const displayList: { id: string; name: string; email: string; avatar: string; role: string; isOnline: boolean; color?: string }[] = []
          members.forEach(m => {
            seen.add(m.user_id)
            const pres = onlineMembers.find(p => p.userId === m.user_id)
            displayList.push({ id: m.user_id, name: m.display_name || m.email, email: m.email, avatar: m.avatar_url, role: m.role, isOnline: !!pres, color: pres?.color })
          })
          onlineMembers.forEach(p => {
            if (!seen.has(p.userId)) {
              displayList.push({ id: p.userId, name: p.displayName || p.userId.slice(0, 8), email: '', avatar: p.avatarUrl, role: 'contributor', isOnline: true, color: p.color })
            }
          })
          return displayList.slice(0, 5).map((m, i) => (
            <div key={m.id} title={`${m.name}${m.role ? ` (${m.role})` : ''}${m.isOnline ? ' • online' : ''}`}
              style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${m.isOnline && m.color ? m.color : 'var(--color-black)'}`, background: 'var(--amber)', marginLeft: i === 0 ? 0 : -7, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 800, color: '#000', overflow: 'hidden', zIndex: 5 - i, position: 'relative', flexShrink: 0, transition: 'border-color 0.3s' }}>
              {m.avatar ? <img src={m.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : m.name.charAt(0).toUpperCase()}
              {m.isOnline && (
                <div style={{ position: 'absolute', bottom: -1, right: -1, width: 8, height: 8, borderRadius: '50%', background: 'var(--color-teal)', border: '1.5px solid var(--color-black)', zIndex: 2 }} className="rt-presence-pulse" />
              )}
            </div>
          ))
        })()}
      </div>
      <button onClick={onOpenMembers} className="ws-offset-btn" style={{ fontSize: 11, fontWeight: 800, color: 'var(--color-black)', background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 6, padding: '4px 11px', cursor: 'pointer', flexShrink: 0 }}>
        {isOwner ? 'Manage' : 'Members'}
      </button>
      {saving && <span style={{ fontSize: 13, opacity: 0.6, letterSpacing: '0.5px', fontWeight: 600, color: 'var(--color-black)', flexShrink: 0 }}>saving…</span>}
      <div style={{ flex: 1 }} />
      {/* Credit balance — only for active subscribers. Updates via
          Realtime on profiles.credits + the onCreditsUpdated
          callback wired from each EditorBox's AI completion. Plain
          text, no chrome; turns red when negative. */}
      {isSubscribed && creditsBalance !== null && (
        <Link
          href="/usage"
          title="View AI usage history"
          style={{
            fontSize: 12,
            fontWeight: 800,
            letterSpacing: '0.3px',
            color: creditsBalance >= 0 ? 'var(--color-teal)' : 'var(--color-red)',
            marginRight: 12,
            textDecoration: 'none',
            whiteSpace: 'nowrap',
            fontFamily: 'Manrope,sans-serif',
            flexShrink: 0,
          }}
        >
          {creditsBalance.toLocaleString()} credits
        </Link>
      )}
      {/* Write | Plan tabs (right-positioned, styled like right-pane tabs) */}
      <div style={{ display: 'flex', alignItems: 'stretch', alignSelf: 'stretch' }}>
        <button
          onClick={() => onSelectTab('write')}
          style={{ padding: '10px 14px', fontSize: 13, fontWeight: 800, background: 'none', border: 'none', boxShadow: leftTab === 'write' ? 'inset 0 -3px 0 var(--color-black)' : 'none', color: leftTab === 'write' ? 'var(--color-black)' : 'var(--dim)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', letterSpacing: '0.5px', whiteSpace: 'nowrap', transition: 'color 0.2s, box-shadow 0.2s' }}
        >
          Write
        </button>
        <button
          onClick={() => onSelectTab('plan')}
          style={{ padding: '10px 14px', fontSize: 13, fontWeight: 800, background: 'none', border: 'none', boxShadow: leftTab === 'plan' ? 'inset 0 -3px 0 var(--color-black)' : 'none', color: leftTab === 'plan' ? 'var(--color-black)' : 'var(--dim)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', letterSpacing: '0.5px', whiteSpace: 'nowrap', transition: 'color 0.2s, box-shadow 0.2s' }}
        >
          Plan
        </button>
      </div>
    </div>
  )
}
