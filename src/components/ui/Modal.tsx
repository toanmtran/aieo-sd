'use client'

import { ReactNode, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

interface ModalProps {
  open: boolean
  onClose: () => void
  children: ReactNode
}

// Rendered into <body>, not where the modal is used: an ancestor with a
// transform (any fadeUp-animated section, say) becomes the containing block
// for position: fixed, so an in-place overlay only covered that section and
// centred the dialog within it instead of on screen.
// Open overlays, innermost last: Escape closes only the top one.
const openOverlays: object[] = []

export function Overlay({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const me = {}
    openOverlays.push(me)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openOverlays[openOverlays.length - 1] === me) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden' // the page behind doesn't scroll
    return () => {
      openOverlays.splice(openOverlays.indexOf(me), 1)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [])

  return createPortal(
    // Closes on a press that starts on the backdrop, so a text selection
    // dragged out of the dialog doesn't dismiss it.
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      {children}
    </div>,
    document.body,
  )
}

export default function Modal({ open, onClose, children }: ModalProps) {
  if (!open) return null
  return (
    <Overlay onClose={onClose}>
      <div className="modal-box" role="dialog" aria-modal="true">
        {children}
      </div>
    </Overlay>
  )
}

// A notice with one button that dismisses it.
export function AlertModal({ open, onClose, title, children, buttonText = 'OK' }: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  buttonText?: string
}) {
  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="text-xl font-extrabold text-black mb-2">{title}</h3>
      <div className="text-base font-medium text-black mb-6 leading-relaxed space-y-3">{children}</div>
      <div className="flex justify-end">
        <button onClick={onClose} className="btn-primary text-sm py-2 px-5" autoFocus>
          {buttonText}
        </button>
      </div>
    </Modal>
  )
}

interface ConfirmModalProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message?: string
  confirmText?: string
  danger?: boolean
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirm',
  danger = false,
}: ConfirmModalProps) {
  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="text-xl font-extrabold text-black mb-2">{title}</h3>
      {message && <p className="text-base font-medium text-black mb-6 leading-relaxed">{message}</p>}
      <div className="flex gap-3 justify-end">
        <button onClick={onClose} className="btn-ghost text-sm py-2 px-5">
          Cancel
        </button>
        <button
          onClick={() => { onConfirm(); onClose() }}
          className={`${danger ? 'btn-danger' : 'btn-primary'} text-sm py-2 px-5`}
        >
          {confirmText}
        </button>
      </div>
    </Modal>
  )
}
