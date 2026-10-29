// The model providers behind AI feedback: which one (and which attempt)
// a call goes to, and one streamed call with the job's Stop button
// polled while it runs.

import { isAborted } from '@/lib/ai-feedback/job-store'
import { truncate } from '@/lib/utils'
import { feedbackPricing, isFeedbackConfigured } from '../ai-config'

/* eslint-disable @typescript-eslint/no-explicit-any */

// The upstreams that can serve an AI review: Venice by default, OpenRouter
// as the fallback and the admin test path (see worker.ts).
export type AiProvider = 'openrouter' | 'venice'

export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY?.trim() ?? ''
export const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL?.trim() ?? ''
export const OPENROUTER_SITE_URL =
  process.env.OPENROUTER_SITE_URL?.trim() ||
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  ''
export const OPENROUTER_APP_NAME = process.env.OPENROUTER_APP_NAME?.trim() || 'Aieo'

// Provider order and fallback policy are configured per deployment.
// Slugs are case-sensitive; confirm them in the provider dashboard.
export const OPENROUTER_PROVIDER_ORDER = (process.env.OPENROUTER_PROVIDER_ORDER || '')
  .split(/[,\n;]/)
  .map((s) => s.trim())
  .filter(Boolean)
export const OPENROUTER_PROVIDER_ONLY = ['1', 'true', 'yes'].includes(
  (process.env.OPENROUTER_PROVIDER_ONLY || '').trim().toLowerCase(),
)

// Venice uses its own model slug and API key.
export const VENICE_API_KEY = process.env.VENICE_API_KEY?.trim() ?? ''
export const VENICE_MODEL = process.env.VENICE_MODEL?.trim() ?? ''
export const VENICE_BASE_URL = process.env.VENICE_BASE_URL?.trim() || 'https://api.venice.ai/api/v1'


export const OPENROUTER_MAX_ATTEMPTS = 2
export const VENICE_MAX_ATTEMPTS = 2

export interface AiProviderAttempt {
  provider: AiProvider
  apiKey: string
  attemptIndex: number
  attemptCount: number
  model: string
}

export function pickAiProviderAttempt(
  provider: AiProvider,
  exclude: Set<number> = new Set(),
): AiProviderAttempt {
  if (!isFeedbackConfigured(provider)) {
    throw new Error('AI feedback is not configured')
  }
  // 'venice' jobs try Venice first (slots 0..VENICE_MAX_ATTEMPTS-1) and
  // fall back to OpenRouter (slots after that) when every Venice slot has
  // failed. OpenRouter uses the configured provider routing.
  // This makes Venice the primary throughput path while keeping a safety
  // net for the times Venice itself is down.
  if (provider === 'venice') {
    const veniceConfigured = Boolean(VENICE_API_KEY && VENICE_MODEL)
    const openrouterConfigured = Boolean(OPENROUTER_API_KEY && OPENROUTER_MODEL)
    const veniceSlots = veniceConfigured ? VENICE_MAX_ATTEMPTS : 0
    const openrouterSlots = openrouterConfigured ? OPENROUTER_MAX_ATTEMPTS : 0
    const totalSlots = veniceSlots + openrouterSlots
    if (totalSlots === 0) {
      throw new Error('Neither VENICE_API_KEY nor OPENROUTER_API_KEY configured on the server')
    }
    for (let idx = 0; idx < totalSlots; idx++) {
      if (exclude.has(idx)) continue
      if (idx < veniceSlots) {
        return {
          provider: 'venice',
          apiKey: VENICE_API_KEY,
          attemptIndex: idx,
          attemptCount: totalSlots,
          model: VENICE_MODEL,
        }
      }
      return {
        provider: 'openrouter',
        apiKey: OPENROUTER_API_KEY,
        attemptIndex: idx,
        attemptCount: totalSlots,
        model: OPENROUTER_MODEL,
      }
    }
    throw new Error('All Venice + OpenRouter fallback attempts have been tried for this call')
  }

  if (!OPENROUTER_API_KEY || !OPENROUTER_MODEL) {
    throw new Error('OPENROUTER_API_KEY not configured on the server')
  }
  for (let idx = 0; idx < OPENROUTER_MAX_ATTEMPTS; idx++) {
    if (exclude.has(idx)) continue
    return {
      provider,
      apiKey: OPENROUTER_API_KEY,
      attemptIndex: idx,
      attemptCount: OPENROUTER_MAX_ATTEMPTS,
      model: OPENROUTER_MODEL,
    }
  }
  throw new Error('All OpenRouter attempts have been tried for this call')
}

// How often the streaming loop checks the job's status column for an
// abort flag. Lower = snappier Stop button, but more reads on the jobs
// table per second of streaming. 2s is a good balance: a "Stop" click
// cancels the provider stream within ~2s.
export const ABORT_POLL_INTERVAL_MS = 2_000

export class AbortError extends Error {
  constructor() {
    super('aborted')
    this.name = 'AbortError'
  }
}

// Thrown when the upstream model provider rate-limits us, is out of
// balance, or is unavailable (HTTP 402 / 429 / 5xx). Distinct from a generic
// fetch error so processJob() can tag the job row with a sentinel the
// client recognises and renders as a "system busy" modal rather than
// dumping the technical error string into an alert.
export class SystemBusyError extends Error {
  constructor(public upstream: string) {
    super('system_busy')
    this.name = 'SystemBusyError'
  }
}

// Thrown by the streaming reader when an attempt has spent the configured
// elapsed budget (STUCK_GUARD_ELAPSED_MS) producing thinking tokens but
// has not yet produced a single text token. Indicates the model is stuck
// in pure-thought mode and will not transition to output. The round-2
// retry loop catches this and starts the next attempt instead of letting
// the attempt run to completion and return an empty review.
export class StuckThinkingError extends Error {
  constructor(public elapsedMs: number, public thoughtChars: number) {
    super('stuck_thinking')
    this.name = 'StuckThinkingError'
  }
}

// ─── Provider streaming with abort polling ─────────────────────────────

export async function callAiProviderOnce(
  provider: AiProvider,
  text: string,
  apiKey: string,
  attemptIndex: number,
  attemptCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null; upstreamProvider: string | null }> {
  if (provider === 'venice') {
    return callVeniceOnce(
      text, apiKey, attemptIndex, attemptCount,
      jobId, roundIndex, systemPrompt,
      hardTimeoutMs, thinkingLevel, onFirstText,
    )
  }
  return callOpenRouterOnce(
    text, apiKey, attemptIndex, attemptCount,
    jobId, roundIndex, systemPrompt,
    hardTimeoutMs, thinkingLevel, onFirstText,
  )
}

export async function callOpenRouterOnce(
  text: string,
  apiKey: string,
  attemptIndex: number,
  attemptCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null; upstreamProvider: string | null }> {
  feedbackPricing()
  if (!apiKey?.trim() || !OPENROUTER_MODEL) throw new Error('AI feedback is not configured')
  console.log(`[Job ${jobId}] [Round ${roundIndex + 1}] Using OpenRouter (${OPENROUTER_MODEL}) attempt ${attemptIndex + 1}/${attemptCount}`)
  const controller = new AbortController()
  const hardTimeout = setTimeout(() => controller.abort(), hardTimeoutMs)

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  if (OPENROUTER_SITE_URL) headers['HTTP-Referer'] = OPENROUTER_SITE_URL
  if (OPENROUTER_APP_NAME) headers['X-OpenRouter-Title'] = OPENROUTER_APP_NAME

  const payload: Record<string, unknown> = {
    model: OPENROUTER_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text },
    ],
    stream: true,
    reasoning: {
      effort: thinkingLevel.toLowerCase(),
      exclude: false,
    },
  }
  if (OPENROUTER_PROVIDER_ORDER.length > 0) {
    payload.provider = {
      order: OPENROUTER_PROVIDER_ORDER,
      allow_fallbacks: !OPENROUTER_PROVIDER_ONLY,
    }
  }

  let resp: Response
  try {
    resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
  } catch (e) {
    clearTimeout(hardTimeout)
    if ((e as any)?.name === 'AbortError') throw new AbortError()
    throw e
  }

  if (!resp.ok) {
    clearTimeout(hardTimeout)
    const errText = await resp.text().catch(() => '')
    if (resp.status === 402 || resp.status === 429 || resp.status >= 500) {
      throw new SystemBusyError(`OpenRouter ${resp.status}: ${truncate(errText, 200)}`)
    }
    throw new Error(`OpenRouter ${resp.status}: ${truncate(errText, 200)}`)
  }

  const reader = resp.body!.getReader()
  const decoder = new TextDecoder()
  let reviewText = ''
  let sseBuffer = ''
  let usageMetadata: any = null
  let finishReason: string | null = null
  // OpenRouter stamps each SSE chunk with the actual upstream provider
  // that it routed the call to. Capture the first
  // value we see — it stays constant across the rest of the stream — so
  // telemetry can show which host actually served the round.
  let upstreamProvider: string | null = null
  let lastAbortCheck = Date.now()
  let lastLog = Date.now()
  let textBuffer = ''
  let reasoningBufferChars = 0
  let cumulativeReasoningChars = 0
  let firstTextSignalled = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      if (Date.now() - lastAbortCheck > ABORT_POLL_INTERVAL_MS) {
        lastAbortCheck = Date.now()
        if (await isAborted(jobId)) {
          try { await reader.cancel() } catch { /* ignore */ }
          controller.abort()
          throw new AbortError()
        }
      }

      sseBuffer += decoder.decode(value, { stream: true })
      const lines = sseBuffer.split('\n')
      sseBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        try {
          const chunk = JSON.parse(jsonStr)
          if (chunk?.error) {
            const code = Number(chunk.error?.code) || 500
            const message = String(chunk.error?.message ?? 'stream error')
            if (code === 402 || code === 429 || code >= 500) {
              throw new SystemBusyError(`OpenRouter stream ${code}: ${truncate(message, 200)}`)
            }
            throw new Error(`OpenRouter stream ${code}: ${truncate(message, 200)}`)
          }

          if (!upstreamProvider && typeof chunk?.provider === 'string' && chunk.provider.length > 0) {
            upstreamProvider = chunk.provider
            console.log(`[Job ${jobId}] [Round ${roundIndex + 1}] OpenRouter routed to upstream: ${upstreamProvider}`)
          }

          const choice = chunk?.choices?.[0]
          const delta = choice?.delta ?? {}
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            reviewText += delta.content
            textBuffer += delta.content
            if (!firstTextSignalled && onFirstText) {
              firstTextSignalled = true
              try { onFirstText() } catch (e: any) {
                console.warn('[ai-feedback] onFirstText threw', e?.message ?? e)
              }
            }
          }

          if (typeof delta.reasoning === 'string') {
            reasoningBufferChars += delta.reasoning.length
            cumulativeReasoningChars += delta.reasoning.length
          }
          const reasoningDetails = Array.isArray(delta.reasoning_details) ? delta.reasoning_details : []
          for (const detail of reasoningDetails) {
            const chunkText = typeof detail?.text === 'string'
              ? detail.text
              : typeof detail?.summary === 'string'
                ? detail.summary
                : ''
            reasoningBufferChars += chunkText.length
            cumulativeReasoningChars += chunkText.length
          }

          if (typeof choice?.finish_reason === 'string' && choice.finish_reason.length > 0) {
            finishReason = choice.finish_reason
          }
          if (chunk.usage) {
            usageMetadata = chunk.usage
          }
        } catch (err) {
          if (
            err instanceof SystemBusyError ||
            (err instanceof Error && err.message.startsWith('OpenRouter stream'))
          ) throw err
          // Ignore malformed SSE lines; OpenRouter can send keepalive
          // comments and proxies occasionally split chunks oddly.
        }
      }

      if (Date.now() - lastLog > 5000) {
        console.log(`[Job ${jobId}] [OPENROUTER STREAMING] +${reasoningBufferChars} chars of reasoning, +${textBuffer.length} chars of text.`)
        if (textBuffer.length > 0) {
          const cleanText = textBuffer.replace(/\n/g, ' ').slice(-150)
          console.log(`[Job ${jobId}] [OPENROUTER LATEST TEXT] ...${cleanText}`)
        }
        reasoningBufferChars = 0
        textBuffer = ''
        lastLog = Date.now()
      }
    }
  } finally {
    clearTimeout(hardTimeout)
    try { reader.releaseLock() } catch { /* ignore */ }
  }

  return { reviewText, usageMetadata, finishReason, upstreamProvider }
}

// Direct Venice AI call. Errors bubble up
// to the retry loop, which then falls back to the OpenRouter path. SSE
// stream shape is OpenAI-compatible (Venice runs an OpenAI-compatible
// gateway) so the chunk handling mirrors callOpenRouterOnce — minus the
// `provider` field (Venice IS the upstream, there's no intermediary).
export async function callVeniceOnce(
  text: string,
  apiKey: string,
  attemptIndex: number,
  attemptCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null; upstreamProvider: string | null }> {
  feedbackPricing()
  if (!apiKey?.trim() || !VENICE_MODEL) throw new Error('AI feedback is not configured')
  console.log(`[Job ${jobId}] [Round ${roundIndex + 1}] Using Venice (${VENICE_MODEL}) attempt ${attemptIndex + 1}/${attemptCount}`)
  const controller = new AbortController()
  const hardTimeout = setTimeout(() => controller.abort(), hardTimeoutMs)

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }

  // Venice accepts the OpenAI Chat Completions shape plus a
  // `venice_parameters` block. We:
  //   - disable Venice's system-prompt injection so the only instructions
  //     the model sees are our own;
  //   - keep thinking content in the response (strip_thinking_response:false)
  //     so the model emits reasoning tokens we can capture for telemetry;
  //   - set reasoning.effort so reasoning-capable models do a thinking pass.
  //
  // Important shape note: Venice puts thinking content on
  // `delta.reasoning_content` (NOT `delta.reasoning` / `delta.reasoning_details`
  // like OpenRouter does). The stream loop below captures both so behaviour
  // is uniform across providers. Some responses omit the reasoning split:
  // `usage.completion_tokens_details.reasoning_tokens` is
  // left null even though those tokens DO count in `usage.completion_tokens`;
  // we estimate the split end-of-stream from streamed char ratios so the
  // admin Text vs Thoughts breakdown stays honest.
  const payload: Record<string, unknown> = {
    model: VENICE_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text },
    ],
    stream: true,
    stream_options: { include_usage: true },
    reasoning: { effort: thinkingLevel.toLowerCase() },
    venice_parameters: {
      include_venice_system_prompt: false,
      strip_thinking_response: false,
    },
  }

  let resp: Response
  try {
    resp = await fetch(`${VENICE_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
  } catch (e) {
    clearTimeout(hardTimeout)
    if ((e as any)?.name === 'AbortError') throw new AbortError()
    throw e
  }

  if (!resp.ok) {
    clearTimeout(hardTimeout)
    const errText = await resp.text().catch(() => '')
    if (resp.status === 402 || resp.status === 429 || resp.status >= 500) {
      throw new SystemBusyError(`Venice ${resp.status}: ${truncate(errText, 200)}`)
    }
    throw new Error(`Venice ${resp.status}: ${truncate(errText, 200)}`)
  }

  const reader = resp.body!.getReader()
  const decoder = new TextDecoder()
  let reviewText = ''
  let sseBuffer = ''
  let usageMetadata: any = null
  let finishReason: string | null = null
  let lastAbortCheck = Date.now()
  let lastLog = Date.now()
  let textBuffer = ''
  let reasoningBufferChars = 0
  let cumulativeReasoningChars = 0
  let firstTextSignalled = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      if (Date.now() - lastAbortCheck > ABORT_POLL_INTERVAL_MS) {
        lastAbortCheck = Date.now()
        if (await isAborted(jobId)) {
          try { await reader.cancel() } catch { /* ignore */ }
          controller.abort()
          throw new AbortError()
        }
      }

      sseBuffer += decoder.decode(value, { stream: true })
      const lines = sseBuffer.split('\n')
      sseBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        try {
          const chunk = JSON.parse(jsonStr)
          if (chunk?.error) {
            const code = Number(chunk.error?.code) || 500
            const message = String(chunk.error?.message ?? 'stream error')
            if (code === 402 || code === 429 || code >= 500) {
              throw new SystemBusyError(`Venice stream ${code}: ${truncate(message, 200)}`)
            }
            throw new Error(`Venice stream ${code}: ${truncate(message, 200)}`)
          }

          const choice = chunk?.choices?.[0]
          const delta = choice?.delta ?? {}
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            reviewText += delta.content
            textBuffer += delta.content
            if (!firstTextSignalled && onFirstText) {
              firstTextSignalled = true
              try { onFirstText() } catch (e: any) {
                console.warn('[ai-feedback] onFirstText threw', e?.message ?? e)
              }
            }
          }

          // Reasoning capture. Venice uses `delta.reasoning_content` for
          // thinking content (confirmed by support 2026-05-29). We also
          // accept the OpenRouter-style `delta.reasoning` and
          // `delta.reasoning_details` shapes for forward-compatibility in
          // case Venice normalises later. Count chars for telemetry; the
          // review text the user sees is `delta.content` only.
          if (typeof delta.reasoning_content === 'string') {
            reasoningBufferChars += delta.reasoning_content.length
            cumulativeReasoningChars += delta.reasoning_content.length
          }
          if (typeof delta.reasoning === 'string') {
            reasoningBufferChars += delta.reasoning.length
            cumulativeReasoningChars += delta.reasoning.length
          }
          const reasoningDetails = Array.isArray(delta.reasoning_details) ? delta.reasoning_details : []
          for (const detail of reasoningDetails) {
            const chunkText = typeof detail?.text === 'string'
              ? detail.text
              : typeof detail?.summary === 'string'
                ? detail.summary
                : ''
            reasoningBufferChars += chunkText.length
            cumulativeReasoningChars += chunkText.length
          }

          if (typeof choice?.finish_reason === 'string' && choice.finish_reason.length > 0) {
            finishReason = choice.finish_reason
          }
          if (chunk.usage) {
            usageMetadata = chunk.usage
          }
        } catch (err) {
          if (
            err instanceof SystemBusyError ||
            (err instanceof Error && err.message.startsWith('Venice stream'))
          ) throw err
          // Ignore malformed SSE lines (keepalives, split chunks).
        }
      }

      if (Date.now() - lastLog > 5000) {
        console.log(`[Job ${jobId}] [VENICE STREAMING] +${reasoningBufferChars} chars of reasoning, +${textBuffer.length} chars of text.`)
        if (textBuffer.length > 0) {
          const cleanText = textBuffer.replace(/\n/g, ' ').slice(-150)
          console.log(`[Job ${jobId}] [VENICE LATEST TEXT] ...${cleanText}`)
        }
        reasoningBufferChars = 0
        textBuffer = ''
        lastLog = Date.now()
      }
    }
  } finally {
    clearTimeout(hardTimeout)
    try { reader.releaseLock() } catch { /* ignore */ }
  }

  if (cumulativeReasoningChars > 0) {
    console.log(`[Job ${jobId}] [VENICE FINAL] reasoning: ${cumulativeReasoningChars} chars, text: ${reviewText.length} chars.`)
  }

  // Reasoning-usage workaround: the
  // upstream's `usage.completion_tokens` correctly INCLUDES the reasoning
  // tokens it billed us for, but `completion_tokens_details.reasoning_tokens`
  // is left null so we can't read the split directly. Estimate the split
  // from the streamed char ratio so the admin "Text vs Thoughts" column
  // is honest. Billing is unaffected — credits already use the combined
  // completion_tokens total. Skip when:
  //   • the upstream already provided a reasoning_tokens value (don't
  //     clobber a real number), or
  //   • no reasoning content streamed (model didn't think).
  if (usageMetadata && cumulativeReasoningChars > 0) {
    const completion = Number(usageMetadata.completion_tokens) || 0
    const existing = Number(usageMetadata.completion_tokens_details?.reasoning_tokens) || 0
    const totalChars = cumulativeReasoningChars + reviewText.length
    if (completion > 0 && existing === 0 && totalChars > 0) {
      const estReasoning = Math.min(
        completion,
        Math.round(completion * (cumulativeReasoningChars / totalChars)),
      )
      usageMetadata = {
        ...usageMetadata,
        completion_tokens_details: {
          ...(usageMetadata.completion_tokens_details ?? {}),
          reasoning_tokens: estReasoning,
        },
      }
    }
  }

  return { reviewText, usageMetadata, finishReason, upstreamProvider: 'Venice' }
}

// Pull token counts out of provider usage metadata into the shape recordCall
// expects. Tolerant of missing fields; a call that errored before usage
// arrived is recorded with zeros.
export function extractTokens(usage: any): { input: number; outputText: number; outputThoughts: number } {
  const input = Number(usage?.prompt_tokens) || 0
  const completion = Number(usage?.completion_tokens) || 0
  const reasoning =
    Number(usage?.completion_tokens_details?.reasoning_tokens) ||
    Number(usage?.reasoningTokens) ||
    0
  return {
    input,
    outputText: Math.max(0, completion - reasoning),
    outputThoughts: reasoning,
  }
}

export function isAbortLike(err: unknown): boolean {
  return err instanceof AbortError || (err as any)?.name === 'AbortError'
}
