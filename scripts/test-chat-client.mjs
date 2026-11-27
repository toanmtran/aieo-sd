import assert from 'node:assert/strict'
import { createLoader } from './lib/load-ts.mjs'
const { readChatEvents } = createLoader({ '@/lib/supabase/client': {} })('src/lib/chat/client.ts')
function stream(parts) {
  return new ReadableStream({ start(controller) { for (const part of parts) controller.enqueue(new TextEncoder().encode(part)); controller.close() } })
}
const events = []
const good = stream(['data: {"type":"del', 'ta","text":"Chào"}\r\n', '\r\ndata: {"type":"done"}'])
await readChatEvents(good, event => events.push(event))
assert.equal(events[0].text, 'Chào')
assert.equal(events[1].type, 'done')
assert.equal(good.locked, false)
for (const frames of [['data: {"type":"delta","text":"partial"}\n\n'], ['data: not-json\n\n'], []]) {
  const broken = stream(frames)
  await assert.rejects(readChatEvents(broken, () => {}))
  assert.equal(broken.locked, false, 'Reader lock released even on failure')
}
await readChatEvents(stream(['data: {"type":"error","message":"Try again"}\n\n']), () => {})
console.log('Fragmented chat frames, unconfirmed EOF and stream cleanup passed.')
