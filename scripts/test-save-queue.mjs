import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'
const { createSaveQueue } = createLoader()('src/lib/workspace/save-queue.ts')
const queue = createSaveQueue()
const calls = []
let release
const first = queue.enqueue({ kind: 'box', id: 'a', content: 'old' }, () => {
  calls.push('old')
  return new Promise(resolve => { release = resolve })
})
const second = queue.enqueue({ kind: 'box', id: 'a', content: 'new' }, async () => { calls.push('new'); return true })
await queue.enqueue({ kind: 'plan', id: 'b', content: 'independent' }, async () => { calls.push('plan'); return true })
assert.deepEqual(calls, ['old', 'plan'], 'Same-document writes wait; independent documents do not')
assert.equal(queue.pending()[0].content, 'new')
release(true)
await first
await second
await queue.settled()
assert.equal(calls.at(-1), 'new')
assert.equal(queue.pending().length, 0)
await queue.enqueue({ kind: 'box', id: 'a', content: 'retry me' }, async () => { throw new Error('offline') })
assert.equal(queue.pending()[0].content, 'retry me', 'Failed content survives for retry or leave beacon')
await queue.enqueue({ kind: 'box', id: 'a', content: 'latest' }, async () => true)
assert.equal(queue.pending().length, 0, 'A failure does not poison later saves')
console.log('Ordered autosaves, independent documents and retained failed drafts passed.')
