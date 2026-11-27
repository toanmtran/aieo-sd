import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'
const load = createLoader()
const { readJsonObject } = load('src/lib/http.ts')
for (const body of ['null', '[]', '"string"', 'broken']) {
  assert.equal(Object.keys(await readJsonObject(new Request('http://local', { method: 'POST', body }))).length, 0)
}
const { parseTaskInput } = load('src/lib/tasks/input.ts')
const valid = { type: 'task2', prompt: 'Discuss whether cities should encourage public transport.', tags: [' City Life ', 'city life'] }
assert.equal(parseTaskInput(valid).data.tags_snapshot.length, 1)
for (const change of [{ type: {} }, { prompt: null }, { tags: [{}] }, { tags: [] }, { diagram_code: 42 }, { visibility: 'secret' }]) {
  assert.ok(parseTaskInput({ ...valid, ...change }).error)
}
assert.ok(parseTaskInput({}, true).error)
assert.equal(parseTaskInput({ tags: [] }, true).error, null, 'Editing may clear tags')
const { parseWritingInput } = load('src/lib/workspace/writing-input.ts')
for (const body of [{ title: {} }, { content_html: [] }, { box_order: -1 }, { mode: 'admin' }]) assert.ok(parseWritingInput(body).error)
const { authReturnPath } = load('src/lib/auth-redirect.ts')
assert.equal(authReturnPath(encodeURIComponent('/write/abc?tab=plan'), null), '/write/abc?tab=plan')
for (const path of ['//evil.example', '/\\evil.example', 'https://evil.example', '%invalid', '/\r\nevil']) assert.equal(authReturnPath(path, null), '/')
const { sanitizeEditorHtml } = load('src/lib/workspace/editor-html.ts')
const safe = sanitizeEditorHtml('<p onclick="bad()">Hello <span class="sg-add" data-sg-id="123" data-author-id="writer" contenteditable="false">world</span></p><img src=x onerror="bad()"><script>bad()</script><iframe srcdoc="bad"></iframe>')
assert.doesNotMatch(safe, /onclick|onerror|<script|<img|<iframe/)
assert.match(safe, /data-sg-id="123"/)
assert.match(safe, /contenteditable="false"/)
const { renderMarkdown } = load('src/lib/markdown.ts')
assert.doesNotMatch(renderMarkdown('**Good** <img src=x onerror="bad()"><script>bad()</script>'), /onerror|<script/)
assert.match(renderMarkdown('**Good**'), /<strong>Good<\/strong>/)
console.log('Malformed inputs, local OAuth redirects and safe server/editor rendering passed.')
