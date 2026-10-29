// Provider rates and credit conversion are private deployment settings.
import { feedbackPricing } from '../ai-config'

/**
 * Pre-flight credit minimums per task type. A user must have at least
 * this many credits before they're allowed to start a new job. Set to
 * about 2× a typical high-thinking run so we don't kick off a job we
 * very obviously can't pay for, while still leaving enough slack that
 * a slightly-pricier run is allowed to go a few credits negative.
 */
export const MIN_CREDITS_BY_TASK = {
  task1: 100,
  task2: 150,
} as const

/** Token totals attributable to a single upstream provider. */
export interface ProviderTokenSplit {
  userInput: number
  userOutput: number
  appInput: number
  appOutput: number
}

export interface ChargeableTokens {
  // Aggregates summed across all providers — for the credit_transactions
  // RPC parameters and the credits_used display.
  userInput: number
  userOutput: number
  appInput: number
  appOutput: number
  // Per-upstream split — Venice and OpenRouter charge different rates,
  // so the credit math has to keep them separate even if the user-facing
  // total is a single number.
  byProvider: {
    venice: ProviderTokenSplit
    openrouter: ProviderTokenSplit
  }
}

/**
 * Convert a bucketed token split into the credit count to deduct.
 * Always rounds UP — fractional credits don't exist.
 *
 * Each provider's user-incurred tokens are priced at its own rate, then
 * summed. App-incurred tokens (failed retries we eat) are not billed.
 *
 * The configured conversion determines how much provider cost a credit covers.
 */
export function tokensToCredits(tokens: ChargeableTokens): number {
  const pricing = feedbackPricing()
  const v = tokens.byProvider.venice
  const o = tokens.byProvider.openrouter
  const safe = (n: number) => Math.max(0, Math.floor(n))
  const usdRaw =
    (safe(v.userInput)  * pricing.veniceInput  +
     safe(v.userOutput) * pricing.veniceOutput +
     safe(o.userInput)  * pricing.openrouterInput +
     safe(o.userOutput) * pricing.openrouterOutput) / 1_000_000
  return Math.ceil(usdRaw / pricing.usdPerCredit)
}

/**
 * Split a job's call rows into per-provider "user-incurred" vs
 * "app-incurred" buckets using the same rules as the admin
 * chargeable-token view (migration 039). A row counts as user-incurred
 * when:
 *   - the job ultimately succeeded AND this specific call succeeded, OR
 *   - the user aborted the job (we charge for what was spent up to Stop)
 * Everything else is app-incurred (we ate the cost — failed retries,
 * errored rounds in a job that ultimately failed, etc.).
 *
 * Rows whose ai_provider is null or anything other than 'venice' get
 * grouped under 'openrouter' — that's the conservative default since
 * historical rows (pre-Venice) ran on OpenRouter, and unknown values
 * shouldn't get priced at the higher Venice rate.
 */
export function bucketCallsForCharging(
  jobStatus: string,
  calls: Array<{
    status: string | null
    ai_provider: string | null
    input_tokens: number | null
    output_text_tokens: number | null
    output_thoughts_tokens: number | null
  }>,
): ChargeableTokens {
  const venice: ProviderTokenSplit = { userInput: 0, userOutput: 0, appInput: 0, appOutput: 0 }
  const openrouter: ProviderTokenSplit = { userInput: 0, userOutput: 0, appInput: 0, appOutput: 0 }
  const isAborted = jobStatus === 'aborted'
  const isDone = jobStatus === 'done'

  for (const c of calls) {
    const inT = Math.max(0, c.input_tokens ?? 0)
    const outT =
      Math.max(0, c.output_text_tokens ?? 0) +
      Math.max(0, c.output_thoughts_tokens ?? 0)
    const callSucceeded =
      c.status === 'success' || c.status === 'fallback_used'
    const charge = isAborted || (isDone && callSucceeded)
    const target = c.ai_provider === 'venice' ? venice : openrouter
    if (charge) {
      target.userInput  += inT
      target.userOutput += outT
    } else {
      target.appInput  += inT
      target.appOutput += outT
    }
  }

  return {
    userInput:  venice.userInput  + openrouter.userInput,
    userOutput: venice.userOutput + openrouter.userOutput,
    appInput:   venice.appInput   + openrouter.appInput,
    appOutput:  venice.appOutput  + openrouter.appOutput,
    byProvider: { venice, openrouter },
  }
}
