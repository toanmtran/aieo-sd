import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'
const { createSaveCommand, createSaveQueue } = createLoader()('src/lib/workspace/save-queue.ts')
const queue = createSaveQueue()
const enqueue = (write, persist) => queue.enqueue(createSaveCommand(write, persist))
const calls = []
let release
const first = enqueue({ kind: 'box', id: 'a', content: 'old' }, () => {
  calls.push('old')
  return new Promise(resolve => { release = resolve })
})
const second = enqueue({ kind: 'box', id: 'a', content: 'new' }, async () => { calls.push('new'); return true })
await enqueue({ kind: 'plan', id: 'b', content: 'independent' }, async () => { calls.push('plan'); return true })
assert.deepEqual(calls, ['old', 'plan'], 'Same-document writes wait; independent documents do not')
assert.equal(queue.pending()[0].content, 'new')
release(true)
await first
await second
await queue.settled()
assert.equal(calls.at(-1), 'new')
assert.equal(queue.pending().length, 0)
await enqueue({ kind: 'box', id: 'a', content: 'retry me' }, async () => { throw new Error('offline') })
assert.equal(queue.pending()[0].content, 'retry me', 'Failed content survives for retry or leave beacon')
await enqueue({ kind: 'box', id: 'a', content: 'latest' }, async () => true)
assert.equal(queue.pending().length, 0, 'A failure does not poison later saves')

// Reusing a caller's draft must not rewrite a queued save or clear the later edit.
const draft = { kind: 'box', id: 'c', content: 'first' }
const recorded = []
let finishFirst
let finishSecond
const saveFirst = enqueue(draft, async snapshot => {
  recorded.push(snapshot.content)
  return new Promise(resolve => { finishFirst = resolve })
})
draft.content = 'second'
const saveSecond = enqueue(draft, async snapshot => {
  recorded.push(snapshot.content)
  return new Promise(resolve => { finishSecond = resolve })
})
await Promise.resolve()
assert.deepEqual(recorded, ['first'])
finishFirst(true)
await saveFirst
assert.deepEqual(recorded, ['first', 'second'])
assert.deepEqual(structuredClone(queue.pending()), [{ kind: 'box', id: 'c', content: 'second' }])
const [pending] = queue.pending()
assert.throws(() => { pending.content = 'changed' }, TypeError)
assert.equal(JSON.stringify(queue.pending()), JSON.stringify([draft]), 'Leave payload contains only the document data')
finishSecond(false)
assert.equal(await saveSecond, false)
assert.equal(queue.pending()[0].content, 'second')
console.log('Ordered saves, independent documents, save snapshots and retained failed drafts passed.')
