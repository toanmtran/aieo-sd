import type { LocalComment, TrayOrderedItem } from '@/lib/workspace/types'
import type { TrackedChange } from '@/lib/workspace/tracked-changes'

/** An explicit selection wins while that box exists; otherwise follow the
 *  last active editor, then the first remaining box. */
export function selectTrayBoxId(
  boxes: readonly { id: string }[],
  overrideId: string | null,
  activeId: string | null,
): string | null {
  if (overrideId && boxes.some(box => box.id === overrideId)) return overrideId
  if (activeId && boxes.some(box => box.id === activeId)) return activeId
  return boxes[0]?.id ?? null
}

/** The only DOM adapter: selections can have several comment fragments,
 *  so retain the first span's position. Read legacy change IDs as well. */
export function readTraySpanOrder(editor: HTMLElement): Map<string, number> {
  const order = new Map<string, number>()
  editor.querySelectorAll<HTMLElement>('.cm-hl, .sg-add, .sg-del').forEach((span, index) => {
    const id = span.dataset.cid || span.dataset.sgId
    if (id && !order.has(id)) order.set(id, index)
  })
  return order
}

type TrayComment = Omit<LocalComment, 'hlEl'>
type TrayChange = Omit<TrackedChange, 'el'>

/** Project comments and changes into a read-only tray list. The caller owns
 *  the cached span order when the editor unmounts on the Plan tab. Without
 *  a mounted editor, missing spans do not mean the saved items are gone. */
export function buildTrayItems({
  boxId, comments, changes, spanOrder, editorMounted,
}: {
  boxId: string
  comments: readonly TrayComment[]
  changes: readonly TrayChange[]
  spanOrder: ReadonlyMap<string, number>
  editorMounted: boolean
}): TrayOrderedItem[] {
  const items: TrayOrderedItem[] = []
  for (const comment of comments) {
    if (comment.gid !== boxId) continue
    const index = spanOrder.get(comment.id)
    if (editorMounted && index === undefined) continue
    items.push({
      kind: 'comment',
      id: comment.id,
      orderIdx: index ?? 0,
      createdAt: comment.createdAt || '',
      quote: comment.quote,
      text: comment.text,
      author: comment.author,
      authorId: comment.authorId,
      time: comment.time,
    })
  }
  for (const change of changes) {
    if (change.gid !== boxId) continue
    const index = spanOrder.get(change.id)
    if (editorMounted && index === undefined) continue
    items.push({
      kind: change.type,
      id: change.id,
      orderIdx: index ?? 0,
      createdAt: change.createdAt || '',
      quote: change.text,
      author: change.authorName,
      authorId: change.authorId,
      time: change.time,
    })
  }
  return items.sort((a, b) => {
    if (a.orderIdx !== b.orderIdx) return a.orderIdx - b.orderIdx
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
    return a.id < b.id ? -1 : 1
  })
}
