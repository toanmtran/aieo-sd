import { isFeedbackConfigured } from '../ai-config'
import { streamFeedback, type StreamControls, type StreamResult } from './provider-stream'

export { isAbortLike, SystemBusyError } from './provider-stream'

export type AiProvider = 'venice' | 'openrouter'

export interface ReviewRequest extends StreamControls {
  systemPrompt: string
  text: string
}

export interface ReviewResult {
  reviewText: string
  finishReason: string | null
  upstreamProvider: string | null
  inputTokens: number
  outputTextTokens: number
  outputThoughtsTokens: number
}

// The worker receives an adapter for each attempt. Credentials stay here.
export interface FeedbackAdapter {
  readonly provider: AiProvider
  readonly model: string
  review(request: ReviewRequest): Promise<ReviewResult>
}

function messages({ systemPrompt, text }: ReviewRequest) {
  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: text },
  ]
}

function reviewResult(stream: StreamResult, upstreamProvider: string | null, estimatedThoughts = 0): ReviewResult {
  const usage = stream.usage
  const completion = Number(usage?.completion_tokens) || 0
  const reported = usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoningTokens
  const thoughts = reported == null ? estimatedThoughts : Number(reported) || 0
  return {
    reviewText: stream.text,
    finishReason: stream.finishReason,
    upstreamProvider,
    inputTokens: Number(usage?.prompt_tokens) || 0,
    outputTextTokens: Math.max(0, completion - thoughts),
    outputThoughtsTokens: thoughts,
  }
}

const veniceKey = process.env.VENICE_API_KEY?.trim() ?? ''
const veniceBaseUrl = process.env.VENICE_BASE_URL?.trim() || 'https://api.venice.ai/api/v1'
const veniceAdapter: FeedbackAdapter = {
  provider: 'venice',
  model: process.env.VENICE_MODEL?.trim() ?? '',
  async review(request) {
    const stream = await streamFeedback({
      label: 'Venice',
      url: `${veniceBaseUrl}/chat/completions`,
      apiKey: veniceKey,
      payload: {
        model: this.model,
        messages: messages(request),
        stream: true,
        stream_options: { include_usage: true },
        reasoning: { effort: 'high' },
        venice_parameters: { include_venice_system_prompt: false, strip_thinking_response: false },
      },
    }, request)

    // Venice may omit the reasoning split. Estimate its share for the usage
    // report only. The two output counts still sum to the reported total.
    const totalChars = stream.reasoningChars + stream.text.length
    const completion = Number(stream.usage?.completion_tokens) || 0
    const estimate = totalChars > 0 ? Math.round(completion * stream.reasoningChars / totalChars) : 0
    return reviewResult(stream, 'Venice', estimate)
  },
}

const routerKey = process.env.OPENROUTER_API_KEY?.trim() ?? ''
const site = process.env.OPENROUTER_SITE_URL?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim()
const appName = process.env.OPENROUTER_APP_NAME?.trim() || 'Aieo'
const order = (process.env.OPENROUTER_PROVIDER_ORDER || '').split(/[,\n;]/).map(s => s.trim()).filter(Boolean)
const only = ['1', 'true', 'yes'].includes((process.env.OPENROUTER_PROVIDER_ONLY || '').trim().toLowerCase())

const openRouterAdapter: FeedbackAdapter = {
  provider: 'openrouter',
  model: process.env.OPENROUTER_MODEL?.trim() ?? '',
  async review(request) {
    const stream = await streamFeedback({
      label: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: routerKey,
      headers: {
        ...(site ? { 'HTTP-Referer': site } : {}),
        'X-OpenRouter-Title': appName,
      },
      payload: {
        model: this.model,
        messages: messages(request),
        stream: true,
        reasoning: { effort: 'high', exclude: false },
        ...(order.length ? { provider: { order, allow_fallbacks: !only } } : {}),
      },
    }, request)
    return reviewResult(stream, stream.provider)
  },
}

// Each pass starts with the same finite list of eligible attempts. Direct
// OpenRouter requests never fall back to Venice.
export function feedbackAttempts(provider: AiProvider): readonly FeedbackAdapter[] {
  if (!isFeedbackConfigured(provider)) throw new Error('AI feedback is not configured')
  const attempts: FeedbackAdapter[] = []
  if (provider === 'venice' && veniceKey && veniceAdapter.model) attempts.push(veniceAdapter, veniceAdapter)
  if (routerKey && openRouterAdapter.model) attempts.push(openRouterAdapter, openRouterAdapter)
  if (!attempts.length) throw new Error('AI feedback is not configured')
  return attempts
}
