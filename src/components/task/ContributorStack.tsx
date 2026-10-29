'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Avatar from '@/components/ui/Avatar'
import type { MiniProfile } from '@/types/database'

// ─── Aieo system badge (for tasks with no human creator) ─────────────────────
function AieoBadge({ size = 24 }: { size?: number }) {
  return (
    <div style={{
      width: size,
      height: size,
      borderRadius: '50%',
      background: 'var(--color-off-white)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    }}>
      <span style={{ fontFamily: "'Manrope', sans-serif", fontSize: Math.round(size * 0.62), fontWeight: 500, color: 'var(--color-black)', lineHeight: 1 }}>A</span>
    </div>
  )
}

// ─── ContributorStack ────────────────────────────────────────────────────────

interface StackEntry extends MiniProfile {
  role: 'Owner' | 'Contributor'
  isSystem?: boolean
}

interface ContributorStackProps {
  /** null = system (Aieo) task, no human creator */
  creator: MiniProfile | null
  isSystem?: boolean
  contributors: MiniProfile[]
}

export default function ContributorStack({ creator, isSystem = false, contributors }: ContributorStackProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  // Close on outside click / escape
  useEffect(() => {
    if (!open) return
    const onMouse = (e: MouseEvent) => {
      if (
        btnRef.current && !btnRef.current.contains(e.target as Node) &&
        popRef.current && !popRef.current.contains(e.target as Node)
      ) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onMouse)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onMouse)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Build the ordered list shown in the popup
  const all: StackEntry[] = [
    ...(isSystem
      ? [{ id: '__system__', display_name: 'Aieo', avatar_url: null, role: 'Owner' as const, isSystem: true }]
      : creator
        ? [{ ...creator, role: 'Owner' as const }]
        : []),
    ...contributors.map(c => ({ ...c, role: 'Contributor' as const })),
  ]

  if (all.length === 0) return null

  const visible = all.slice(0, 3)
  const overflow = all.length - 3

  function handleClick(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      setPos({ top: rect.top, left: rect.left })
    }
    setOpen(o => !o)
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={handleClick}
        className="flex items-center"
        aria-label="View contributors"
        style={{ lineHeight: 0 }}
      >
        {visible.map((p, i) => (
          <div
            key={p.id}
            style={{
              marginLeft: i > 0 ? -7 : 0,
              zIndex: visible.length - i,
              position: 'relative',
              border: '2px solid #000',
              borderRadius: '50%',
              lineHeight: 0,
            }}
          >
            {p.isSystem
              ? <AieoBadge size={22} />
              : <Avatar name={p.display_name} src={p.avatar_url} size={22} bordered={false} />}
          </div>
        ))}
        {overflow > 0 && (
          <div style={{
            marginLeft: -7,
            width: 22,
            height: 22,
            borderRadius: '50%',
            background: 'var(--color-gray)',
            border: '2px solid #000',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 9,
            fontWeight: 800,
            color: '#000',
            position: 'relative',
            zIndex: 0,
          }}>
            +{overflow}
          </div>
        )}
      </button>

      {/* Portal-based popover — escapes any overflow:hidden parent */}
      {mounted && open && createPortal(
        <div
          ref={popRef}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            transform: 'translateY(calc(-100% - 8px))',
            zIndex: 9999,
            background: '#FFFFFF',
            border: '2px solid #000',
            borderRadius: 12,
            padding: '6px 4px',
            minWidth: 190,
            boxShadow: '4px 4px 0 #000',
          }}
        >
          {all.map(p => (
            <div
              key={p.id}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px' }}
            >
              {p.isSystem
                ? <AieoBadge size={30} />
                : <Avatar name={p.display_name} src={p.avatar_url} size={30} bordered={false} />}
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#000' }}>
                  {p.display_name}
                </div>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--dim)', marginTop: 1 }}>
                  {p.role}
                </div>
              </div>
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  )
}
