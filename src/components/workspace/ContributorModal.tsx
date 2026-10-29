'use client'

import { useEffect, useState } from 'react'
import { useAuth } from '@/components/auth/AuthProvider'
import Avatar from '@/components/ui/Avatar'
import Loading from '@/components/ui/Loading'
import UserSearchInput, { type UserResult } from '@/components/ui/UserSearchInput'
import {
  MAX_MEMBERS, addContributors, fetchOwnerAsMember, fetchProjectMembers, removeContributor, selfAsMember,
  type ProjectMember,
} from '@/lib/project-members'

const nameStyle: React.CSSProperties = { fontSize: 14, fontWeight: 800, color: 'var(--color-black)' }
const emailStyle: React.CSSProperties = { fontSize: 12, fontWeight: 500, color: 'var(--dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const rowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '2px solid rgba(0,0,0,0.08)' }
const chipStyle: React.CSSProperties = { fontSize: 11, padding: '3px 9px', borderRadius: 6, border: '2px solid var(--color-black)', color: 'var(--color-black)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', flexShrink: 0 }
const removeStyle: React.CSSProperties = { background: 'none', border: 'none', color: 'var(--color-black)', cursor: 'pointer', fontSize: 18, lineHeight: 1, fontWeight: 800, flexShrink: 0 }

// A workspace's members, from the workspace or the dashboard. The owner
// can add contributors (picked people are saved on OK) and remove them;
// a contributor only sees who is in it.
export default function ContributorModal({ projectId, isOwner, onClose, onChanged }: {
  projectId: string
  isOwner: boolean
  onClose: () => void
  /** After contributors were added or removed. */
  onChanged?: () => void
}) {
  const { user, profile } = useAuth()
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [loadingMembers, setLoadingMembers] = useState(true)
  const [pending, setPending] = useState<UserResult[]>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => { loadMembers() /* eslint-disable-next-line */ }, [])

  async function loadMembers() {
    setLoadingMembers(true)
    const list = await fetchProjectMembers(projectId)
    // RLS may leave the owner out of the fallback read.
    if (!list.some(m => m.role === 'owner')) {
      const owner = isOwner && user ? selfAsMember(user, profile, 'owner') : await fetchOwnerAsMember(projectId)
      if (owner) list.unshift(owner)
    }
    setMembers(list)
    setLoadingMembers(false)
  }

  async function remove(userId: string) {
    await removeContributor(projectId, userId)
    onChanged?.()
    loadMembers()
  }

  function handleSelect(u: UserResult) {
    if (members.some(m => m.user_id === u.id) || pending.some(p => p.id === u.id)) return
    if (members.length + pending.length >= MAX_MEMBERS) return
    setPending(prev => [...prev, u])
  }

  async function handleOK() {
    if (pending.length === 0) { onClose(); return }
    setSaving(true); setSaveError(null)
    const ok = await addContributors(projectId, pending.map(p => p.id))
    setSaving(false)
    if (!ok) { setSaveError('Failed to save changes.'); return }
    onChanged?.()
    onClose()
  }

  const totalCount = members.length + pending.length
  const excludeIds = [...members.map(m => m.user_id), ...pending.map(p => p.id)]

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.4)' }} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={isOwner ? 'Manage contributors' : 'Workspace members'} style={{ width: 420, maxWidth: '90vw', background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 16, boxShadow: '6px 6px 0 var(--color-black)', padding: 24, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>

        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexShrink: 0 }}>
          <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--color-black)' }}>{isOwner ? 'Manage Contributors' : 'Workspace Members'}</span>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', color: 'var(--color-black)', cursor: 'pointer', fontSize: 20, lineHeight: 1, fontWeight: 800 }}>×</button>
        </div>

        {/* Member list (scrollable) */}
        <div style={{ overflowY: 'auto', flexShrink: 1, marginBottom: 16 }}>
          {loadingMembers ? <Loading /> : (
            <>
              {members.map(m => (
                <div key={m.user_id} style={rowStyle}>
                  <Avatar name={m.display_name || m.email} src={m.avatar_url} size={32} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={nameStyle}>{m.display_name || m.email}</div>
                    <div style={emailStyle}>{m.email}</div>
                  </div>
                  <span style={{ ...chipStyle, background: m.role === 'owner' ? 'var(--color-golden-yellow)' : 'var(--color-gray)' }}>{m.role}</span>
                  {isOwner && m.role === 'contributor' && (
                    <button onClick={() => remove(m.user_id)} title="Remove" style={removeStyle}>×</button>
                  )}
                </div>
              ))}
              {/* Picked, saved on OK */}
              {pending.map(u => (
                <div key={u.id} style={{ ...rowStyle, opacity: 0.85 }}>
                  <Avatar name={u.display_name || u.email} src={u.avatar_url} size={32} color="var(--color-teal)" textColor="var(--color-white)" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={nameStyle}>{u.display_name || u.email}</div>
                    <div style={emailStyle}>{u.email}</div>
                  </div>
                  <span style={{ ...chipStyle, background: 'var(--color-teal)', color: 'var(--color-white)' }}>pending</span>
                  <button onClick={() => setPending(prev => prev.filter(p => p.id !== u.id))} title="Remove" style={removeStyle}>×</button>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Search to add */}
        {isOwner && !loadingMembers && (
          <div style={{ flexShrink: 0, marginBottom: 20 }}>
            {totalCount >= MAX_MEMBERS ? (
              <div style={{ padding: '10px 14px', background: 'var(--color-off-white)', border: '2px dashed var(--color-black)', borderRadius: 8, fontSize: 12, fontWeight: 600, color: 'var(--color-black)', textAlign: 'center' }}>
                Maximum reached — workspaces support up to {MAX_MEMBERS} collaborators.
              </div>
            ) : (
              <>
                <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--color-black)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '1px' }}>Add Contributor</div>
                <UserSearchInput excludeIds={excludeIds} onSelect={handleSelect} />
              </>
            )}
          </div>
        )}

        {/* Footer */}
        {saveError && <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-red)', marginBottom: 10, flexShrink: 0 }}>{saveError}</p>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexShrink: 0 }}>
          {isOwner ? (
            <>
              <button onClick={onClose} className="btn-ghost text-sm !py-2 !px-5">Discard</button>
              <button onClick={handleOK} disabled={saving || pending.length === 0} className="btn-secondary text-sm !py-2 !px-5">
                {saving ? 'Saving…' : 'OK'}
              </button>
            </>
          ) : (
            <button onClick={onClose} className="btn-ghost text-sm !py-2 !px-5">Close</button>
          )}
        </div>
      </div>
    </div>
  )
}
