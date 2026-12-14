import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'

// Hold a poll open so a live update can arrive before the read returns.
function watch() {
  const timers = new Map(), progress = [], reads = []
  let detach, event, removed = 0, posts = 0
  const register = (fn, ms) => { timers.set(fn, ms); return fn }
  const channel = {
    on(_type, filter, handler) { assert.equal(filter.filter, 'id=eq.job'); event = handler; return this },
    subscribe() { return this },
  }
  const client = {
    channel: () => channel, removeChannel: () => { removed++ },
    from() {
      return {
        select() { return this }, eq() { return this },
        maybeSingle() { return new Promise((resolve, reject) => reads.push({ resolve, reject })) },
      }
    },
  }
  const { waitForAiJob } = createLoader({}, {
    setTimeout: register, setInterval: register,
    clearTimeout: fn => timers.delete(fn), clearInterval: fn => timers.delete(fn),
    fetch: async () => { posts++; throw new Error('Unexpected network call') },
  })('src/lib/ai-feedback/wait-for-job.ts')
  const result = waitForAiJob('job', client, cleanup => { detach = cleanup },
    ({ phase, attempt }) => progress.push([phase, attempt]))
  const poll = [...timers.keys()].find(fn => timers.get(fn) === 5000)
  return {
    progress, reads, result, detach, poll,
    emit(row) { event({ new: row }) },
    checkCleanup() {
      assert.equal(removed, 1)
      assert.equal(timers.size, 0)
      assert.equal(posts, 0, 'Detaching must not abort the server job')
    },
  }
}

const start = { status: 'running', progress_phase: 'pass1_starting', progress_attempt: 1 }
const writing = { ...start, progress_phase: 'pass1_writing' }
const done = { ...writing, status: 'done', result_html: 'finished', credits_remaining: 7 }

const closed = watch()
const late = closed.poll()
closed.detach()
assert.equal((await closed.result).status, 'detached')
closed.emit(done)
closed.reads[0].resolve({ data: done })
await late
assert.equal(closed.progress.length, 0, 'Late events cannot revive an unmounted viewer')
closed.checkCleanup()

const live = watch()
const oldRead = live.poll()
live.emit(writing)
live.emit(writing)
live.reads[0].resolve({ data: start })
await oldRead
assert.deepEqual(live.progress, [['pass1_writing', 1]], 'a late poll cannot rewind progress')
live.emit(done)
live.emit({ status: 'error' })
assert.equal((await live.result).html, 'finished')
assert.equal((await live.result).credits_remaining, 7)
live.detach()
live.checkCleanup()

const missed = watch()
const failed = missed.poll()
missed.reads[0].reject(new Error('disconnected'))
await failed
const finalRead = missed.poll()
missed.emit(start)
missed.reads[1].resolve({ data: done })
await finalRead
assert.equal((await missed.result).status, 'done', 'polling recovers a missed final update')
missed.checkCleanup()
console.log('Feedback progress ordering, missed updates, late replies and cleanup passed.')
