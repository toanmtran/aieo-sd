// Private deployment configuration. Read only when an AI operation starts,
// so a development checkout can build and run without production settings.
function requiredNumber(name: string, allowZero = false): number {
  const raw = process.env[name]?.trim()
  const value = raw ? Number(raw) : NaN
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
    throw new Error(`AI configuration missing or invalid: ${name}`)
  }
  return value
}

function hasText(name: string): boolean {
  return Boolean(process.env[name]?.trim())
}

export function feedbackPricing() {
  return {
    openrouterInput: requiredNumber('AI_OPENROUTER_INPUT_RATE_USD_PER_M', true),
    openrouterOutput: requiredNumber('AI_OPENROUTER_OUTPUT_RATE_USD_PER_M', true),
    veniceInput: requiredNumber('AI_VENICE_INPUT_RATE_USD_PER_M', true),
    veniceOutput: requiredNumber('AI_VENICE_OUTPUT_RATE_USD_PER_M', true),
    usdPerCredit: requiredNumber('AI_FEEDBACK_USD_PER_CREDIT'),
  }
}

export function chatPricing() {
  const feedbackUsdPerCredit = requiredNumber('AI_FEEDBACK_USD_PER_CREDIT')
  const feedbackMarkup = requiredNumber('AI_FEEDBACK_MARKUP_PERCENT', true)
  const chatMarkup = requiredNumber('AI_CHAT_MARKUP_PERCENT', true)
  const usdPerCredit = feedbackUsdPerCredit * (1 + feedbackMarkup / 100) / (1 + chatMarkup / 100)
  if (!Number.isFinite(usdPerCredit) || usdPerCredit <= 0) {
    throw new Error('AI credit conversion is invalid')
  }
  return {
    input: requiredNumber('AI_CHAT_INPUT_RATE_USD_PER_M', true),
    cachedInput: requiredNumber('AI_CHAT_CACHED_INPUT_RATE_USD_PER_M', true),
    output: requiredNumber('AI_CHAT_OUTPUT_RATE_USD_PER_M', true),
    usdPerCredit,
  }
}

export function isFeedbackConfigured(provider: 'venice' | 'openrouter'): boolean {
  const openrouter = hasText('OPENROUTER_API_KEY') && hasText('OPENROUTER_MODEL')
  const venice = hasText('VENICE_API_KEY') && hasText('VENICE_MODEL')
  if (!(provider === 'openrouter' ? openrouter : venice || openrouter)) return false
  try {
    feedbackPricing()
    return true
  } catch {
    return false
  }
}

export function isChatConfigured(): boolean {
  if (!hasText('OPENROUTER_API_KEY') || !hasText('OPENROUTER_CHAT_MODEL')) return false
  try {
    chatPricing()
    return true
  } catch {
    return false
  }
}
