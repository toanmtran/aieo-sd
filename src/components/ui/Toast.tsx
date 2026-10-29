'use client'

import { createContext, useContext, useState, ReactNode, useCallback, useRef } from 'react'

interface ToastContextType {
  toast: (message: string, type?: 'success' | 'error') => void
}

const ToastContext = createContext<ToastContextType>({ toast: () => {} })

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('')
  const [type, setType] = useState<'success' | 'error'>('success')
  const [visible, setVisible] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const toast = useCallback((msg: string, t: 'success' | 'error' = 'success') => {
    setMessage(msg)
    setType(t)
    setVisible(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    // Rate-limit / long error messages stay visible longer
    const isRateLimit = t === 'error' && (
      msg.toLowerCase().includes('wait') ||
      msg.toLowerCase().includes('limit') ||
      msg.toLowerCase().includes('too many') ||
      msg.toLowerCase().includes('maximum') ||
      msg.toLowerCase().includes('try again')
    )
    timerRef.current = setTimeout(() => setVisible(false), isRateLimit ? 6000 : 2500)
  }, [])

  const dismiss = useCallback(() => {
    setVisible(false)
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="toast-container">
        <div className={`toast ${visible ? 'show' : ''} ${type === 'error' ? 'error' : ''}`} onClick={dismiss} style={{ cursor: visible ? 'pointer' : undefined }}>
          {message}
        </div>
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
