// Server-side credit accounting. Rates and markup are configured privately.
import { chatPricing } from '../ai-config'

/**
 * Convert the three OpenRouter token classes into the whole-credit count
 * to deduct. Always rounds UP — fractional credits don't exist.
 *
 * `cachedInput` is the slice of prompt tokens served from the provider's
 * cache (OpenRouter reports it as `usage.prompt_tokens_details.cached_tokens`);
 * `uncachedInput` is the rest of the prompt. When a provider reports no
 * cache hit, pass the whole prompt as `uncachedInput` and 0 as `cachedInput`.
 */
export function chatTokensToCredits(
  uncachedInput: number,
  cachedInput: number,
  output: number,
): number {
  const pricing = chatPricing()
  const safeUncached = Math.max(0, Math.floor(uncachedInput))
  const safeCached = Math.max(0, Math.floor(cachedInput))
  const safeOutput = Math.max(0, Math.floor(output))
  const usdRaw =
    (safeUncached * pricing.input +
      safeCached * pricing.cachedInput +
      safeOutput * pricing.output) /
    1_000_000
  return Math.ceil(usdRaw / pricing.usdPerCredit)
}

/**
 * Split an OpenRouter `usage` object into the three token classes.
 *
 * OpenRouter reports `prompt_tokens` as the TOTAL prompt (cached + fresh)
 * and `prompt_tokens_details.cached_tokens` as the cached slice. We derive
 * the fresh slice by subtraction and clamp so a provider that double-counts
 * can never push a class negative.
 */
export function splitChatUsage(usage: unknown): {
  uncachedInput: number
  cachedInput: number
  output: number
} {
  const u = (usage ?? {}) as Record<string, unknown>
  const promptTotal = Math.max(0, Number(u.prompt_tokens) || 0)
  const details = (u.prompt_tokens_details ?? {}) as Record<string, unknown>
  const cached = Math.min(
    promptTotal,
    Math.max(0, Number(details.cached_tokens) || 0),
  )
  const output = Math.max(0, Number(u.completion_tokens) || 0)
  return {
    uncachedInput: promptTotal - cached,
    cachedInput: cached,
    output,
  }
}
