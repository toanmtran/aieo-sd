// Server-side lifecycle of an authorized, prepared chat turn.
// HTTP validation and access checks belong to the route. This module owns
// summary generation, streaming, reply persistence, and final accounting.
// Browser cancellation stops delivery but never aborts provider accounting.
import type { createServiceRoleClient } from '@/lib/supabase/server'
import { buildChatPayload, buildSummaryMessages, sanitizeAssistantOutput, type ChatMessage } from './prompt'
import { streamChatCompletion, chatCompletionOnce, ChatProviderError, CHAT_HARD_TIMEOUT_MS } from './openrouter'
import { chatTokensToCredits, splitChatUsage } from './credits'

type ChatTurnStore = Pick<ReturnType<typeof createServiceRoleClient>, 'from' | 'rpc'>

export interface PreparedChatTurn {
  conversationId: string
  userId: string
  balance: number
  contextRefreshed: boolean
  baseContext: string
  composedMessage: string
  prompts: { chat_system: string; chat_summary: string }
  initialSummary: string | null
  summarizedCount: number
  window: ChatMessage[]
  toSummarise: ChatMessage[]
}

const SUMMARY_MAX_TOKENS = 400

/**
 * Map a failed provider call to the message shown as an in-thread error
 * delimiter. Distinct wording per failure mode — like AI feedback, chat
 * can fail several different ways and the user should know which. None of
 * these charge credits (no usable content was produced).
 */
function humanProviderError(e: unknown): string {
  const status = e instanceof ChatProviderError ? e.status : 0
  if (status === 504) {
    return 'Aieo took too long to respond and the attempt was stopped. No credits were charged — please try again.'
  }
  if (status === 429) {
    return 'Aieo’s AI provider is overloaded right now. No credits were charged — please wait a moment and try again.'
  }
  if (status === 402) {
    return 'Aieo’s AI provider is temporarily unavailable. No credits were charged — please try again shortly.'
  }
  if (status === 500) {
    return 'Chat is unavailable right now due to a configuration issue. No credits were charged — please contact support if this persists.'
  }
  return 'Aieo couldn’t reach its AI provider. No credits were charged — please try again.'
}

export function createChatTurnStream(service: ChatTurnStore, turn: PreparedChatTurn): ReadableStream<Uint8Array> {
  const {
    conversationId, userId, balance, contextRefreshed, baseContext,
    composedMessage, prompts, initialSummary, summarizedCount, window, toSummarise,
  } = turn
  const encoder = new TextEncoder()
  let clientGone = false

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (obj: unknown) => {
        if (clientGone) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`))
        } catch {
          clientGone = true
        }
      }

      // Persist an assistant error row + emit the error event + close. The
      // row (status='error') makes the failure a delimiter in the thread
      // that survives a reload.
      const finishWithError = async (humanMessage: string) => {
        let errId: string | null = null
        try {
          const { data } = await service
            .from('chat_messages')
            .insert({
              conversation_id: conversationId,
              role: 'assistant',
              content: humanMessage,
              status: 'error',
              client_disconnected: clientGone,
            })
            .select('id')
            .single()
          errId = data?.id ?? null
        } catch { /* best effort — the SSE event still informs the client */ }
        send({ type: 'error', message: humanMessage, message_id: errId })
        try { controller.close() } catch { /* ignore */ }
      }

      const run = async () => {
        if (contextRefreshed) send({ type: 'context_refreshed' })

        // ── Rolling summary (best effort) ──────────────────────────────
        let summary = initialSummary
        let newSummarizedCount = summarizedCount
        let summaryUsage: unknown = null
        if (toSummarise.length > 0) {
          try {
            const res = await chatCompletionOnce(
              buildSummaryMessages(prompts.chat_summary, summary, toSummarise),
              SUMMARY_MAX_TOKENS,
            )
            if (res.content.trim()) {
              summary = res.content.trim()
              newSummarizedCount = summarizedCount + toSummarise.length
              summaryUsage = res.usage
            }
          } catch (e) {
            // Summary failed — drop the old turns from this payload but
            // don't advance the marker; we retry the summary next turn.
            console.warn('[chat] summary failed', (e as Error)?.message)
          }
        }

        // ── Main streamed reply ────────────────────────────────────────
        const payload = buildChatPayload(prompts.chat_system, baseContext, summary, window, composedMessage)
        const hardController = new AbortController()
        const hardTimer = setTimeout(
          () => hardController.abort(),
          CHAT_HARD_TIMEOUT_MS,
        )

        let result
        try {
          result = await streamChatCompletion(
            payload,
            (chunk) => send({ type: 'delta', text: chunk }),
            hardController.signal,
          )
        } catch (e) {
          clearTimeout(hardTimer)
          // Provider failed before any content → no charge. Persist an
          // error message so the failure shows as a delimiter in the
          // thread and survives a reload.
          console.warn('[chat] provider error', (e as Error)?.message)
          await finishWithError(humanProviderError(e))
          return
        }
        clearTimeout(hardTimer)

        const finalText = sanitizeAssistantOutput(result.content).trim()
        if (!finalText) {
          // The provider streamed nothing usable — treat as a free error.
          await finishWithError(
            'Aieo didn’t produce a reply. No credits were charged — please rephrase your question and try again.',
          )
          return
        }

        // ── Token accounting (main reply + any summary call) ───────────
        const main = splitChatUsage(result.usage)
        const sum = splitChatUsage(summaryUsage)
        const uncached = main.uncachedInput + sum.uncachedInput
        const cached = main.cachedInput + sum.cachedInput
        const output = main.output + sum.output
        const credits = chatTokensToCredits(uncached, cached, output)

        const msgStatus = result.truncated ? 'partial' : 'complete'

        // ── Persist the assistant message ──────────────────────────────
        const { data: asstRow } = await service
          .from('chat_messages')
          .insert({
            conversation_id: conversationId,
            role: 'assistant',
            content: finalText,
            status: msgStatus,
            client_disconnected: clientGone,
            input_tokens: uncached,
            cached_input_tokens: cached,
            output_tokens: output,
            credits_charged: credits,
            upstream_provider: result.upstreamProvider ?? null,
          })
          .select('id')
          .single()

        // ── Advance the summary marker ─────────────────────────────────
        if (newSummarizedCount !== summarizedCount || summary !== initialSummary) {
          await service
            .from('chat_conversations')
            .update({
              summary,
              summarized_message_count: newSummarizedCount,
            })
            .eq('id', conversationId)
        }

        // ── Charge credits ─────────────────────────────────────────────
        let remaining: number | null = null
        if (credits > 0) {
          const { data: newBalance } = await service.rpc('adjust_credits', {
            p_user_id: userId,
            p_amount: -credits,
            p_type: 'chat_usage',
            p_job_id: null,
            p_user_in: uncached + cached,
            p_user_out: output,
            p_app_in: 0,
            p_app_out: 0,
            p_status: 'success',
            p_notes: `chat:${conversationId}`,
          })
          if (typeof newBalance === 'number') remaining = newBalance
        } else {
          remaining = balance
        }

        send({
          type: 'done',
          message_id: asstRow?.id ?? null,
          content: finalText,
          status: msgStatus,
          credits_used: credits,
          credits_remaining: remaining,
        })
        try { controller.close() } catch { /* ignore */ }
      }

      run().catch(async (e) => {
        console.error('[chat] turn crashed', e)
        await finishWithError(
          'Something went wrong while Aieo was replying. No credits were charged — please try again.',
        )
      })
    },
    cancel() {
      // Browser disconnected — keep the work running (run() is already in
      // flight); just stop trying to write to the closed stream.
      clientGone = true
    },
  })
}
