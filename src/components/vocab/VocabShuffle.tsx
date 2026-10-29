'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { VocabItem } from '@/types/database'

interface Props {
  items: (VocabItem & { projectTitle?: string; projectId?: string })[]
  onExit: () => void
}

interface Particle {
  id: string
  phrase: string
  example: string
  note: string
  // base center (px, set from container size at init)
  cx: number
  cy: number
  // Lissajous amplitudes
  ax1: number; ay1: number
  ax2: number; ay2: number
  // angular frequencies (rad/s)
  w1: number; w2: number
  // phase offsets
  phx1: number; phy1: number
  phx2: number; phy2: number
  // gentle rotation
  rotAmp: number; rotFreq: number; rotPhase: number
  // visual
  fontSize: number
}

function r(a: number, b: number) { return a + Math.random() * (b - a) }

export default function VocabShuffle({ items, onExit }: Props) {
  const containerRef  = useRef<HTMLDivElement>(null)
  const outerRefs     = useRef<(HTMLDivElement | null)[]>([])
  const innerRefs     = useRef<(HTMLDivElement | null)[]>([])
  const textRefs      = useRef<(HTMLDivElement | null)[]>([])
  const particlesRef  = useRef<Particle[]>([])
  const posRef        = useRef<{x: number; y: number}[]>([])
  const rafRef        = useRef<number>(0)
  const startRef      = useRef<number>(0)
  const hovIdRef      = useRef<string | null>(null)
  const tappedIdRef   = useRef<string | null>(null)
  const dragIdRef     = useRef<string | null>(null)
  const dragIdxRef    = useRef<number>(-1)
  const dragOffsetRef = useRef<{dx: number; dy: number}>({dx: 0, dy: 0})
  const [hovId, setHovId]     = useState<string | null>(null)
  const [dragId, setDragId]   = useState<string | null>(null)
  const [tappedId, setTappedId] = useState<string | null>(null)
  // Keep ref in sync for RAF loop
  const syncTappedId = (id: string | null) => { tappedIdRef.current = id; setTappedId(id) }
  const [ready, setReady]     = useState(false)
  const [visible, setVisible] = useState(false)


  // Build particles once we know container size
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const W = el.clientWidth  || window.innerWidth
    const H = el.clientHeight || window.innerHeight

    posRef.current = items.map(() => ({ x: 0, y: 0 }))
    particlesRef.current = items.map(item => ({
      id:    item.id,
      phrase: item.phrase,
      example: item.example,
      note:   item.note,
      cx: r(0.12, 0.88) * W,
      cy: r(0.12, 0.88) * H,
      ax1: r(100, 200), ay1: r(80,  170),
      ax2: r(30,  80),  ay2: r(25,  70),
      w1:  r(0.18, 0.42),
      w2:  r(0.30, 0.64),
      phx1: r(0, Math.PI * 2), phy1: r(0, Math.PI * 2),
      phx2: r(0, Math.PI * 2), phy2: r(0, Math.PI * 2),
      rotAmp:   r(2,  7),
      rotFreq:  r(0.10, 0.26),
      rotPhase: r(0, Math.PI * 2),
      fontSize: r(20, 40),
    }))

    setReady(true)
    // short delay so first RAF frame renders before opacity transition
    requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)))
  }, [items])

  // Animation loop — writes directly to DOM, never calls setState
  useEffect(() => {
    if (!ready) return
    startRef.current = performance.now()

    const tick = (now: number) => {
      const t = (now - startRef.current) / 1000
      const container = containerRef.current
      if (!container) { rafRef.current = requestAnimationFrame(tick); return }

      const W  = container.clientWidth
      const H  = container.clientHeight
      const cW = W / 2
      const cH = H / 2

      particlesRef.current.forEach((p, i) => {
        const outer = outerRefs.current[i]
        const inner = innerRefs.current[i]
        const text  = textRefs.current[i]
        if (!outer || !inner || !text) return
        if (hovIdRef.current === p.id || tappedIdRef.current === p.id) return   // frozen while hovered/tapped

        const rawX = p.cx
          + p.ax1 * Math.sin(p.w1 * t + p.phx1)
          + p.ax2 * Math.sin(p.w2 * t + p.phx2)
        const rawY = p.cy
          + p.ay1 * Math.sin(p.w1 * t + p.phy1)
          + p.ay2 * Math.sin(p.w2 * t + p.phy2)

        const px = Math.max(80, Math.min(W - 80, rawX))
        const py = Math.max(60, Math.min(H - 60, rawY))
        const rot = p.rotAmp * Math.sin(p.rotFreq * t + p.rotPhase)

        // Outer = translation only
        outer.style.transform = `translate(${px}px, ${py}px)`
        // Inner = centre + rotation
        inner.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
        posRef.current[i] = { x: px, y: py }

        // Lens: phrases near the centre glow more opaque
        const dx = (px - cW) / W
        const dy = (py - cH) / H
        const dist = Math.sqrt(dx * dx + dy * dy) * 2   // 0 = centre, ~1.4 = corner
        const opacity = 0.18 + Math.max(0, 1 - dist / 0.7) * 0.52
        text.style.opacity = String(Math.min(0.70, opacity))
      })

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [ready])

  // ── drag-to-reposition (mouse) ────────────────────────────────────────────
  const handleMouseDown = (e: React.MouseEvent, p: Particle, i: number) => {
    if (hovIdRef.current !== p.id) return  // only drag when frozen
    e.preventDefault()

    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const cur  = posRef.current[i] ?? { x: p.cx, y: p.cy }

    dragOffsetRef.current = {
      dx: e.clientX - rect.left - cur.x,
      dy: e.clientY - rect.top  - cur.y,
    }
    dragIdRef.current  = p.id
    dragIdxRef.current = i
    setDragId(p.id)
    document.body.style.cursor = 'grabbing'

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

    const onMove = (ev: MouseEvent) => {
      const idx = dragIdxRef.current
      if (idx < 0) return
      const outer = outerRefs.current[idx]
      if (!outer || !containerRef.current) return
      const r  = containerRef.current.getBoundingClientRect()
      const W  = containerRef.current.clientWidth
      const H  = containerRef.current.clientHeight
      const nx = clamp(ev.clientX - r.left - dragOffsetRef.current.dx, 80, W - 80)
      const ny = clamp(ev.clientY - r.top  - dragOffsetRef.current.dy, 60, H - 60)
      outer.style.transform = `translate(${nx}px, ${ny}px)`
      posRef.current[idx]   = { x: nx, y: ny }
    }

    const onUp = (ev: MouseEvent) => {
      const idx = dragIdxRef.current
      if (idx >= 0 && containerRef.current) {
        const r       = containerRef.current.getBoundingClientRect()
        const W       = containerRef.current.clientWidth
        const H       = containerRef.current.clientHeight
        const clampFn = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
        const nx      = clampFn(ev.clientX - r.left - dragOffsetRef.current.dx, 80, W - 80)
        const ny      = clampFn(ev.clientY - r.top  - dragOffsetRef.current.dy, 60, H - 60)
        const particle = particlesRef.current[idx]
        if (particle) { particle.cx = nx; particle.cy = ny }
        posRef.current[idx] = { x: nx, y: ny }
      }
      dragIdRef.current  = null
      dragIdxRef.current = -1
      setDragId(null)
      document.body.style.cursor = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup',   onUp)
    }

    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup',   onUp)
  }

  // ── tap + drag-to-reposition (touch) ──────────────────────────────────────
  const handleTouchStart = (e: React.TouchEvent, p: Particle, i: number) => {
    e.stopPropagation()
    const touch = e.touches[0]
    const startX = touch.clientX
    const startY = touch.clientY
    let isDragging = false

    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const cur  = posRef.current[i] ?? { x: p.cx, y: p.cy }
    dragOffsetRef.current = {
      dx: touch.clientX - rect.left - cur.x,
      dy: touch.clientY - rect.top  - cur.y,
    }

    // Show detail immediately on touch
    syncTappedId(p.id)

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

    const onMove = (ev: TouchEvent) => {
      const t  = ev.touches[0]
      const dx = t.clientX - startX
      const dy = t.clientY - startY
      if (!isDragging && Math.sqrt(dx * dx + dy * dy) > 8) {
        isDragging = true
        dragIdRef.current  = p.id
        dragIdxRef.current = i
        setDragId(p.id)
      }
      if (isDragging) {
        ev.preventDefault()
        const outer = outerRefs.current[i]
        if (!outer || !containerRef.current) return
        const r  = containerRef.current.getBoundingClientRect()
        const W  = containerRef.current.clientWidth
        const H  = containerRef.current.clientHeight
        const nx = clamp(t.clientX - r.left - dragOffsetRef.current.dx, 80, W - 80)
        const ny = clamp(t.clientY - r.top  - dragOffsetRef.current.dy, 60, H - 60)
        outer.style.transform = `translate(${nx}px, ${ny}px)`
        posRef.current[i]    = { x: nx, y: ny }
      }
    }

    const onEnd = (ev: TouchEvent) => {
      if (isDragging) {
        const idx = dragIdxRef.current
        if (idx >= 0 && containerRef.current) {
          const r       = containerRef.current.getBoundingClientRect()
          const W       = containerRef.current.clientWidth
          const H       = containerRef.current.clientHeight
          const clampFn = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
          const t       = ev.changedTouches[0]
          const nx      = clampFn(t.clientX - r.left - dragOffsetRef.current.dx, 80, W - 80)
          const ny      = clampFn(t.clientY - r.top  - dragOffsetRef.current.dy, 60, H - 60)
          const particle = particlesRef.current[idx]
          if (particle) { particle.cx = nx; particle.cy = ny }
          posRef.current[idx] = { x: nx, y: ny }
        }
        dragIdRef.current  = null
        dragIdxRef.current = -1
        setDragId(null)
      }
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend',  onEnd)
    }

    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend',  onEnd)
  }

  // ── render ──────────────────────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      style={{
        position: 'absolute', inset: 0, zIndex: 50,
        overflow: 'hidden',
        background: 'var(--color-off-white)',
        opacity: visible ? 1 : 0,
        transition: 'opacity 0.5s ease',
      }}
      onTouchStart={() => syncTappedId(null)}
    >
      {/* Exit */}
      <button
        onClick={onExit}
        className="absolute top-6 right-7 z-10 flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-black border-2 border-black text-xs font-extrabold shadow-nb-sm hover:bg-bright-yellow hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none transition-all"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
        Exit
      </button>

      {/* Particles */}
      {ready && particlesRef.current.map((p, i) => {
        const isHov  = hovId === p.id || tappedId === p.id
        const isDrag = dragId === p.id

        const pi     = p.example.indexOf(p.phrase)
        const before = pi >= 0 ? p.example.slice(0, pi) : p.example
        const hl     = pi >= 0 ? p.phrase : ''
        const after  = pi >= 0 ? p.example.slice(pi + p.phrase.length) : ''

        return (
          <div
            key={p.id}
            ref={el => { outerRefs.current[i] = el }}
            style={{
              position: 'absolute', top: 0, left: 0,
              willChange: 'transform',
              zIndex: isHov ? 20 : 1,
              cursor: isDrag ? 'grabbing' : isHov ? 'grab' : 'default',
            }}
            onMouseEnter={() => { hovIdRef.current = p.id; setHovId(p.id) }}
            onMouseLeave={() => {
              if (dragIdRef.current === p.id) return
              hovIdRef.current = null; setHovId(null)
            }}
            onMouseDown={e => handleMouseDown(e, p, i)}
            onTouchStart={e => handleTouchStart(e, p, i)}
          >
            <div
              ref={el => { innerRefs.current[i] = el }}
              style={{ position: 'absolute', transform: 'translate(-50%,-50%)' }}
            >
              {/* ── Floating phrase text ── */}
              <div
                ref={el => { textRefs.current[i] = el }}
                style={{
                  fontSize: p.fontSize,
                  fontWeight: 700,
                  letterSpacing: '0.01em',
                  color: 'var(--color-black)',
                  whiteSpace: 'nowrap',
                  userSelect: 'none',
                  // opacity managed by RAF for lens effect;
                  // on hover: snap to full via transition
                  transition: isHov ? 'opacity 0.25s' : 'none',
                  opacity: isHov ? 0 : undefined,   // RAF writes non-hov opacity
                  pointerEvents: 'none',
                }}
              >
                {p.phrase}
              </div>

              {/* ── Hover detail — always in DOM, visibility toggled ── */}
              <div
                aria-hidden={!isHov}
                style={{
                  position: 'fixed',
                  top: '50%', left: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 'min(320px, calc(100vw - 32px))',
                  padding: '18px 20px 16px',
                  borderRadius: 16,
                  background: 'var(--color-white)',
                  border: '2px solid var(--color-black)',
                  boxShadow: '6px 6px 0 var(--color-black)',
                  opacity: isHov ? 1 : 0,
                  pointerEvents: isHov ? 'auto' : 'none',
                  transition: 'opacity 0.35s cubic-bezier(0.22,1,0.36,1)',
                  userSelect: 'text',
                }}
              >
                {/* phrase headline */}
                <div style={{
                  fontSize: 22, fontWeight: 800,
                  color: 'var(--color-black)',
                  letterSpacing: '0.01em',
                  marginBottom: 14,
                  lineHeight: 1.3,
                }}>
                  {p.phrase}
                </div>

                {p.example && (
                  <div style={{
                    fontSize: 14, lineHeight: 1.8,
                    color: 'var(--color-dark-gray)',
                    fontStyle: 'italic',
                    borderLeft: '3px solid var(--color-teal)',
                    paddingLeft: 13,
                    marginBottom: p.note ? 12 : 0,
                  }}>
                    {before}
                    {hl && (
                      <mark style={{
                        background: 'var(--color-bright-yellow)',
                        color: 'var(--color-black)',
                        borderRadius: 3, padding: '0 3px',
                        fontStyle: 'normal', fontWeight: 700,
                      }}>{hl}</mark>
                    )}
                    {after}
                  </div>
                )}

                {p.note && (
                  <div style={{
                    fontSize: 13,
                    color: 'var(--color-teal)',
                    fontWeight: 600,
                    lineHeight: 1.7,
                    marginTop: 2,
                  }}>
                    {p.note}
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
