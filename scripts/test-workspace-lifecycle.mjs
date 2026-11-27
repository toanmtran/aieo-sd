import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'

function hooks() {
  const states = [], effects = []
  const react = {
    useState(value) { const index = states.push(value) - 1; return [value, next => { states[index] = typeof next === 'function' ? next(states[index]) : next }] },
    useRef: current => ({ current }), useCallback: fn => fn,
    useEffect: fn => effects.push(fn),
  }
  return { react, states, effects }
}
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
let resolveAcquire
const pending = new Promise(resolve => { resolveAcquire = resolve })
const calls = [], timers = new Map(), deferred = []
let timerId = 0
const channel = { on() { return this }, subscribe() { return this }, send() {} }
const client = {
  channel: () => channel, removeChannel: () => {},
  rpc(name) { calls.push(name); return name === 'acquire_workspace_lock' ? pending : Promise.resolve({ data: true, error: null }) },
}
const h = hooks()
const load = createLoader({ react: h.react }, {
  setInterval(fn) { const id = ++timerId; timers.set(id, fn); return id }, clearInterval: id => timers.delete(id),
  setTimeout(fn) { deferred.push(fn); return ++timerId },
  window: { addEventListener() {}, removeEventListener() {} },
})
load('src/lib/workspace/lock.ts').useWorkspaceLock(client, 'workspace', 'user', false,
  { savesSettled: async () => {}, unsavedWrites: () => [] })
const cleanup = h.effects[0]()
for (const timer of timers.values()) timer()
assert.equal(calls.length, 1, 'Slow acquisition does not create overlapping polls')
cleanup()
assert.equal(timers.size, 0, 'Leaving removes heartbeat and retry timers')
const finishing = deferred[0]()
resolveAcquire({ data: { acquired: true, is_owner: true }, error: null })
await finishing
assert.equal(h.states[0], 'loading', 'Late response cannot reactivate a departed editor')
assert.equal(calls.at(-1), 'save_and_release_workspace', 'Late acquisition is released only after it settles')

let seeded = 0, loaded = 0, resolveBoxes
const read = new Promise(resolve => { resolveBoxes = resolve })
const contentHooks = hooks()
const content = createLoader({ react: contentHooks.react,
  './content': {
    readBoxes: () => read,
    readBoxExtras: async () => ({ comments: [], plans: [{ id: 'plan' }], remarks: {} }),
    withPlanBox: async (_id, plans) => { seeded++; return plans },
    toLocalComments: rows => rows, groupRemarks: () => ({}),
  },
})('src/lib/workspace/use-workspace-content.ts')
content.useWorkspaceContent('old', true, false, { current: null }, () => { loaded++ })
const cancelContent = contentHooks.effects[0]()
cancelContent()
resolveBoxes([{ id: 'old-box' }])
await tick()
assert.equal(loaded, 0, 'A departed workspace never receives an old load')
const failed = createLoader({ react: contentHooks.react, './content': {
  readBoxes: async () => { throw new Error('offline') },
  readBoxExtras: async () => ({ comments: [], plans: [], remarks: {} }),
  withPlanBox: async () => { throw new Error('Must not seed after a failed read') },
} })('src/lib/workspace/use-workspace-content.ts')
await assert.rejects(failed.loadWorkspaceContent('workspace', null, true), /offline/)
assert.equal(seeded, 1)
console.log('Late lock responses, timer cleanup, cancelled loads and failed-read protection passed.')
