// Streaming and summary completions use private model and routing settings.
import type { ProviderMessage } from './prompt'
import { isChatConfigured } from '../ai-config'
export { isChatConfigured } from '../ai-config'

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY?.trim() ?? ''

const OPENROUTER_CHAT_MODEL =
  process.env.OPENROUTER_CHAT_MODEL?.trim() ?? ''

const OPENROUTER_SITE_URL =
  process.env.OPENROUTER_SITE_URL?.trim() ||
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  ''
const OPENROUTER_APP_NAME = process.env.OPENROUTER_APP_NAME?.trim() || 'Aieo'

// Provider slugs and their priority are supplied by the deployment.
const CHAT_PROVIDERS = (
  process.env.OPENROUTER_CHAT_PROVIDER_ORDER || ''
)
  .split(/[,\n;]/)
  .map((s) => s.trim())
  .filter(Boolean)
const OPENROUTER_CHAT_PROVIDER_ONLY = ['1', 'true', 'yes'].includes(
  (process.env.OPENROUTER_CHAT_PROVIDER_ONLY || '').trim().toLowerCase(),
)

/** Hard ceiling on a single chat turn — aborts a stalled upstream stream. */
export const CHAT_HARD_TIMEOUT_MS = 240_000

/**
 * Ceiling on assistant output. Generous on purpose: a planning-help reply
 * can run much longer than a terse edit clarification, so we only want
 * this to catch a genuine runaway, not to clip normal answers. The system
 * prompt is what keeps replies appropriately concise. Override via env.
 */
const CHAT_MAX_OUTPUT_TOKENS =
  Number(process.env.OPENROUTER_CHAT_MAX_OUTPUT_TOKENS) || 10_000

/** Thrown when the provider call fails BEFORE producing usable content.
 *  The route treats this as "API error" → the user is not charged. */
export class ChatProviderError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.name = 'ChatProviderError'
    this.status = status
  }
}

export interface ChatStreamResult {
  content: string
  usage: unknown | null
  finishReason: string | null
  upstreamProvider: string | null
  /** True when the stream ended early after emitting some content. */
  truncated: boolean
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

/**
 * Stream one chat completion. `onDelta` is invoked with each text chunk as
 * it arrives. `abortSignal` is the caller's HARD-timeout / shutdown signal
 * — it is intentionally NOT wired to the browser connection, so a user who
 * closes the tab does not abort the upstream call (we still need the final
 * usage to bill correctly).
 *
 * Throws ChatProviderError if the call fails before any content is
 * produced. If the stream dies mid-way it returns what it has with
 * `truncated: true` so the route can persist a partial reply and bill it.
 */
export async function streamChatCompletion(
  messages: ProviderMessage[],
  onDelta: (chunk: string) => void,
  abortSignal: AbortSignal,
): Promise<ChatStreamResult> {
  if (!isChatConfigured()) {
    throw new ChatProviderError('Chat is not configured', 500)
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
  }
  if (OPENROUTER_SITE_URL) headers['HTTP-Referer'] = OPENROUTER_SITE_URL
  if (OPENROUTER_APP_NAME) headers['X-OpenRouter-Title'] = OPENROUTER_APP_NAME

  const payload: Record<string, unknown> = {
    model: OPENROUTER_CHAT_MODEL,
    messages,
    stream: true,
    max_tokens: CHAT_MAX_OUTPUT_TOKENS,
    usage: { include: true },
    provider: {
      order: CHAT_PROVIDERS,
      allow_fallbacks: !OPENROUTER_CHAT_PROVIDER_ONLY,
    },
  }

  let resp: Response
  try {
    resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: abortSignal,
      body: JSON.stringify(payload),
    })
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') {
      throw new ChatProviderError('Chat timed out', 504)
    }
    throw new ChatProviderError(
      `Chat provider unreachable: ${truncate(String(e), 160)}`,
    )
  }

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '')
    throw new ChatProviderError(
      `OpenRouter ${resp.status}: ${truncate(errText, 200)}`,
      resp.status >= 500 ? 502 : resp.status,
    )
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let content = ''
  let sseBuffer = ''
  let usage: unknown | null = null
  let finishReason: string | null = null
  let upstreamProvider: string | null = null
  let truncated = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      sseBuffer += decoder.decode(value, { stream: true })
      const lines = sseBuffer.split('\n')
      sseBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        let chunk: any
        try {
          chunk = JSON.parse(jsonStr)
        } catch {
          continue // keepalive comment / split chunk — ignore
        }
        if (chunk?.error) {
          // An error mid-stream after content is a truncation, not a hard
          // failure — keep what we have. Before any content it's fatal.
          if (content.length === 0) {
            const code = Number(chunk.error?.code) || 502
            throw new ChatProviderError(
              `OpenRouter stream error: ${truncate(
                String(chunk.error?.message ?? 'unknown'),
                200,
              )}`,
              code >= 500 ? 502 : code,
            )
          }
          truncated = true
          break
        }
        if (
          !upstreamProvider &&
          typeof chunk?.provider === 'string' &&
          chunk.provider.length > 0
        ) {
          upstreamProvider = chunk.provider
        }
        const choice = chunk?.choices?.[0]
        const delta = choice?.delta ?? {}
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content
          try {
            onDelta(delta.content)
          } catch {
            /* consumer (client) gone — keep draining for usage */
          }
        }
        if (
          typeof choice?.finish_reason === 'string' &&
          choice.finish_reason.length > 0
        ) {
          finishReason = choice.finish_reason
        }
        if (chunk.usage) usage = chunk.usage
      }
    }
  } catch (e) {
    if (e instanceof ChatProviderError) throw e
    // A read error after we already have content → truncated, still billable.
    if (content.length > 0) {
      truncated = true
    } else {
      throw new ChatProviderError(
        `Chat stream failed: ${truncate(String(e), 160)}`,
      )
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* ignore */
    }
  }

  return { content, usage, finishReason, upstreamProvider, truncated }
}

export interface ChatCompletionResult {
  content: string
  usage: unknown | null
}

/**
 * Non-streamed completion — used for the conversation-summary call. Best
 * effort: the caller falls back to plain truncation if this throws, so it
 * never blocks the student's actual reply.
 */
export async function chatCompletionOnce(
  messages: ProviderMessage[],
  maxTokens: number,
  timeoutMs = 30_000,
): Promise<ChatCompletionResult> {
  if (!isChatConfigured()) {
    throw new ChatProviderError('Chat is not configured', 500)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
  }
  if (OPENROUTER_SITE_URL) headers['HTTP-Referer'] = OPENROUTER_SITE_URL
  if (OPENROUTER_APP_NAME) headers['X-OpenRouter-Title'] = OPENROUTER_APP_NAME

  try {
    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: OPENROUTER_CHAT_MODEL,
        messages,
        stream: false,
        max_tokens: maxTokens,
        usage: { include: true },
        provider: {
          order: CHAT_PROVIDERS,
          allow_fallbacks: !OPENROUTER_CHAT_PROVIDER_ONLY,
        },
      }),
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new ChatProviderError(
        `OpenRouter ${resp.status}: ${truncate(errText, 160)}`,
      )
    }
    const data: any = await resp.json()
    const content: string = data?.choices?.[0]?.message?.content ?? ''
    return { content, usage: data?.usage ?? null }
  } catch (e) {
    if (e instanceof ChatProviderError) throw e
    throw new ChatProviderError(`Chat summary failed: ${truncate(String(e), 160)}`)
  } finally {
    clearTimeout(timer)
  }
}
