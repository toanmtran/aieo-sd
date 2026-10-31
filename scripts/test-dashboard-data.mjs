// Offline checks: failed reads must not become cached empty dashboard lists.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { setImmediate as settle } from 'node:timers/promises'
import ts from 'typescript'

function fixture({ sessionId = 'test-user', sessionError = null, failingQuery = -1 } = {}) {
  const clock = { now: 10_000 }
  class Clock extends Date { static now() { return clock.now } }
  const queries = []
  const idleTasks = new Map()
  let idleId = 0
  const settings = { failingQuery }
  const client = {
    auth: { getSession: async () => ({ data: { session: sessionId ? { user: { id: sessionId } } : null }, error: sessionError }) },
    from(table) {
      const query = {
        select() { return query }, eq() { return query }, order() { return query },
        then(resolve, reject) {
          const index = queries.length
          queries.push(table)
          return Promise.resolve({ data: index === settings.failingQuery ? null : [], error: index === settings.failingQuery ? { code: 'TIMEOUT' } : null }).then(resolve, reject)
        },
      }
      return query
    },
    rpc: async () => { queries.push('usage'); return { data: {}, error: null } },
  }
  const module = { exports: {} }
  const source = ts.transpileModule(readFileSync(new URL('../src/lib/my-data.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(source, {
    module, exports: module.exports, Date: Clock, Set, Map, Promise, setTimeout, clearTimeout,
    window: {
      requestIdleCallback(run) { idleTasks.set(++idleId, run); return idleId },
      cancelIdleCallback(id) { idleTasks.delete(id) },
    },
    require(name) {
      if (name === '@/lib/supabase/client') return { createClient: () => client }
      if (name === '@/lib/vocab') return { withTags: value => value }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return {
    data: module.exports, queries, settings, clock,
    runIdle() {
      const first = idleTasks.entries().next().value
      if (!first) return false
      idleTasks.delete(first[0])
      first[1]()
      return true
    },
  }
}

// Every component query is required: a failed secondary query isn't "no data".
for (const [name, count] of [['dashboardWriting', 2], ['dashboardQuestions', 4], ['dashboardVocab', 1]]) {
  for (let index = 0; index < count; index++) {
    const f = fixture({ failingQuery: index })
    assert.equal(await f.data[name].load('test-user'), null)
    assert.equal(f.data[name].peek('test-user'), undefined)
  }
}

// No authenticated request may quietly turn into an anonymous empty answer.
for (const options of [{ sessionId: null }, { sessionId: 'different-user' }, { sessionError: { code: 'SESSION_ERROR' } }]) {
  const f = fixture(options)
  assert.equal(await f.data.dashboardWriting.load('test-user'), null)
  assert.equal(f.queries.length, 0)
}

// Dashboard link prefetch warms only the first tab, and concurrent consumers join it.
const warm = fixture()
warm.data.readAhead('test-user', ['dashboard'])
const pending = warm.data.dashboardWriting.load('test-user')
assert.equal(pending, warm.data.dashboardWriting.load('test-user'))
const empty = await pending
assert.equal(empty.mine.length, 0)
assert.equal(empty.contributing.length, 0)
assert.deepEqual(warm.queries, ['projects', 'project_contributors'])
assert.equal(warm.data.dashboardQuestions.peek('test-user'), undefined)
assert.equal(warm.data.dashboardVocab.peek('test-user'), undefined)
assert.equal(warm.data.myUsage.peek('test-user'), undefined)

// A failed first attempt can be retried; failed refreshes preserve the last success.
const retry = fixture({ failingQuery: 0 })
assert.equal(await retry.data.dashboardWriting.load('test-user'), null)
retry.settings.failingQuery = -1
const success = await retry.data.dashboardWriting.load('test-user')
assert.notEqual(success, null)
retry.settings.failingQuery = retry.queries.length
assert.equal(await retry.data.dashboardWriting.load('test-user'), null)
assert.equal(retry.data.dashboardWriting.peek('test-user'), success)

// Automatic preloading must yield and await each list, rather than fan out.
const staged = fixture()
const started = []
let finishFirst
const first = { age: () => Infinity, load: () => {
  started.push('first')
  return new Promise(resolve => { finishFirst = resolve })
} }
const second = { age: () => Infinity, load: async () => { started.push('second'); return [] } }
staged.data.readAheadInOrder('test-user', [first, second])
assert.deepEqual(started, [])
assert.equal(staged.runIdle(), true)
assert.deepEqual(started, ['first'])
assert.equal(staged.runIdle(), false, 'No next list while the first read is pending')
finishFirst([])
await settle()
assert.deepEqual(started, ['first'], 'Yield again before starting the next list')
assert.equal(staged.runIdle(), true)
assert.deepEqual(started, ['first', 'second'])

// A fresh result needs no request; failure must stop the remaining work.
const failed = fixture()
const attempts = []
failed.data.readAheadInOrder('test-user', [
  { age: () => 0, load: async () => { throw new Error('Fresh data was fetched again') } },
  { age: () => Infinity, load: async () => { attempts.push('failed'); return null } },
  { age: () => Infinity, load: async () => { attempts.push('unneeded'); return [] } },
])
assert.equal(failed.runIdle(), true)
assert.equal(failed.runIdle(), true)
await settle()
assert.equal(failed.runIdle(), false)
assert.deepEqual(attempts, ['failed'])

// Leaving before idle, or while a read is pending, prevents later preloads.
for (const alreadyStarted of [false, true]) {
  const cancelled = fixture()
  const calls = []
  let finish
  const stop = cancelled.data.readAheadInOrder('test-user', [
    { age: () => Infinity, load: () => {
      calls.push('first')
      return new Promise(resolve => { finish = resolve })
    } },
    { age: () => Infinity, load: async () => { calls.push('second'); return [] } },
  ])
  if (alreadyStarted) cancelled.runIdle()
  stop()
  if (alreadyStarted) finish([])
  await settle()
  assert.equal(cancelled.runIdle(), false)
  assert.deepEqual(calls, alreadyStarted ? ['first'] : [])
}

console.log('Dashboard failure, session, retry, cache and staged preloading checks passed (offline).')

// A background read begun before a confirmed edit must not resurrect old rows
// either in the cache or in the value returned to a mounted dashboard.
for (const options of [{}, { failingQuery: 0 }]) {
  const f = fixture(options)
  const list = f.data.dashboardWriting
  const read = list.load('test-user')
  const edited = { mine: [{ id: 'locally-updated' }], contributing: [] }
  list.keep('test-user', edited)
  assert.equal(await read, edited)
  assert.equal(list.peek('test-user'), edited)
}

// Mounting a page keeps its displayed cache again. That must not postpone
// revalidation indefinitely by resetting the age of the last server read.
const aging = fixture()
const list = aging.data.dashboardWriting
await list.load('test-user')
aging.clock.now += 60_000
list.keep('test-user', list.peek('test-user'))
assert.equal(list.age('test-user'), 60_000)
