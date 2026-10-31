import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

function fixture(response, throws = false) {
  const calls = []
  let awaited = 0
  const query = new Proxy({}, { get(_, name) {
    if (name === 'then') return (ok, fail) => {
      awaited++
      return (throws ? Promise.reject(new Error('offline')) : Promise.resolve(response)).then(ok, fail)
    }
    return (...args) => { calls.push([name, ...args]); return query }
  } })
  const client = { from: table => { calls.push(['from', table]); return query }, rpc: (name, args) => { calls.push(['rpc', name, args]); return query } }
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} }
    const code = ts.transpileModule(readFileSync(resolve(file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
    vm.runInNewContext(code, { module, exports: module.exports, console, require(name) {
      if (name === '@/lib/supabase/client') return { createClient: () => client }
      if (name === '@/lib/ai-feedback/db') return { supabase: client }
      if (name === '@/lib/ai-feedback/credits') return { bucketCallsForCharging: () => ({}), tokensToCredits: () => 0 }
      if (name === '@/lib/utils') return { truncate: s => s }
      if (name.startsWith('@/')) return load(`src/${name.slice(2)}.ts`)
      throw new Error(`Unexpected import ${name}`)
    } })
    cache.set(file, module.exports)
    return module.exports
  }
  return { load, calls, get awaited() { return awaited } }
}

// Supabase builders are lazy: simply constructing an update does not send it.
for (const [response, throws, expected] of [
  [{ data: { id: 'saved' }, error: null }, false, true],
  [{ data: null, error: null }, false, false],
  [{ data: null, error: { message: 'denied' } }, false, false],
  [{}, true, false],
]) {
  const f = fixture(response, throws)
  const vocab = f.load('src/lib/vocab.ts')
  assert.equal(await vocab.setVocabEnabled('item', false), expected)
  assert.equal(await vocab.deleteVocabItem('item'), expected)
  assert.equal(await f.load('src/lib/tasks.ts').deleteTask('task'), expected)
  assert.equal(f.awaited, 3)
  assert.equal(f.calls.filter(([name]) => name === 'single').length, 3, 'Require an affected row')
}

for (const [status, stops] of [['pending', false], ['running', false], ['aborted', true], ['error', true], ['done', true], [null, true]]) {
  const f = fixture({ data: status, error: null })
  assert.equal(await f.load('src/lib/ai-feedback/job-store.ts').isAborted('job'), stops)
  assert.equal(f.calls[0][1], 'heartbeat_feedback_job')
}
await assert.rejects(fixture({ data: null, error: { message: 'offline' } }).load('src/lib/ai-feedback/job-store.ts').isAborted('job'), /Could not check job status/)

const f = fixture({ data: null, error: { message: 'denied' } })
assert.equal(await f.load('src/lib/vocab.ts').saveVocabItem({ projectId: 'p', userId: 'u' }, { phrase: 'draft', example: '', note: '', enabled: true, tags: [] }), null)
assert.equal(f.calls[0][1], 'save_vocab_item')
const boxes = f.load('src/lib/workspace/box-mutations.ts')
const current = [{ id: 'a', box_order: 0, content_html: 'Unsaved typing' }]
const saved = [{ id: 'b', box_order: 0, content_html: '' }, { id: 'a', box_order: 1, content_html: 'Older text' }]
const merged = boxes.mergeBoxOrder(current, saved)
assert.equal(merged[1].content_html, 'Unsaved typing')
assert.equal(merged[1].box_order, 1)
assert.equal(current[0].box_order, 0, 'Do not mutate React state in place')
console.log('Mutation acknowledgements, lazy-query execution, terminal jobs and box-content preservation passed.')
