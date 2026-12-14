// Run the real worker, retry policy, provider adapters and stream reader offline.
// External calls and the database are fixtures. No learner or provider data is used.
import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'

const usage = { prompt_tokens: 7, completion_tokens: 12 }
const packet = value => 'data: ' + JSON.stringify(value) + '\r\n\r\n'
const answer = text => packet({ choices: [{ delta: { content: text } }] })
const end = packet({ choices: [{ finish_reason: 'stop' }], usage }) + 'data: [DONE]\n\n'

async function review(replies, options = {}) {
  const { type = 'task1', extra = false, provider = 'venice', claim = true } = options
  const calls = [], requests = [], progress = [], completed = [], errors = [], timers = new Set()
  let aborted = false, stopped = 0, clock = 0
  const logs = []
  const log = (...args) => logs.push(args.join(' '))
  const records = {
    ai_feedback_jobs: { id: 'job', user_id: 'u', writing_box_id: 'box', accepted_text: 'essay',
      status: 'pending', ai_provider: provider, high_thinking: extra },
    writing_boxes: { project_id: 'workspace' },
    projects: { question_snapshot: { type, prompt: 'question' } },
  }
  const supabase = {
    from(table) {
      assert.ok(table in records)
      let claiming = false
      return {
        select() { return this }, eq() { return this },
        update() { claiming = true; return this },
        async maybeSingle() { return { data: claiming && !claim ? null : records[table] } },
      }
    },
  }
  const load = createLoader({
    '@/lib/ai-feedback/db': { supabase },
    '@/lib/ai-prompts': { loadPrompts: async keys => Object.fromEntries(keys.map((k, i) => [k, 'instruction-' + i])) },
    '@/lib/ai-feedback/review-input': {
      NOT_TASK_1_SENTINEL: 'refuse1', NOT_TASK_2_SENTINEL: 'refuse2',
      buildRound1Input: (q, t) => [q, t].join('/'), buildRound2Input: t => 'next/' + t,
    },
    '@/lib/ai-feedback/parser': {
      extractOverallRemark: reviewText => ({ reviewText, remark: 'remark' }),
      parseAiReview: text => [text], renderAiReviewToHtml: ([html]) => ({ html, comments: [] }),
    },
    '@/lib/ai-feedback/job-store': {
      isAborted: async () => aborted,
      markAbortedComplete: async () => { stopped++ },
      markError: async (_, message) => { errors.push(message) },
      writeProgress: async (_, phase, attempt) => { progress.push([phase, attempt]) },
      completeFeedback: async (_, result) => { completed.push(result.review) },
    },
    '@/lib/ai-feedback/call-log': {
      recordCallStart: async start => { calls.push({ start }); return String(calls.length) },
      updateCallEnd: async (id, result) => {
        assert.ok(!calls[Number(id) - 1].end)
        calls[Number(id) - 1].end = result
      },
    },
    '@/lib/utils': { truncate: (text, len) => text.slice(0, len) },
  }, {
    process: { env: {
      VENICE_API_KEY: 'fake-v', VENICE_MODEL: 'example-v',
      OPENROUTER_API_KEY: 'fake-r', OPENROUTER_MODEL: 'example-r',
      OPENROUTER_PROVIDER_ORDER: 'first, second', OPENROUTER_PROVIDER_ONLY: 'true',
      OPENROUTER_SITE_URL: 'https://example.org',
      AI_OPENROUTER_INPUT_RATE_USD_PER_M: '1', AI_OPENROUTER_OUTPUT_RATE_USD_PER_M: '1',
      AI_VENICE_INPUT_RATE_USD_PER_M: '1', AI_VENICE_OUTPUT_RATE_USD_PER_M: '1',
      AI_FEEDBACK_USD_PER_CREDIT: '1', AI_FEEDBACK_MARKUP_PERCENT: '0',
      ...options.env,
    } },
    AbortController, Date: class extends Date { static now() { return clock } },
    setInterval: cb => { timers.add(cb); return cb }, clearInterval: cb => timers.delete(cb),
    setTimeout: cb => { timers.add(cb); return cb }, clearTimeout: cb => timers.delete(cb),
    console: { log, warn: log, error: log },
    async fetch(url, init) {
      const response = replies[requests.length]
      requests.push({ url, body: JSON.parse(init.body), headers: init.headers, signal: init.signal })
      if (response === 'stop' || response === 'timeout') {
        aborted = response === 'stop'
        throw new DOMException('cancelled', 'AbortError')
      }
      if (response === 'late') { clock += 1_800_000; return new Response('', { status: 503 }) }
      if (typeof response === 'number') return new Response('', { status: response })
      if (typeof response === 'function') return response(init, () => { clock += 3000; aborted = true })
      if (response === undefined) throw new Error('unexpected extra request')
      return new Response(response)
    },
  })
  const worker = load('src/lib/ai-feedback/worker.ts')
  worker.runProcessJob('job')
  worker.runProcessJob('job')
  for (let n = 0; n < 50 && worker.isInflight('job'); n++) {
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(worker.inflightCount(), 0)
  assert.equal(timers.size, 0, 'attempt timeout and job heartbeat must be released')
  assert.equal(requests.length, replies.length, 'expected attempts')
  assert.equal(calls.length, requests.length)
  assert.ok(calls.every(call => call.end), 'all call records closed')
  assert.equal(completed.length + errors.length + stopped, claim ? 1 : 0, 'one outcome per claimed job')
  return { calls, progress, completed, errors, stopped, requests, logs }
}

await review([], { claim: false })
const routed = packet({ provider: 'first-host' }) + packet({ provider: 'other-host' }) + answer('ok') + end
const fallback = await review([503, packet({ error: { code: 429 } }), routed])
assert.deepEqual(fallback.completed, ['ok'])
assert.deepEqual(fallback.calls.map(x => x.start.aiProvider), ['venice', 'venice', 'openrouter'])
assert.deepEqual(fallback.calls.map(x => x.end.failureReason ?? null), ['upstream_busy', 'upstream_busy', null])
assert.equal(fallback.calls[2].end.upstreamProvider, 'first-host')
assert.deepEqual(fallback.progress, [['pass1_starting', 1], ['retrying', 2], ['retrying', 3], ['pass1_writing', 3]])
const [venice, , router] = fallback.requests
assert.equal(venice.headers.Authorization, 'Bearer fake-v')
assert.equal(venice.body.model, 'example-v')
assert.equal(venice.body.stream_options.include_usage, true)
assert.equal(venice.body.venice_parameters.include_venice_system_prompt, false)
assert.equal(venice.body.venice_parameters.strip_thinking_response, false)
assert.equal(venice.body.provider, undefined)
assert.equal(router.headers.Authorization, 'Bearer fake-r')
assert.equal(router.headers['HTTP-Referer'], 'https://example.org')
assert.equal(router.body.model, 'example-r')
assert.equal(router.body.venice_parameters, undefined)
assert.deepEqual(router.body.provider, { order: ['first', 'second'], allow_fallbacks: false })
assert.equal(router.body.reasoning.exclude, false)
assert.deepEqual(router.body.messages, venice.body.messages)

const passes = await review([answer('A') + end, end, answer('B') + end, answer('C') + end], { extra: true, type: 'task2' })
assert.deepEqual(passes.completed, ['C'])
assert.deepEqual(passes.calls.map(c => c.start.roundIndex), [0, 1, 1, 2])
assert.deepEqual(passes.calls.map(c => c.start.parentCallId), [null, '1', '1', '1'])
assert.deepEqual(passes.requests.map(r => r.body.messages[1].content), ['question/essay', 'next/A', 'next/A', 'next/B'])
assert.deepEqual(passes.requests.map(r => r.body.messages[0].content), ['instruction-0', 'instruction-1', 'instruction-1', 'instruction-2'])
assert.equal(passes.calls[1].end.failureReason, 'empty_response')
assert.deepEqual(passes.progress.slice(-3), [['pass2_writing', 2], ['pass3_starting', 1], ['pass3_writing', 1]])
assert.deepEqual((await review([answer('A') + end, answer('B') + end], { extra: true })).completed, ['B'])

const refuse = await review([answer('refuse1') + end])
assert.match(refuse.errors[0], /^refuse1/)
assert.equal(refuse.calls[0].end.status, 'refusal')
assert.match((await review([answer('A') + end, answer('refuse2') + end], { type: 'task2', extra: true })).errors[0], /^refuse2/)
assert.equal((await review(['stop'])).stopped, 1)
assert.equal((await review([answer('A') + end, 'stop'], { extra: true })).stopped, 1)
assert.match((await review([429, 503], { provider: 'openrouter' })).errors[0], /^\[SYSTEM_BUSY\]/)
assert.match((await review(['timeout', 'timeout'], { provider: 'openrouter' })).errors[0], /^\[AI_TIMEOUT\]/)
assert.match((await review(['late'])).errors[0], /^\[SYSTEM_BUSY\]/)
assert.match((await review([answer('A') + end, 503, 503], { extra: true, provider: 'openrouter' })).errors[0], /^\[AI_TIMEOUT\]/)

// Force splits inside UTF-8 characters and SSE fields. The last usage packet
// has no trailing line break and carries authoritative token counts.
function fragmented(text) {
  return () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  }))
}
const fragments = ': ping\r\n\ndata: malformed\n' +
  packet({ choices: [{ delta: { reasoning_content: 'abcdefgh' } }] }) +
  answer('café') + answer('1234') + 'data:' + JSON.stringify({ usage })
const split = await review([fragmented(fragments)])
assert.deepEqual(split.completed, ['café1234'])
assert.doesNotMatch(split.logs.join(' '), /café|abcdefgh|instruction-0|fake-v/)
assert.deepEqual(split.progress, [['pass1_starting', 1], ['pass1_writing', 1]])
assert.equal(split.calls[0].end.upstreamProvider, 'Venice')
assert.equal(split.calls[0].end.inputTokens, 7)
assert.equal(split.calls[0].end.outputTextTokens, 6)
assert.equal(split.calls[0].end.outputThoughtsTokens, 6)
const reported = { ...usage, completion_tokens_details: { reasoning_tokens: 2 } }
const exact = await review([fragmented(fragments.replace(JSON.stringify(usage), JSON.stringify(reported)))])
assert.equal(exact.calls[0].end.outputThoughtsTokens, 2)
const zero = { ...usage, completion_tokens_details: { reasoning_tokens: 0 } }
const explicitZero = await review([fragmented(fragments.replace(JSON.stringify(usage), JSON.stringify(zero)))])
assert.equal(explicitZero.calls[0].end.outputThoughtsTokens, 0, 'An explicit zero must not be estimated')
assert.equal(explicitZero.calls[0].end.outputTextTokens, 12)
assert.equal(exact.calls[0].end.outputTextTokens, 10)

const routedOnly = await review([routed], { env: { VENICE_MODEL: '', OPENROUTER_PROVIDER_ORDER: '' } })
assert.equal(routedOnly.calls[0].start.aiProvider, 'openrouter')
assert.equal(routedOnly.requests[0].body.provider, undefined)
assert.equal(routedOnly.calls[0].end.outputThoughtsTokens, 0)
const noFallback = await review([502, 502], { env: { OPENROUTER_API_KEY: '' } })
assert.match(noFallback.errors[0], /^\[SYSTEM_BUSY\]/)
const interrupted = await review([packet({ choices: [{ delta: { content: 'partial' } }] }) +
  packet({ error: { code: 400, message: 'invalid response' } }), routed])
assert.deepEqual(interrupted.completed, ['ok'])
assert.equal(interrupted.calls[0].end.failureReason, 'network_error')
assert.equal(interrupted.requests[0].signal.aborted, true)

let cancelled = false
const stop = await review([(_init, stopNow) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(answer('not saved')))
    // Let the reader start its timer, then simulate a stop while the provider streams.
    setImmediate(() => { stopNow(); controller.enqueue(new TextEncoder().encode(answer('also not saved'))) })
  },
  cancel() { cancelled = true },
}))])
assert.equal(stop.stopped, 1)
assert.equal(stop.requests[0].signal.aborted, true)
assert.equal(stop.calls[0].end.status, 'aborted')
assert.equal(cancelled, true)
assert.deepEqual(stop.completed, [])
console.log('Feedback adapters, streams, passes, cancellations, refusals and retries passed (offline).')
