'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import type { VocabItem } from '@/types/database'

interface Props {
  items: (VocabItem & { projectTitle?: string; projectId?: string })[]
  onExit: () => void
}

type Phase = 'idle' | 'exit' | 'enter'
type ExitDir = 'left' | 'right'

function clampFontSize(len: number): number {
  if (len <= 10) return 44
  if (len <= 18) return 38
  if (len <= 28) return 32
  if (len <= 42) return 26
  return 21
}

function NavBtn({ prev, disabled, onClick }: { prev?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-[52px] h-[52px] rounded-xl shrink-0 flex items-center justify-center border-2 border-black transition-all ${
        disabled
          ? 'bg-gray text-dim/40 cursor-default'
          : 'bg-white text-black shadow-nb-sm hover:bg-bright-yellow hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none'
      }`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        {prev
          ? <polyline points="15 18 9 12 15 6" />
          : <polyline points="9 18 15 12 9 6" />
        }
      </svg>
    </button>
  )
}

export default function VocabFlashcards({ items, onExit }: Props) {
  const [currentIdx, setCurrentIdx] = useState(0)
  const [pendingIdx, setPendingIdx] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [exitDir, setExitDir] = useState<ExitDir>('left')
  const [scale, setScale] = useState(1)
  const containerRef = useRef<HTMLDivElement>(null)
  const touchStartX = useRef<number | null>(null)

  // Proportionally scale the whole nav+card unit based on available space.
  // Design size: 696 wide (52 nav + 16 gap + 560 card + 16 gap + 52 nav) × 340 tall.
  // Reserve vertical room for the exit button (top) and progress dots (bottom).
  useEffect(() => {
    const calcScale = () => {
      const el = containerRef.current
      if (!el) return
      const availW = el.clientWidth - 12
      const availH = el.clientHeight - 90
      const s = Math.min(1, availW / 696, availH / 340)
      setScale(Math.max(0.35, s))
    }
    calcScale()
    const obs = new ResizeObserver(calcScale)
    if (containerRef.current) obs.observe(containerRef.current)
    window.addEventListener('resize', calcScale)
    return () => {
      obs.disconnect()
      window.removeEventListener('resize', calcScale)
    }
  }, [])

  const item = items[currentIdx]
  const total = items.length
  const canNav = total > 1 && phase === 'idle'

  const navigate = useCallback((dir: 'prev' | 'next') => {
    if (!canNav) return
    const newIdx = dir === 'next'
      ? (currentIdx + 1) % total
      : (currentIdx - 1 + total) % total
    setPendingIdx(newIdx)
    setExitDir(dir === 'next' ? 'left' : 'right')
    setFlipped(false)
    setPhase('exit')
  }, [canNav, currentIdx, total])

  const jumpTo = useCallback((idx: number) => {
    if (phase !== 'idle' || idx === currentIdx) return
    setPendingIdx(idx)
    setExitDir(idx > currentIdx ? 'left' : 'right')
    setFlipped(false)
    setPhase('exit')
  }, [phase, currentIdx])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); navigate('next') }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); navigate('prev') }
      else if ((e.key === ' ' || e.key === 'Enter') && phase === 'idle') { e.preventDefault(); setFlipped(f => !f) }
      else if (e.key === 'Escape') onExit()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [navigate, phase, onExit])

  function handleAnimEnd() {
    if (phase === 'exit') {
      setCurrentIdx(pendingIdx)
      setPhase('enter')
    } else if (phase === 'enter') {
      setPhase('idle')
    }
  }

  let slideClass = ''
  if (phase === 'exit') slideClass = exitDir === 'left' ? 'fc-exit-left' : 'fc-exit-right'
  else if (phase === 'enter') slideClass = exitDir === 'left' ? 'fc-enter-right' : 'fc-enter-left'

  const example = item.example || ''
  const phrase = item.phrase || ''
  const piIdx = example.indexOf(phrase)
  const before = piIdx >= 0 ? example.slice(0, piIdx) : example
  const hl = piIdx >= 0 ? phrase : ''
  const after = piIdx >= 0 ? example.slice(piIdx + phrase.length) : ''

  const showDots = total <= 12

  const faceBase: React.CSSProperties = {
    position: 'absolute', inset: 0,
    background: 'var(--color-white)',
    border: '2px solid var(--color-black)',
    borderRadius: 24,
    boxShadow: '6px 6px 0 var(--color-black)',
    overflow: 'hidden',
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: 'absolute', inset: 0, zIndex: 50,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden',
        background: 'var(--color-off-white)',
      }}
      onTouchStart={e => { touchStartX.current = e.touches[0].clientX }}
      onTouchEnd={e => {
        if (touchStartX.current === null) return
        const dx = e.changedTouches[0].clientX - touchStartX.current
        touchStartX.current = null
        // Only intercept horizontal swipes; let taps fall through to onClick on the card
        if (Math.abs(dx) >= 40) navigate(dx < 0 ? 'next' : 'prev')
      }}
    >
      {/* Exit */}
      <button
        onClick={onExit}
        className="absolute top-5 right-6 z-10 flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-black border-2 border-black text-xs font-extrabold shadow-nb-sm hover:bg-bright-yellow hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none transition-all"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
        Exit
      </button>

      {/* Nav + card row — proportionally scaled to fit the available viewport */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 16,
        transform: `scale(${scale})`,
        transformOrigin: 'center center',
      }}>
        <NavBtn prev disabled={!canNav} onClick={() => navigate('prev')} />

        {/* Slide wrapper */}
        <div style={{ position: 'relative' }}>
          {/* Slide animation wrapper */}
          <div
            className={slideClass || undefined}
            onAnimationEnd={handleAnimEnd}
          >
            {/* 3-D perspective container */}
            <div style={{ perspective: '1400px', perspectiveOrigin: '50% 40%' }}>
              {/* Flip container */}
              <div
                onClick={() => { if (phase === 'idle') setFlipped(f => !f) }}
                style={{
                  width: 560,
                  height: 340,
                  transformStyle: 'preserve-3d',
                  WebkitTransformStyle: 'preserve-3d',
                  transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
                  transition: phase === 'idle' ? 'transform 0.72s cubic-bezier(0.36, 0.07, 0.19, 0.97)' : 'none',
                  cursor: phase === 'idle' ? 'pointer' : 'default',
                  position: 'relative',
                  userSelect: 'none',
                }}
              >

                {/* ── FRONT FACE ── */}
                <div style={{
                  position: 'absolute', inset: 0,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  transform: 'rotateY(0deg)',
                  zIndex: 2,
                }}>
                  <div style={{
                    ...faceBase,
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center',
                    padding: 'clamp(20px, 5vw, 44px) clamp(18px, 6vw, 52px)',
                  }}>
                  {/* The phrase */}
                  <div className="fc-phrase" style={{
                    fontSize: clampFontSize(phrase.length),
                    fontWeight: 800,
                    letterSpacing: '-0.022em',
                    lineHeight: 1.22,
                    color: 'var(--color-black)',
                    textAlign: 'center',
                    maxWidth: '100%',
                    wordBreak: 'break-word',
                  }}>
                    {phrase}
                  </div>

                  {/* Tap hint */}
                  <div style={{
                    position: 'absolute', bottom: 'clamp(8px, 2vw, 22px)', left: 0, right: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                    fontSize: 9, color: 'var(--color-dark-gray)',
                    letterSpacing: '1.5px', fontWeight: 700, textTransform: 'uppercase', userSelect: 'none',
                  }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" />
                      <polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
                    </svg>
                    click to reveal
                  </div>
                </div>
                </div>

                {/* ── BACK FACE ── */}
                <div style={{
                  position: 'absolute', inset: 0,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  transform: 'rotateY(180deg)',
                  zIndex: 1,
                }}>
                  <div style={{
                    ...faceBase,
                    display: 'flex', flexDirection: 'column',
                    justifyContent: 'center',
                    padding: 'clamp(14px, 4vw, 28px) clamp(16px, 5vw, 40px)',
                    gap: 10,
                    overflowY: 'auto',
                  }}>
                  {/* Phrase on back */}
                  <div style={{
                    fontSize: 19, fontWeight: 800,
                    color: 'var(--color-teal)',
                    letterSpacing: '0.01em', lineHeight: 1.3,
                    position: 'relative', zIndex: 1,
                  }}>
                    {phrase}
                  </div>

                  {/* Divider */}
                  <div style={{ height: 2, background: 'var(--color-black)', flexShrink: 0 }} />

                  {/* Example */}
                  {example ? (
                    <div>
                      <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '1.8px', color: 'var(--color-dark-gray)', textTransform: 'uppercase', marginBottom: 6 }}>Example</div>
                      <div style={{ fontSize: 17, lineHeight: 1.85, color: 'var(--color-dark-gray)', fontStyle: 'italic', borderLeft: '3px solid var(--color-teal)', paddingLeft: 11 }}>
                        {before}
                        {hl && <mark style={{ background: 'var(--color-bright-yellow)', color: 'var(--color-black)', borderRadius: 3, padding: '0 3px', fontStyle: 'normal', fontWeight: 700 }}>{hl}</mark>}
                        {after}
                      </div>
                    </div>
                  ) : null}

                  {/* Definition */}
                  {item.note ? (
                    <div>
                      <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '1.8px', color: 'var(--color-dark-gray)', textTransform: 'uppercase', marginBottom: 6 }}>Definition</div>
                      <div style={{ fontSize: 17, lineHeight: 1.7, color: 'var(--color-dark-gray)' }}>{item.note}</div>
                    </div>
                  ) : null}

                  {/* Tags */}
                  {item.tags && item.tags.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                      {item.tags.map((tag: { id: string; name: string }) => (
                        <span key={tag.id} style={{
                          fontSize: 11, padding: '3px 9px', borderRadius: 6,
                          background: 'var(--color-teal)',
                          border: '2px solid var(--color-black)',
                          color: 'var(--color-white)', fontWeight: 800, letterSpacing: '0.3px',
                        }}>{tag.name}</span>
                      ))}
                    </div>
                  ) : null}

                </div>
                </div>

              </div>{/* /flip container */}
            </div>{/* /perspective */}
          </div>{/* /slide wrapper */}
        </div>{/* /glow wrapper */}

        <NavBtn disabled={!canNav} onClick={() => navigate('next')} />
      </div>

      {/* Progress */}
      <div style={{
        position: 'absolute', bottom: 28,
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
      }}>
        {showDots ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {items.map((_, i) => (
              <button
                key={i}
                onClick={() => jumpTo(i)}
                style={{
                  width: i === currentIdx ? 20 : 8, height: 8, borderRadius: 4,
                  background: i === currentIdx ? 'var(--color-black)' : 'var(--color-gray)',
                  border: '1.5px solid var(--color-black)', padding: 0,
                  cursor: (phase !== 'idle' || i === currentIdx) ? 'default' : 'pointer',
                  transition: 'all 0.3s cubic-bezier(0.4,0,0.2,1)',
                  flexShrink: 0,
                }}
              />
            ))}
          </div>
        ) : (
          <div style={{
            fontSize: 14, fontWeight: 800, letterSpacing: '0.5px',
            display: 'flex', gap: 4, alignItems: 'center',
          }}>
            <span style={{ color: 'var(--color-black)' }}>{currentIdx + 1}</span>
            <span style={{ color: 'var(--dim)' }}>/</span>
            <span style={{ color: 'var(--dim)' }}>{total}</span>
          </div>
        )}
      </div>
    </div>
  )
}
