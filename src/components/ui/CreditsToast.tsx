'use client'

import { createContext, useContext, useState, useCallback, useRef, ReactNode } from 'react'

interface CreditsCompletePayload {
  kind: 'credits'
  used: number
  remaining: number
}

interface InfoPayload {
  kind: 'info'
  title: string
  body: string
}

interface SuccessPayload {
  kind: 'success'
  title: string
  body?: string
}

type ToastPayload = CreditsCompletePayload | InfoPayload | SuccessPayload

interface CreditsToastContextType {
  /** Bottom-right "AI review complete" toast with credit numbers. */
  show: (payload: { used: number; remaining: number }) => void
  /** Bottom-right info toast (e.g., "AI feedback can take up to 5 min"). */
  showInfo: (payload: { title: string; body: string; durationMs?: number }) => void
  /** Bottom-right success toast (green tick + title), e.g. "Task created!". */
  showSuccess: (payload: { title: string; body?: string; durationMs?: number }) => void
  /** Hide whichever toast is currently up. */
  dismiss: () => void
}

const CreditsToastContext = createContext<CreditsToastContextType>({
  show: () => {},
  showInfo: () => {},
  showSuccess: () => {},
  dismiss: () => {},
})

/**
 * Bottom-right slide-in notification. Two flavours:
 *   - `show({used, remaining})`  — green tick, credit numbers after a job.
 *   - `showInfo({title, body})`  — amber info, used to nudge the user
 *                                  after they kick off an AI run.
 * Single toast slot — calling either replaces whatever's there.
 *
 * Its container is the page's bottom-right corner (#corner-toasts):
 * notification toasts (NotificationsProvider) stack above this one.
 */
export function CreditsToastProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<ToastPayload | null>(null)
  const [visible, setVisible] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const armTimers = useCallback((durationMs: number) => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
    if (clearTimer.current) clearTimeout(clearTimer.current)
    hideTimer.current = setTimeout(() => setVisible(false), durationMs)
    clearTimer.current = setTimeout(() => setPayload(null), durationMs + 400)
  }, [])

  const show = useCallback((p: { used: number; remaining: number }) => {
    setPayload({ kind: 'credits', used: p.used, remaining: p.remaining })
    setVisible(true)
    armTimers(5000)
  }, [armTimers])

  const showInfo = useCallback(
    (p: { title: string; body: string; durationMs?: number }) => {
      setPayload({ kind: 'info', title: p.title, body: p.body })
      setVisible(true)
      armTimers(p.durationMs ?? 7000)
    },
    [armTimers],
  )

  const showSuccess = useCallback(
    (p: { title: string; body?: string; durationMs?: number }) => {
      setPayload({ kind: 'success', title: p.title, body: p.body })
      setVisible(true)
      armTimers(p.durationMs ?? 4000)
    },
    [armTimers],
  )

  const dismiss = useCallback(() => {
    setVisible(false)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    if (clearTimer.current) clearTimeout(clearTimer.current)
    clearTimer.current = setTimeout(() => setPayload(null), 400)
  }, [])

  return (
    <CreditsToastContext.Provider value={{ show, showInfo, showSuccess, dismiss }}>
      {children}
      <div id="corner-toasts" className="corner-toasts">
        <div
          className={`credits-toast${visible ? ' show' : ''}${payload ? '' : ' parked'}${payload?.kind === 'info' ? ' info' : ''}`}
          onClick={dismiss}
          style={{ cursor: visible ? 'pointer' : undefined }}
          role="status"
          aria-live="polite"
        >
          {payload?.kind === 'credits' && (
            <>
              <div className="credits-toast-row">
                <span className="credits-toast-icon" aria-hidden="true">✓</span>
                <span className="credits-toast-title">AI review complete</span>
              </div>
              <div className="credits-toast-row credits-toast-numbers">
                <span><strong>{payload.used.toLocaleString()}</strong> credits used</span>
                <span className="credits-toast-sep">·</span>
                <span><strong>{payload.remaining.toLocaleString()}</strong> remaining</span>
              </div>
            </>
          )}
          {payload?.kind === 'info' && (
            <>
              <div className="credits-toast-row">
                <span className="credits-toast-icon credits-toast-icon-info" aria-hidden="true">i</span>
                <span className="credits-toast-title">{payload.title}</span>
              </div>
              <div className="credits-toast-row credits-toast-body">
                {payload.body}
              </div>
            </>
          )}
          {payload?.kind === 'success' && (
            <>
              <div className="credits-toast-row">
                <span className="credits-toast-icon" aria-hidden="true">✓</span>
                <span className="credits-toast-title">{payload.title}</span>
              </div>
              {payload.body && (
                <div className="credits-toast-row credits-toast-body">
                  {payload.body}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </CreditsToastContext.Provider>
  )
}

export const useCreditsToast = () => useContext(CreditsToastContext)
