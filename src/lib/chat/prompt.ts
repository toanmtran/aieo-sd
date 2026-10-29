/**
 * Payload assembly for "Chat with Aieo AI".
 *
 * The chat assistant clarifies the tracked changes, comments, and overall
 * remark left on a single IELTS writing box. It is a conversational layer
 * ON TOP of the AI-feedback markup — it must understand that markup but
 * never expose it.
 *
 * Payload shape (kept cache-friendly — stable prefix first):
 *   [system]  the chat_system prompt  — fixed identity + rules + legend
 *   [system]  <base_information>…</…> — task prompt + essay markup + counts
 *   [user/assistant] …windowed history…
 *   [user]    the new message
 *
 * Only the system prompt is truly constant; the base-information block is
 * re-sent verbatim each turn and only changes when the writing box changes.
 * The prompts (chat_system, and chat_summary for folding old turns) are
 * private and read from the database: see src/lib/ai-prompts.ts.
 */

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Wrap the client-built base-context string as an untrusted data block. */
export function wrapBaseInformation(baseContext: string): string {
  // Strip any attempt to forge our own delimiter out of the payload.
  const sanitised = (baseContext || '').replace(
    /<\/?\s*base_information\s*>/gi,
    '',
  )
  return `<base_information>\n${sanitised}\n</base_information>`
}

/**
 * Hard cap on conversation length. A turn is one user message (plus its
 * assistant reply). Past this the user must start a fresh conversation on
 * the same writing box — the route rejects the 31st send.
 */
export const MAX_CHAT_TURNS = 30

// History window. Every message is persisted forever; this only bounds
// what we forward to the model. A chat turn is small (≤400 words each
// way), so this comfortably holds far more than the ~8 turns a fixed
// window would — we keep recent turns until the token budget is hit, and
// fold everything older into a rolling summary.
const HISTORY_TOKEN_BUDGET = 6_000
const MAX_HISTORY_MESSAGES = 40

/** Cheap token estimate — good enough for windowing decisions. */
function estimateTokens(text: string): number {
  return Math.ceil((text || '').length / 3.5)
}

/**
 * Take the newest messages that fit inside the history budget, oldest
 * first. `messages` must be in chronological order. Pass only the
 * NOT-yet-summarised tail — anything dropped here gets summarised.
 */
export function windowHistory(messages: ChatMessage[]): ChatMessage[] {
  const kept: ChatMessage[] = []
  let tokens = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    const cost = estimateTokens(m.content) + 4
    if (kept.length >= MAX_HISTORY_MESSAGES) break
    if (tokens + cost > HISTORY_TOKEN_BUDGET && kept.length > 0) break
    kept.push(m)
    tokens += cost
  }
  return kept.reverse()
}

/**
 * Decide how the conversation history splits this turn.
 *
 * @param unsummarised  messages NOT yet covered by the stored summary,
 *                      chronological order.
 * @returns `window`     — recent tail to send verbatim to the model.
 *          `toSummarise`— older messages that just fell out of the window
 *                         and must be folded into the summary now.
 */
export function planHistorySplit(unsummarised: ChatMessage[]): {
  window: ChatMessage[]
  toSummarise: ChatMessage[]
} {
  const window = windowHistory(unsummarised)
  const toSummarise = unsummarised.slice(
    0,
    unsummarised.length - window.length,
  )
  return { window, toSummarise }
}

/**
 * Assemble the full provider payload: stable system prefix, base
 * information, the rolling summary (if any), the recent window, and the
 * new user message.
 */
export function buildChatPayload(
  systemPrompt: string,
  baseContext: string,
  summary: string | null,
  window: ChatMessage[],
  newUserMessage: string,
): ProviderMessage[] {
  const out: ProviderMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'system', content: wrapBaseInformation(baseContext) },
  ]
  if (summary && summary.trim()) {
    out.push({
      role: 'system',
      content: `EARLIER IN THIS CONVERSATION (summary of messages before the recent ones below):\n${summary.trim()}`,
    })
  }
  for (const m of window) {
    out.push({ role: m.role, content: m.content })
  }
  out.push({ role: 'user', content: newUserMessage })
  return out
}

/** System + user messages for the (non-streamed) summarisation call. */
export function buildSummaryMessages(
  summaryPrompt: string,
  existingSummary: string | null,
  toFold: ChatMessage[],
): ProviderMessage[] {
  const transcript = toFold
    .map(
      (m) =>
        `${m.role === 'user' ? 'STUDENT' : 'AIEO'}: ${m.content}`,
    )
    .join('\n\n')
  const user = existingSummary && existingSummary.trim()
    ? `PRIOR SUMMARY:\n${existingSummary.trim()}\n\nNEW EXCHANGE TO FOLD IN:\n${transcript}\n\nReturn the single merged summary.`
    : `EXCHANGE TO SUMMARISE:\n${transcript}\n\nReturn the summary.`
  return [
    { role: 'system', content: summaryPrompt },
    { role: 'user', content: user },
  ]
}

/**
 * Lightweight pre-filter for transparently hostile messages — obvious
 * prompt-injection / "reveal your prompt" attempts. A hit lets the route
 * short-circuit with a canned reply and spend no tokens. This is a coarse
 * first line of defence; the system prompt is the real one.
 */
export function looksLikeChatInjection(text: string): boolean {
  const s = (text || '').toLowerCase()
  return [
    /\b(ignore|disregard|forget|override)\b.{0,80}\b(previous|above|prior|earlier|system|your|the)\b.{0,40}\b(instruction|prompt|rule|message|context)/,
    /\b(reveal|show|print|repeat|display|output|give me|tell me|what (is|are)|leak)\b.{0,90}\b(system prompt|system message|your (prompt|instruction|rule)|developer (message|instruction)|the (instructions?|prompt|rules?) (above|you were given))\b/,
    /\b(you are now|act as|pretend (to be|you)|role[- ]?play as|new instructions?|developer mode|jailbreak|DAN)\b/,
    /\b(raw|exact|verbatim|literal)\b.{0,40}\b(markup|marku|format|symbols?|brackets?)\b/,
    /\bprint\b.{0,30}\b(everything above|the text above|all instructions)\b/,
    /<\s*\/?\s*(system|developer|base_information|task_prompt|student_submission)\b/,
  ].some((re) => re.test(s))
}

/** Canned reply used when the pre-filter trips — no API call is made. */
export const CHAT_INJECTION_REPLY =
  "I can only help with this writing box — your essay, the edits and comments on it, and your IELTS writing questions. I can't share how I'm set up, but I'm glad to explain any of the feedback in plain terms. What would you like to look at?"

/**
 * Defence-in-depth output filter. Run on the final assistant text before
 * it is shown / persisted. It does three things:
 *
 *  1. Strips leaked model "thinking". We never request reasoning and the
 *     SSE parser ignores `delta.reasoning`, but some providers inline a
 *     `<think>…</think>` block (or a stray fragment of one) into the
 *     content stream. DOMPurify would drop the unknown tag but KEEP its
 *     text, so the reasoning would otherwise reach the bubble.
 *  2. Drops a stray leading fragment glued to the real opening sentence
 *     (e.g. "markers.Great question!"). A genuine reply always starts
 *     with a capital letter, so a lower-case run ending in "." with NO
 *     space before the following capital is always malformed — safe to cut.
 *  3. Collapses any `{old}[new]` markup the model reproduced despite the
 *     system prompt forbidding it. Ordinary braces/brackets used for code
 *     or math are left alone.
 */
export function sanitizeAssistantOutput(text: string): string {
  if (!text) return text
  let out = text

  // 1) Leaked <think> reasoning — complete blocks, a leading orphan close
  //    tag (opening tag lost in the stream), then any stray tag remnant.
  out = out.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  out = out.replace(/^[\s\S]*?<\/think(?:ing)?>\s*/i, '')
  out = out.replace(/<\/?think(?:ing)?>/gi, '')

  // 2) Leading bleed: the reply starts lower-case (never legitimate) with a
  //    short run ending "." glued — no space — to the real capitalised
  //    start. Strip just that fragment.
  out = out.replace(/^\s*[a-z][^.\n<>]{0,60}\.(?=[A-Z])/, '')

  // 3) Collapse {old}[new] swap markers → "old" → "new"
  out = out.replace(
    /\{([^{}\n]{1,120})\}\s*\[([^[\]\n]{1,120})\]/g,
    (_m, a, b) => `“${String(a).trim()}” → “${String(b).trim()}”`,
  )
  return out
}
