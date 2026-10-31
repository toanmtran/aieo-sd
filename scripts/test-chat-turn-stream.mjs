// Offline characterization of chat lifecycle behavior. No network, secrets, or live DB.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setImmediate as settle } from 'node:timers/promises'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const plain = value => JSON.parse(JSON.stringify(value))
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function fixture(options = {}) {
  const writes = [], charges = [], order = [], providerCalls = [], summaryCalls = []
  const timers = new Map()
  const replyGate = deferred()
  const charged = deferred()
  let timerId = 0
  const service = {
    from(table) {
      return {
        insert(value) {
          const row = plain(value)
          writes.push({ table, row })
          order.push(`insert:${table}:${row.status}`)
          return { select: () => ({ single: async () => ({ data: { id: 'reply-id' } }) }) }
        },
        update(value) {
          return { eq: async (column, id) => {
            writes.push({ table, row: plain(value), column, id })
            order.push(`update:${table}`)
            return { error: null }
          } }
        },
      }
    },
    async rpc(name, args) {
      charges.push({ name, args: plain(args) })
      order.push(`rpc:${name}`)
      charged.resolve()
      if (options.persistFailure || (options.retryFailure && charges.length === 1)) return { data: null, error: { message: 'Synthetic save failure' } }
      return { data: { id: args.p_message_id, credits_remaining: options.zeroUsage ? 100 : 91 }, error: null }
    },
  }
  class ChatProviderError extends Error {
    constructor(message, status) { super(message); this.status = status }
  }
  const provider = {
    ChatProviderError,
    CHAT_HARD_TIMEOUT_MS: 240_000,
    async chatCompletionOnce(messages, maxTokens) {
      summaryCalls.push({ messages: plain(messages), maxTokens })
      order.push('summary')
      if (options.summaryFailure) throw new Error('Synthetic summary failure')
      return { content: options.blankSummary ? '  ' : ' Earlier discussion. ', usage: { prompt_tokens: 50, completion_tokens: 20 } }
    },
    async streamChatCompletion(messages, onDelta, signal) {
      providerCalls.push({ messages: plain(messages), signal })
      order.push('provider')
      if (options.providerError) throw new ChatProviderError('Synthetic provider failure', options.providerError)
      if (options.waitForTimeout) {
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ChatProviderError('Timed out', 504))))
      }
      if (!options.empty) onDelta('Hello')
      if (options.pauseReply) { await replyGate.promise; onDelta(' again') }
      return {
        content: options.empty ? '<think>Unusable</think>' : '<think>Hidden</think>Hello again',
        usage: options.zeroUsage ? null : { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 20 }, completion_tokens: 30 },
        truncated: !!options.partial, upstreamProvider: 'synthetic-provider', finishReason: 'stop',
      }
    },
  }
  const cache = new Map()
  function load(relative) {
    const file = resolve(root, relative)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }
    cache.set(file, module)
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText
    vm.runInNewContext(code, {
      module, exports: module.exports, ReadableStream, TextEncoder, AbortController, crypto: webcrypto,
      setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id },
      clearTimeout(id) { timers.delete(id) },
      console: { warn() {}, error() {} },
      require(name) {
        if (name === './openrouter') return provider
        if (name === '../ai-config') return { chatPricing: () => ({ input: 10, cachedInput: 5, output: 20, usdPerCredit: 0.01 }) }
        if (name.startsWith('.')) return load(resolve(dirname(file), `${name}.ts`))
        throw new Error(`Unexpected dependency: ${name}`)
      },
    }, { filename: file })
    return module.exports
  }
  const turn = {
    conversationId: 'conversation-id', userId: 'user-id', balance: 100,
    contextRefreshed: !!options.contextRefreshed, baseContext: 'Synthetic writing context',
    composedMessage: 'Explain this edit.', prompts: { chat_system: 'Synthetic system fixture', chat_summary: 'Synthetic summary fixture' },
    initialSummary: options.initialSummary ?? null, summarizedCount: options.summarizedCount ?? 0,
    window: [{ role: 'user', content: 'Recent question.' }],
    toSummarise: options.summarize ? [{ role: 'user', content: 'Older question.' }] : [],
  }
  const stream = load('src/lib/chat/turn-stream.ts').createChatTurnStream(service, turn)
  return { stream, writes, charges, order, providerCalls, summaryCalls, timers, turn, replyGate, charged }
}

async function events(stream) {
  const content = await new Response(stream).text()
  return content.trim().split('\n\n').filter(Boolean).map(line => JSON.parse(line.slice('data: '.length)))
}

// A normal reply emits context/deltas/done, persists clean text, then charges once.
const normal = fixture({ contextRefreshed: true })
const normalEvents = await events(normal.stream)
assert.deepEqual(normalEvents.map(e => e.type), ['context_refreshed', 'delta', 'done'])
assert.equal(normalEvents.at(-1).content, 'Hello again')
assert.equal(normalEvents.at(-1).credits_used, 1)
assert.equal(normalEvents.at(-1).credits_remaining, 91)
assert.deepEqual(normal.order, ['provider', 'rpc:complete_chat_turn'])
assert.equal(normal.charges[0].args.p_reply.client_disconnected, false)
assert.equal(normal.charges[0].args.p_reply.input_tokens, 80)
assert.equal(normal.charges[0].args.p_reply.cached_input_tokens, 20)
assert.equal(normal.charges[0].args.p_user_id, 'user-id')
assert.equal(normal.charges[0].args.p_reply.input_tokens + normal.charges[0].args.p_reply.cached_input_tokens, 100)
assert.equal(normal.charges[0].args.p_conversation_id, 'conversation-id')
assert.equal(normal.providerCalls[0].messages.at(-1).content, 'Explain this edit.')
assert.equal(normal.timers.size, 0)

// Summary tokens are included, and a successful summary advances the marker.
const summarized = fixture({ summarize: true, initialSummary: 'Old summary', summarizedCount: 2 })
await events(summarized.stream)
assert.deepEqual(summarized.order, ['summary', 'provider', 'rpc:complete_chat_turn'])
assert.equal(summarized.charges[0].args.p_summary, 'Earlier discussion.')
assert.equal(summarized.charges[0].args.p_summary_count, 3)
assert.equal(summarized.charges[0].args.p_reply.input_tokens, 130)
assert.equal(summarized.charges[0].args.p_reply.output_tokens, 50)
assert.equal(summarized.summaryCalls[0].maxTokens, 400)
assert.equal(summarized.providerCalls[0].messages.some(m => m.content.includes('Earlier discussion.')), true)

for (const failure of [{ summaryFailure: true }, { blankSummary: true }]) {
  const f = fixture({ summarize: true, initialSummary: 'Old summary', ...failure })
  await events(f.stream)
  assert.equal(f.writes.some(w => w.table === 'chat_conversations'), false)
  assert.equal(f.charges[0].args.p_reply.input_tokens, 80)
  assert.equal(f.charges[0].args.p_summary_count, 0)
  assert.equal(f.providerCalls[0].messages.some(m => m.content.includes('Old summary')), true)
  assert.equal(f.charges.length, 1)
}

// Provider failure and output stripped to nothing produce error rows, never charges.
for (const options of [
  { providerError: 504 }, { providerError: 429 }, { providerError: 402 },
  { providerError: 500 }, { providerError: 502 }, { empty: true },
  { summarize: true, providerError: 502 }, { summarize: true, empty: true },
]) {
  const f = fixture(options)
  const output = await events(f.stream)
  assert.equal(output.at(-1).type, 'error')
  assert.match(output.at(-1).message, /No credits were charged/)
  assert.equal(f.writes[0].row.status, 'error')
  assert.equal(f.charges.length, 0)
  assert.equal(f.writes.some(w => w.table === 'chat_conversations'), false,
    'A successful summary must not advance the marker when the main reply fails')
  assert.equal(f.timers.size, 0)
}

const partial = fixture({ partial: true })
assert.equal((await events(partial.stream)).at(-1).status, 'partial')
assert.equal(partial.charges[0].args.p_reply.status, 'partial')
assert.equal(partial.charges.length, 1)

const free = fixture({ zeroUsage: true })
const freeDone = (await events(free.stream)).at(-1)
assert.equal(freeDone.credits_used, 0)
assert.equal(freeDone.credits_remaining, 100)
assert.equal(free.charges.length, 1)

// Browser cancellation must not abort paid upstream work or lose the final accounting.
const disconnected = fixture({ pauseReply: true })
const reader = disconnected.stream.getReader()
await reader.read()
await reader.cancel()
assert.equal(disconnected.providerCalls[0].signal.aborted, false)
disconnected.replyGate.resolve()
await disconnected.charged.promise
await settle()
assert.equal(disconnected.charges[0].args.p_reply.client_disconnected, true)
assert.equal(disconnected.charges[0].args.p_reply.content, 'Hello again')
assert.equal(disconnected.charges.length, 1)
assert.equal(disconnected.timers.size, 0)

const timeout = fixture({ waitForTimeout: true })
assert.equal(timeout.timers.size, 1)
const timer = [...timeout.timers.values()][0]
assert.equal(timer.delay, 240_000)
timer.callback()
const timeoutEvents = await events(timeout.stream)
assert.equal(timeout.providerCalls[0].signal.aborted, true)
assert.match(timeoutEvents.at(-1).message, /too long/)
assert.equal(timeout.charges.length, 0)
assert.equal(timeout.timers.size, 0)

console.log('Chat streaming, summary, failure, timeout, cancellation and accounting checks passed (offline).')

// A failed transaction cannot emit a successful message or a misleading zero-charge promise.
const failedSave = fixture({ persistFailure: true })
const failedEvents = await events(failedSave.stream)
assert.equal(failedEvents.at(-1).type, 'error')
assert.equal(failedEvents.some(event => event.type === 'done'), false)
assert.doesNotMatch(failedEvents.at(-1).message, /No credits were charged/)
assert.equal(failedSave.charges.length, 2)
assert.equal(failedSave.charges[0].args.p_message_id, failedSave.charges[1].args.p_message_id)
assert.equal(failedSave.writes.length, 0, 'Do not add a misleading error row after an uncertain commit')
const retried = fixture({ retryFailure: true })
assert.equal((await events(retried.stream)).at(-1).type, 'done')
assert.equal(retried.charges.length, 2)
assert.equal(retried.charges[0].args.p_message_id, retried.charges[1].args.p_message_id)
