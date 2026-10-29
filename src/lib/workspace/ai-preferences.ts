'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AiProvider } from '@/lib/ai-feedback/providers'

// A workspace's AI feedback preferences, remembered in this browser for that
// workspace, so a choice made once carries across its boxes and reloads.
// Each workspace starts from the defaults: high thinking off (the slower,
// more thorough mode is opt-in), the task prompt included (only a stored
// 'false' turns it off, matching the server's default) and Venice.
export function useAiPreferences(projectId: string | undefined) {
  const [highThinking, setHighThinkingState] = useState(false)
  const [includePrompt, setIncludePromptState] = useState(true)
  const [provider, setProviderState] = useState<AiProvider>('venice')

  useEffect(() => {
    if (!projectId) return
    try {
      setHighThinkingState(localStorage.getItem(`aiHighThinking:${projectId}`) === 'true')
      setIncludePromptState(localStorage.getItem(`aiIncludePrompt:${projectId}`) !== 'false')
      setProviderState(localStorage.getItem(`aiProvider:${projectId}`) === 'openrouter' ? 'openrouter' : 'venice')
    } catch { /* storage unavailable: keep the defaults */ }
  }, [projectId])

  const remember = useCallback((key: string, value: string) => {
    if (!projectId) return
    try { localStorage.setItem(`${key}:${projectId}`, value) } catch { /* storage unavailable */ }
  }, [projectId])

  const setHighThinking = useCallback((v: boolean) => {
    setHighThinkingState(v)
    remember('aiHighThinking', String(v))
  }, [remember])
  const setIncludePrompt = useCallback((v: boolean) => {
    setIncludePromptState(v)
    remember('aiIncludePrompt', String(v))
  }, [remember])
  const setProvider = useCallback((v: AiProvider) => {
    setProviderState(v)
    remember('aiProvider', v)
  }, [remember])

  return { highThinking, includePrompt, provider, setHighThinking, setIncludePrompt, setProvider }
}
