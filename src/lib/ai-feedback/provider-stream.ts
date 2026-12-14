// Shared transport for feedback providers that stream chat completions as SSE.
// Only the adapters depend on this wire format.
import { truncate } from '@/lib/utils'

const ABORT_POLL_INTERVAL_MS = 2_000

export class SystemBusyError extends Error {
  constructor(public readonly upstream: string) {
    super('system_busy')
    this.name = 'SystemBusyError'
  }
}

export function isAbortLike(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

export interface StreamControls {
  hardTimeoutMs: number
  shouldStop: () => Promise<boolean>
  onFirstText: () => void | Promise<void>
}

interface CompletionRequest {
  label: string
  url: string
  apiKey: string
  headers?: Record<string, string>
  payload: Record<string, unknown>
}

interface Usage {
  prompt_tokens?: number
  completion_tokens?: number
  completion_tokens_details?: { reasoning_tokens?: number | null }
  reasoningTokens?: number
}

interface Chunk {
  error?: { code?: number | string; message?: string }
  provider?: string
  choices?: Array<{
    delta?: {
      content?: string
      reasoning?: string
      reasoning_content?: string
      reasoning_details?: Array<{ text?: string; summary?: string }>
    }
    finish_reason?: string
  }>
  usage?: Usage
}

export interface StreamResult {
  text: string
  reasoningChars: number
  finishReason: string | null
  provider: string | null
  usage: Usage | null
}

function providerError(label: string, status: number, detail: string) {
  const message = `${label} ${status}: ${truncate(detail, 200)}`
  return status === 402 || status === 429 || status >= 500
    ? new SystemBusyError(message)
    : new Error(message)
}

function consumeLine(line: string, label: string, result: StreamResult, onFirstText: StreamControls['onFirstText']) {
  if (!line.startsWith('data:')) return
  const data = line.slice(5).trim()
  if (!data || data === '[DONE]') return
  let chunk: Chunk
  try {
    chunk = JSON.parse(data)
  } catch {
    return // Ignore malformed keepalives. Provider errors below must reach the retry loop.
  }
  if (!chunk || typeof chunk !== 'object') return
  if (chunk.error) {
    throw providerError(`${label} stream`, Number(chunk.error.code) || 500, String(chunk.error.message ?? 'stream error'))
  }
  if (!result.provider && typeof chunk.provider === 'string' && chunk.provider) result.provider = chunk.provider
  if (chunk.usage) result.usage = chunk.usage
  const choice = chunk.choices?.[0]
  if (typeof choice?.finish_reason === 'string' && choice.finish_reason) result.finishReason = choice.finish_reason

  const delta = choice?.delta
  if (!delta) return
  if (typeof delta.content === 'string' && delta.content) {
    const first = !result.text
    result.text += delta.content
    if (first) {
      // Progress is best effort. A failed notification must not discard a reply.
      try { void Promise.resolve(onFirstText()).catch(() => {}) } catch { /* synchronous callback */ }
    }
  }
  // Count reasoning for the usage breakdown without retaining or logging it.
  if (typeof delta.reasoning === 'string') result.reasoningChars += delta.reasoning.length
  if (typeof delta.reasoning_content === 'string') result.reasoningChars += delta.reasoning_content.length
  if (Array.isArray(delta.reasoning_details)) {
    for (const detail of delta.reasoning_details) {
      const text = typeof detail?.text === 'string' ? detail.text : detail?.summary
      if (typeof text === 'string') result.reasoningChars += text.length
    }
  }
}

export async function streamFeedback(request: CompletionRequest, controls: StreamControls): Promise<StreamResult> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), controls.hardTimeoutMs)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await fetch(request.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'Content-Type': 'application/json',
        ...request.headers,
      },
      signal: controller.signal,
      body: JSON.stringify(request.payload),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw providerError(request.label, response.status, detail)
    }
    if (!response.body) throw new Error(`${request.label} returned no response stream`)

    reader = response.body.getReader()
    const decoder = new TextDecoder()
    const result: StreamResult = { text: '', reasoningChars: 0, finishReason: null, provider: null, usage: null }
    let pending = ''
    let lastCheck = Date.now()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (Date.now() - lastCheck >= ABORT_POLL_INTERVAL_MS) {
        lastCheck = Date.now()
        if (await controls.shouldStop()) {
          controller.abort()
          throw controller.signal.reason
        }
      }
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) consumeLine(line, request.label, result, controls.onFirstText)
    }
    // A provider can close the stream directly after the final usage packet.
    consumeLine(pending + decoder.decode(), request.label, result, controls.onFirstText)
    return result
  } catch (error) {
    controller.abort()
    if (reader) void reader.cancel().catch(() => {})
    throw error
  } finally {
    clearTimeout(timeout)
    reader?.releaseLock()
  }
}
