import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import {
  planHistorySplit,
  looksLikeChatInjection,
  CHAT_INJECTION_REPLY,
  MAX_CHAT_TURNS,
  type ChatMessage,
} from '@/lib/chat/prompt'
import { isChatConfigured } from '@/lib/chat/openrouter'
import { createChatTurnStream } from '@/lib/chat/turn-stream'
import { MIN_CHAT_CREDITS, MAX_CHAT_INPUT_WORDS } from '@/lib/chat/limits'
import {
  composeChatMessage,
  MAX_CHAT_TAGS,
  MAX_CHAT_TAG_CHARS,
  MAX_CHAT_TAG_QUOTE_CHARS,
  type ChatTag,
  type ChatTagKind,
} from '@/lib/chat/compose'
import { countWords } from '@/lib/word-count'
import { loadPrompts } from '@/lib/ai-prompts'

// Streaming chat endpoint. Validates and prepares the turn synchronously,
// then returns a text/event-stream the browser consumes token-by-token.
//
// IMPORTANT — billing across a dropped connection: the upstream OpenRouter
// call uses its OWN abort controller (a hard timeout only). If the browser
// closes mid-reply we keep draining the upstream stream so we still get the
// final token usage, persist the finished reply, flag it as
// client_disconnected, and charge for it — matching "charge for tokens
// spent if they abruptly stop". A provider error before any content
// produces no charge.
//
// Runs on Node (Render) so the background work survives the response.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const RATE_LIMITS = { perMinute: 12, perHour: 80, perDay: 200 }
const MAX_MESSAGE_CHARS = 4_000
const MAX_BASE_CONTEXT_CHARS = 20_000

/** Build a one-shot SSE stream that just emits `reply` then closes — used
 *  for the injection short-circuit so no provider call is made. */
function cannedStream(reply: string, conversationId: string) {
  const encoder = new TextEncoder()
  const service = createServiceRoleClient()
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`))
        } catch { /* client gone */ }
      }
      send({ type: 'delta', text: reply })
      // Persist the canned assistant reply so it survives a reload.
      const { data: row, error } = await service
        .from('chat_messages')
        .insert({
          conversation_id: conversationId,
          role: 'assistant',
          content: reply,
          status: 'complete',
          credits_charged: 0,
        })
        .select('id')
        .single()
      if (error || !row) {
        send({ type: 'error', message: 'Could not save this reply. Please try again.', message_id: null })
        try { controller.close() } catch { /* disconnected */ }
        return
      }
      send({
        type: 'done',
        message_id: row?.id ?? null,
        content: reply,
        status: 'complete',
        credits_used: 0,
        credits_remaining: null,
      })
      try { controller.close() } catch { /* ignore */ }
    },
  })
}

export async function POST(request: Request) {
  const supabase = createServerSupabaseClient()

  // 1) Auth
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2) Parse + validate
  let body: {
    conversation_id?: unknown
    message?: unknown
    tags?: unknown
    base_context?: unknown
    base_context_hash?: unknown
  }
  try { body = await request.json() } catch { body = {} }
  const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : ''
  const message = (typeof body.message === 'string' ? body.message : '').trim()
  const baseContext = typeof body.base_context === 'string' ? body.base_context : ''
  const baseContextHash = typeof body.base_context_hash === 'string' ? body.base_context_hash : ''

  // Referenced edits/comments the student attached as tags. Sanitised and
  // capped here; the 400-word limit below applies only to the TYPED
  // question, not these.
  const tags: ChatTag[] = Array.isArray(body.tags)
    ? (body.tags as unknown[])
        .filter(
          (t): t is { kind: ChatTagKind; content: string; quote?: unknown } =>
            !!t &&
            typeof (t as any).kind === 'string' &&
            ['add', 'del', 'comment'].includes((t as any).kind) &&
            typeof (t as any).content === 'string',
        )
        .slice(0, MAX_CHAT_TAGS)
        .map((t) => ({
          kind: t.kind,
          content: t.content.trim().slice(0, MAX_CHAT_TAG_CHARS),
          ...(typeof t.quote === 'string'
            ? { quote: t.quote.trim().slice(0, MAX_CHAT_TAG_QUOTE_CHARS) }
            : {}),
        }))
    : []

  if (!conversationId || !message) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json({ error: 'Message is too long' }, { status: 400 })
  }
  const wordCount = countWords(message)
  if (wordCount > MAX_CHAT_INPUT_WORDS) {
    return NextResponse.json(
      { error: `Messages are limited to ${MAX_CHAT_INPUT_WORDS} words (yours has ${wordCount}).` },
      { status: 400 },
    )
  }
  if (baseContext.length > MAX_BASE_CONTEXT_CHARS) {
    return NextResponse.json({ error: 'Writing box context is too large' }, { status: 400 })
  }

  // The full text actually sent to the model / persisted: the typed
  // question plus the numbered list of attached edits (if any).
  const composedMessage = composeChatMessage(message, tags)
  if (!isChatConfigured()) {
    return NextResponse.json({ error: 'Chat is not configured' }, { status: 500 })
  }
  // The private prompts, from the database (src/lib/ai-prompts.ts).
  let prompts: { chat_system: string; chat_summary: string }
  try {
    prompts = await loadPrompts(['chat_system', 'chat_summary'])
  } catch (err) {
    console.error('[chat] prompts unavailable', (err as Error)?.message)
    return NextResponse.json({ error: 'Chat is not configured' }, { status: 500 })
  }

  // 3) Conversation — RLS restricts this to the owner.
  const { data: conversation, error: convErr } = await supabase
    .from('chat_conversations')
    .select('id, writing_box_id, title, base_context, base_context_hash, summary, summarized_message_count')
    .eq('id', conversationId)
    .maybeSingle()
  if (convErr || !conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  // 4) Subscription gate (chat is a subscriber feature, like AI feedback).
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('user_id, expires_at')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!sub) {
    return NextResponse.json({ error: 'Subscription required' }, { status: 403 })
  }
  if (sub.expires_at && new Date(sub.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: 'Subscription expired' }, { status: 403 })
  }

  const service = createServiceRoleClient()

  // 5) Prior messages + turn cap. A turn = one user message.
  const { data: priorRows, error: msgErr } = await service
    .from('chat_messages')
    .select('id, role, content, tags, status, client_disconnected, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
  if (msgErr) {
    return NextResponse.json({ error: 'Failed to load conversation' }, { status: 500 })
  }
  const priorMessages = priorRows ?? []
  const turnCount = priorMessages.filter((m) => m.role === 'user').length
  if (turnCount >= MAX_CHAT_TURNS) {
    return NextResponse.json(
      {
        error: 'conversation_full',
        message: `This conversation has reached its ${MAX_CHAT_TURNS}-message limit. Start a new conversation on this writing box to keep going.`,
      },
      { status: 409 },
    )
  }

  // 6) Rate limits (rolling 24h window over chat_usage).
  const now = Date.now()
  const since = new Date(now - 24 * 3600 * 1000).toISOString()
  const { data: recent, error: usageErr } = await service
    .from('chat_usage')
    .select('created_at')
    .eq('user_id', user.id)
    .gte('created_at', since)
  if (usageErr) {
    return NextResponse.json({ error: 'Rate-limit check failed' }, { status: 500 })
  }
  const ts = (recent ?? []).map((r) => new Date(r.created_at).getTime())
  if (ts.filter((t) => t > now - 60_000).length >= RATE_LIMITS.perMinute) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perMinute} messages per minute` }, { status: 429 })
  }
  if (ts.filter((t) => t > now - 3_600_000).length >= RATE_LIMITS.perHour) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perHour} messages per hour` }, { status: 429 })
  }
  if (ts.length >= RATE_LIMITS.perDay) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perDay} messages per 24 hours` }, { status: 429 })
  }

  // 7) Credit pre-flight.
  const { data: prof, error: profErr } = await service
    .from('profiles')
    .select('credits')
    .eq('id', user.id)
    .maybeSingle()
  if (profErr) {
    return NextResponse.json({ error: 'Credit check failed' }, { status: 500 })
  }
  const balance = Number(prof?.credits ?? 0)
  if (balance < MIN_CHAT_CREDITS) {
    return NextResponse.json(
      { error: 'Insufficient credits', credits: balance, required: MIN_CHAT_CREDITS },
      { status: 402 },
    )
  }

  // 8) Record usage BEFORE the provider call so a failed/aborted send still
  //    counts against the quota.
  const { error: quotaError } = await service.from('chat_usage').insert({ user_id: user.id })
  if (quotaError) return NextResponse.json({ error: 'Could not record chat usage' }, { status: 500 })

  // 9) Persist the user message — the TYPED question as `content` and the
  //    attached edits as structured `tags`. The UI shows the question in
  //    the bubble with the tags as chips above; the model payload (and
  //    history) reconstruct the composed text from the two.
  const { error: messageError } = await service.from('chat_messages').insert({
    conversation_id: conversationId,
    role: 'user',
    content: message,
    tags,
    status: 'complete',
  })

  if (messageError) return NextResponse.json({ error: 'Could not save your message' }, { status: 500 })

  // 10) Detect a base-context change (e.g. the writing box was edited or
  //     the task question was updated to a new version).
  const contextRefreshed =
    !!conversation.base_context_hash &&
    !!baseContextHash &&
    conversation.base_context_hash !== baseContextHash
  // Persist the latest snapshot on the conversation.
  const { error: contextError } = await service
    .from('chat_conversations')
    .update({
      base_context: baseContext,
      base_context_hash: baseContextHash || conversation.base_context_hash,
      updated_at: new Date().toISOString(),
      ...(conversation.title === 'New conversation'
        ? { title: message.slice(0, 60) + (message.length > 60 ? '…' : '') }
        : {}),
    })
    .eq('id', conversationId).select('id').single()

  if (contextError) return NextResponse.json({ error: 'Could not save conversation context' }, { status: 500 })

  // 11) Injection pre-filter — short-circuit obvious hostile input with a
  //     canned reply and zero token spend.
  if (looksLikeChatInjection(message)) {
    return new Response(cannedStream(CHAT_INJECTION_REPLY, conversationId), {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    })
  }

  // 12) History → summary split.
  //
  // Failure events stay IN the history (as assistant-role system notes) so
  // the model knows a previous turn failed / was cut off — otherwise it
  // can't make sense of "you never answered me" complaints. The notes are
  // framed so the model treats them as context, not as real replies.
  const history: ChatMessage[] = priorMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m): ChatMessage => {
      if (m.role === 'user') {
        // Reconstruct the composed text (question + attached edits) the
        // model originally saw.
        return {
          role: 'user',
          content: composeChatMessage(
            m.content,
            Array.isArray((m as any).tags) ? ((m as any).tags as ChatTag[]) : [],
          ),
        }
      }
      if (m.role === 'assistant' && m.status === 'error') {
        return {
          role: 'assistant',
          content:
            '(System note: Aieo failed to generate a reply to the previous message — the student received no answer. If they refer to it, briefly acknowledge that earlier failure and answer their question now.)',
        }
      }
      if (m.role === 'assistant' && m.client_disconnected) {
        return {
          role: 'assistant',
          content:
            m.content +
            '\n\n(System note: the student’s connection dropped while this reply was being delivered, so they may not have seen all of it.)',
        }
      }
      if (m.role === 'assistant' && m.status === 'partial') {
        return {
          role: 'assistant',
          content:
            m.content +
            '\n\n(System note: this reply was cut off before completion.)',
        }
      }
      return { role: m.role as 'user' | 'assistant', content: m.content }
    })
  const summarizedCount = Math.max(
    0,
    Math.min(history.length, conversation.summarized_message_count ?? 0),
  )
  const unsummarised = history.slice(summarizedCount)
  const { window, toSummarise } = planHistorySplit(unsummarised)

  // 13) Execute the prepared turn independently of browser disconnection.
  const stream = createChatTurnStream(service, {
    conversationId, userId: user.id, contextRefreshed, baseContext,
    composedMessage, prompts, initialSummary: conversation.summary as string | null,
    summarizedCount, window, toSummarise,
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
}
