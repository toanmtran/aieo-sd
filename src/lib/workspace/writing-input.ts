/** Validate the public writing endpoints without trusting JSON field types. */
export function parseWritingInput(body: Record<string, unknown>):
  { data: Record<string, string | number>; error: null } | { data: null; error: string } {
  const data: Record<string, string | number> = {}
  for (const field of ['title', 'content_html'] as const) {
    if (body[field] === undefined) continue
    if (typeof body[field] !== 'string') return { data: null, error: `Invalid ${field}` }
    if (body[field].length > (field === 'title' ? 100 : 100_000)) return { data: null, error: `${field} is too long` }
    data[field] = body[field]
  }
  if (body.mode !== undefined) {
    if (body.mode !== 'editing' && body.mode !== 'suggesting') return { data: null, error: 'Invalid mode' }
    data.mode = body.mode
  }
  if (body.box_order !== undefined) {
    if (typeof body.box_order !== 'number' || !Number.isSafeInteger(body.box_order) || body.box_order < 0) return { data: null, error: 'Invalid box order' }
    data.box_order = body.box_order
  }
  return { data, error: null }
}
