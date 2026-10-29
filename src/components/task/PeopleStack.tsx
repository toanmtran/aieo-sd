'use client'

import { useEffect, useRef, useState } from 'react'
import Avatar from '@/components/ui/Avatar'
import type { Profile } from '@/types/database'

// The task page's creator and accepted contributors as overlapping avatars
// (up to five); clicking them lists everyone by role.
export default function PeopleStack({ creator, contributors }: { creator?: Profile; contributors: Profile[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const all = [creator, ...contributors].filter(Boolean) as Profile[]

  // Close on outside click
  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  if (all.length === 0) return null
  const visible = all.slice(0, 5)
  const extra = all.length - visible.length

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
        title="View creator & contributors"
      >
        <div style={{ display: 'flex' }}>
          {visible.map((p, i) => (
            <div key={p.id} style={{ marginLeft: i === 0 ? 0 : -8, zIndex: visible.length - i }}>
              <Avatar name={p.display_name} src={p.avatar_url} size={26} />
            </div>
          ))}
          {extra > 0 && (
            <div style={{ marginLeft: -8, width: 26, height: 26, borderRadius: '50%', background: 'var(--color-gray)', border: '2px solid var(--color-black)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, color: 'var(--color-black)', flexShrink: 0 }}>
              +{extra}
            </div>
          )}
        </div>
      </button>

      {open && (
        <div style={{ position: 'absolute', top: 38, left: 0, zIndex: 100, minWidth: 220, background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 12, padding: '12px 0', boxShadow: 'var(--nb-shadow)' }}>
          {creator && (
            <>
              <p style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: 'var(--color-black)', padding: '0 14px 6px', textTransform: 'uppercase' }}>Creator</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 14px' }}>
                <Avatar name={creator.display_name} src={creator.avatar_url} size={32} />
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-black)' }}>{creator.display_name}</span>
              </div>
            </>
          )}
          {contributors.length > 0 && (
            <>
              <div style={{ height: 2, background: 'var(--color-black)', margin: '8px 0' }} />
              <p style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: 'var(--color-black)', padding: '0 14px 6px', textTransform: 'uppercase' }}>Contributors</p>
              {contributors.map(p => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 14px' }}>
                  <Avatar name={p.display_name} src={p.avatar_url} size={32} />
                  <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-black)' }}>{p.display_name}</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
