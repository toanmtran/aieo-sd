'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// A countdown for timed practice in the workspace's top bar: type the
// minutes and start, then pause, resume or stop. When it runs out a
// "Time's up" dialog says so. Hidden from admin observers (data-observer-hide).

const RING = 2 * Math.PI * 42 // circumference of the progress ring (r = 42)

export default function WorkspaceTimer({ compact }: { compact: boolean }) {
  const [minutes, setMinutes] = useState('')
  const [total, setTotal] = useState(0) // seconds; 0 while not running
  const [left, setLeft] = useState(0)
  const [paused, setPaused] = useState(false)
  const [timeUp, setTimeUp] = useState(false)

  // One second at a time while it runs and isn't paused.
  useEffect(() => {
    if (!total || paused) return
    if (left <= 0) { setTimeUp(true); return }
    const tick = setTimeout(() => setLeft(s => s - 1), 1000)
    return () => clearTimeout(tick)
  }, [total, paused, left])

  const start = () => {
    const m = parseFloat(minutes)
    if (!m || m <= 0) return
    setTotal(m * 60)
    setLeft(m * 60)
    setPaused(false)
  }
  const stop = () => {
    setTotal(0)
    setPaused(false)
  }

  const button = { border: '2px solid var(--color-black)', cursor: 'pointer', fontWeight: 800, fontFamily: 'Manrope,sans-serif', fontSize: 11 } as const

  return (
    <div data-observer-hide style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 6, padding: '4px 0' }}>
      {!total ? (
        <>
          <input
            type="number" value={minutes} onChange={e => setMinutes(e.target.value)} placeholder="min" min={1}
            style={{ width: compact ? 42 : 52, background: 'var(--color-white)', border: '2px solid var(--color-black)', color: 'var(--color-black)', padding: '4px 6px', borderRadius: 6, fontFamily: 'Manrope,sans-serif', fontSize: 12, fontWeight: 700, outline: 'none', textAlign: 'center' }}
            onKeyDown={e => e.key === 'Enter' && start()}
          />
          <button onClick={start} style={{ ...button, padding: compact ? '4px 9px' : '4px 11px', background: 'var(--color-teal)', color: 'var(--color-white)', borderRadius: 6 }}>Start</button>
        </>
      ) : (
        <>
          <svg style={{ width: compact ? 22 : 26, height: compact ? 22 : 26, transform: 'rotate(-90deg)', flexShrink: 0 }} viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth="10" />
            <circle
              cx="50" cy="50" r="42" fill="none" stroke="var(--color-teal)" strokeWidth="10" strokeLinecap="round"
              strokeDasharray={RING} strokeDashoffset={-RING * (1 - Math.max(0, left) / total)}
              style={{ transition: 'stroke-dashoffset 1s linear' }}
            />
          </svg>
          <span style={{ fontSize: compact ? 12 : 13, fontWeight: 800, color: 'var(--color-black)', fontVariantNumeric: 'tabular-nums', minWidth: compact ? 32 : 38 }}>
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </span>
          <button
            onClick={() => setPaused(p => !p)}
            aria-label={paused ? 'Resume' : 'Pause'}
            style={{ ...button, padding: compact ? '3px 7px' : '3px 9px', background: paused ? 'var(--color-teal)' : 'var(--color-golden-yellow)', color: paused ? 'var(--color-white)' : 'var(--color-black)', borderRadius: 5 }}
          >
            {paused ? '▶' : '⏸'}
          </button>
          <button onClick={stop} aria-label="Stop" style={{ ...button, padding: compact ? '3px 7px' : '3px 9px', background: 'var(--color-red)', color: 'var(--color-white)', borderRadius: 5 }}>✕</button>
        </>
      )}

      {timeUp && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div role="alertdialog" aria-label="Time's up" style={{ background: 'var(--color-bright-yellow)', border: '2px solid var(--color-black)', borderRadius: 18, padding: '40px 48px', textAlign: 'center', boxShadow: 'var(--nb-shadow-lg)', maxWidth: 340, animation: 'fadeUp 0.4s var(--bezier) both' }}>
            <div style={{ fontSize: 36, marginBottom: 16 }}>⏱</div>
            <h2 style={{ fontFamily: 'Manrope,sans-serif', fontSize: 24, fontWeight: 800, color: 'var(--color-black)', marginBottom: 8 }}>Time&apos;s up!</h2>
            <p style={{ fontFamily: 'Manrope,sans-serif', fontSize: 15, fontWeight: 500, color: 'var(--text)', marginBottom: 28, lineHeight: 1.6 }}>Your writing time has ended.</p>
            <button onClick={() => { setTimeUp(false); stop() }} className="btn-primary" style={{ padding: '10px 40px', fontSize: 14 }}>OK</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
