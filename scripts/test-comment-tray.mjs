// Offline checks for the tray's projection rules, independent of React and Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const module = { exports: {} }
const source = ts.transpileModule(readFileSync(new URL('../src/lib/workspace/comment-tray.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
vm.runInNewContext(source, {
  module, exports: module.exports, Map,
  require(name) { throw new Error(`Unexpected runtime dependency: ${name}`) },
})
const { selectTrayBoxId, readTraySpanOrder, buildTrayItems } = module.exports
const plain = value => JSON.parse(JSON.stringify(value))
const ids = value => plain(value.map(item => item.id))

const boxes = [{ id: 'first' }, { id: 'active' }, { id: 'override' }]
assert.equal(selectTrayBoxId(boxes, 'override', 'active'), 'override')
assert.equal(selectTrayBoxId(boxes, 'deleted', 'active'), 'active')
assert.equal(selectTrayBoxId(boxes, 'deleted', 'also-deleted'), 'first')
assert.equal(selectTrayBoxId([], 'deleted', 'active'), null)

// Several spans can represent one comment. The first fragment determines
// reading order, and legacy data-cid change markup remains supported.
let selector
const spanOrder = readTraySpanOrder({
  querySelectorAll(query) {
    selector = query
    return [
      { dataset: { cid: 'comment-first' } },
      { dataset: { sgId: 'change-add' } },
      { dataset: { cid: 'comment-first' } },
      { dataset: { cid: 'change-del' } },
      { dataset: {} },
      { dataset: { cid: 'comment-last' } },
    ]
  },
})
assert.equal(selector, '.cm-hl, .sg-add, .sg-del')
assert.deepEqual([...spanOrder], [['comment-first', 0], ['change-add', 1], ['change-del', 3], ['comment-last', 5]])

const comment = (id, extra = {}) => Object.freeze({
  id, gid: 'box', quote: `Quote ${id}`, text: `Comment ${id}`,
  author: 'Writer', authorId: 'writer', time: '10:00', createdAt: '2026-10-30T10:00:00Z', ...extra,
})
const change = (id, type, extra = {}) => Object.freeze({
  id, type, gid: 'box', text: `Change ${id}`, authorName: 'Editor', authorId: 'editor',
  time: '09:00', createdAt: '2026-10-30T09:00:00Z', ...extra,
})
const comments = Object.freeze([
  comment('comment-last', { createdAt: '2026-10-29T10:00:00Z' }),
  comment('comment-first'),
  comment('orphan-comment'),
  comment('foreign-comment', { gid: 'another-box' }),
])
const changes = Object.freeze([
  change('change-del', 'del'), change('change-add', 'add'),
  change('orphan-change', 'add'), change('foreign-change', 'del', { gid: 'another-box' }),
])
const input = { boxId: 'box', comments, changes, spanOrder, editorMounted: true }
const mounted = buildTrayItems(input)
assert.deepEqual(ids(mounted), ['comment-first', 'change-add', 'change-del', 'comment-last'])
assert.deepEqual(plain(mounted[0]), {
  kind: 'comment', id: 'comment-first', orderIdx: 0, createdAt: '2026-10-30T10:00:00Z',
  quote: 'Quote comment-first', text: 'Comment comment-first', author: 'Writer', authorId: 'writer', time: '10:00',
})
assert.deepEqual(plain(mounted[1]), {
  kind: 'add', id: 'change-add', orderIdx: 1, createdAt: '2026-10-30T09:00:00Z',
  quote: 'Change change-add', author: 'Editor', authorId: 'editor', time: '09:00',
})

// Switching to Plan unmounts the editor. Reuse cached document order and
// include saved items whose span is unavailable; never import other boxes.
const unmounted = buildTrayItems({ ...input, editorMounted: false })
assert.equal(unmounted.length, 6)
assert.deepEqual(ids(unmounted.filter(item => spanOrder.has(item.id))), ids(mounted))
assert.ok(unmounted.some(item => item.id === 'orphan-comment'))
assert.ok(unmounted.some(item => item.id === 'orphan-change'))
assert.ok(!unmounted.some(item => item.id.startsWith('foreign-')))

// With no known span positions, timestamps and IDs give stable ordering,
// including legacy comments with no creation timestamp.
const chronological = buildTrayItems({
  boxId: 'box', changes: [], spanOrder: new Map(), editorMounted: false,
  comments: [comment('z'), comment('a'), comment('old', { createdAt: '2026-10-29T09:00:00Z' }), comment('legacy', { createdAt: '' })],
})
assert.deepEqual(ids(chronological), ['legacy', 'old', 'a', 'z'])
assert.deepEqual(ids(buildTrayItems({ ...input, spanOrder: new Map() })), [])
assert.deepEqual([...spanOrder], [['comment-first', 0], ['change-add', 1], ['change-del', 3], ['comment-last', 5]])
assert.deepEqual(comments.map(item => item.id), ['comment-last', 'comment-first', 'orphan-comment', 'foreign-comment'])

console.log('Comment tray selection, span order, orphan, cached order, metadata and stability checks passed (offline).')
