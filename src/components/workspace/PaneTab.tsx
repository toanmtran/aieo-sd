'use client'

import type { ReactNode } from 'react'

// A tab in the workspace's right-hand tab bar, with an optional count.
export default function PaneTab({ active, compact, count, onClick, children }: {
  active: boolean
  compact: boolean
  count?: number
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      style={{ padding: compact ? '10px 8px' : '10px 14px', fontSize: 13, fontWeight: 800, background: 'none', border: 'none', borderBottom: active ? '3px solid var(--color-black)' : '3px solid transparent', color: active ? 'var(--color-black)' : 'var(--dim)', cursor: 'pointer', marginBottom: -2, fontFamily: 'Manrope,sans-serif', letterSpacing: '0.5px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 5, transition: 'color 0.2s' }}
    >
      {children}
      {!!count && (
        <span style={{ fontSize: 10, fontWeight: 800, background: 'var(--color-pink)', color: 'var(--color-black)', border: '1.5px solid var(--color-black)', borderRadius: 6, padding: '0 5px', letterSpacing: 0 }}>{count}</span>
      )}
    </button>
  )
}
