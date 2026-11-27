import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'

let stopped, event, removed = 0, progress = 0, networkCalls = 0
const timers = new Set()
const channel = { on(_type, _filter, handler) { event = handler; return this }, subscribe() { return this } }
const client = { channel: () => channel, removeChannel: () => { removed++ } }
const register = fn => { timers.add(fn); return fn }
const { waitForAiJob } = createLoader({}, {
  setTimeout: register, setInterval: register, clearTimeout: fn => timers.delete(fn), clearInterval: fn => timers.delete(fn),
  fetch: async () => { networkCalls++; throw new Error('Unexpected network call') },
})('src/lib/ai-feedback/wait-for-job.ts')
const result = waitForAiJob('job', client, cleanup => { stopped = cleanup }, () => { progress++ })
stopped()
assert.equal((await result).status, 'detached')
assert.equal(timers.size, 0)
assert.equal(removed, 1)
event({ new: { status: 'done', result_html: 'late' } })
assert.equal(progress, 0, 'Late events cannot revive an unmounted viewer')
assert.equal(networkCalls, 0, 'Detaching does not abort the server job')
console.log('Feedback viewer detach, promise settlement and subscription cleanup passed.')
