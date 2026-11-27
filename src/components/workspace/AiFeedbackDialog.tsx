'use client'

import { useEffect, useState } from 'react'
import Modal from '@/components/ui/Modal'
import type { AiProvider } from '@/lib/ai-feedback/providers'

/** Chooses review options; job execution and editor state belong to the caller. */
export default function AiFeedbackDialog({ open, isAdmin, includePrompt, provider, onClose, onConfirm }: {
  open: boolean; isAdmin: boolean; includePrompt: boolean; provider: AiProvider
  onClose: () => void
  onConfirm: (includePrompt: boolean, provider: AiProvider) => void
}) {
  const [aiModalIncludePrompt, setAiModalIncludePrompt] = useState(includePrompt)
  const [aiModalProvider, setAiModalProvider] = useState(provider)
  useEffect(() => {
    if (open) { setAiModalIncludePrompt(includePrompt); setAiModalProvider(provider) }
  }, [open, includePrompt, provider])
  return (
      <Modal open={open} onClose={onClose}>
        <h3 className="text-xl font-extrabold text-black mb-2">Run AI feedback?</h3>
        <p className="text-base font-medium text-black mb-5 leading-relaxed">
          The AI will review the current text and add tracked edits and comments.
        </p>
        <div className="ws-ai-toggles">
          <label className="ws-ai-toggle">
            <span className="ws-ai-toggle-label">
              <span className="ws-ai-toggle-title">Include Task Prompt</span>
              <span className="ws-ai-toggle-sub">Send the question as context</span>
            </span>
            <span
              className={`ws-ai-toggle-switch${aiModalIncludePrompt ? ' on' : ''}`}
              role="switch"
              aria-checked={aiModalIncludePrompt}
              tabIndex={0}
              onClick={() => setAiModalIncludePrompt(v => !v)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  setAiModalIncludePrompt(v => !v)
                }
              }}
            >
              <span className="ws-ai-toggle-knob" />
            </span>
          </label>
          {isAdmin && (
            <div className="ws-ai-provider-row" role="group" aria-label="AI provider">
              <span className="ws-ai-toggle-label">
                <span className="ws-ai-toggle-title">AI Provider</span>
                <span className="ws-ai-toggle-sub">Choose the upstream service for this run</span>
              </span>
              <span className="ws-ai-provider-segment">
                <button
                  type="button"
                  className={aiModalProvider === 'venice' ? 'active' : ''}
                  onClick={() => setAiModalProvider('venice')}
                >
                  Venice
                </button>
                <button
                  type="button"
                  className={aiModalProvider === 'openrouter' ? 'active' : ''}
                  onClick={() => setAiModalProvider('openrouter')}
                >
                  OpenRouter
                </button>
              </span>
            </div>
          )}
        </div>
        <div className="flex gap-3 justify-end mt-6">
          <button
            onClick={onClose}
            className="btn-ghost text-sm py-2 px-5"
          >
            Cancel
          </button>
          <button
            onClick={() => onConfirm(aiModalIncludePrompt, isAdmin ? aiModalProvider : 'venice')}
            className="btn-primary text-sm py-2 px-5"
          >
            Submit
          </button>
        </div>
      </Modal>
  )
}
