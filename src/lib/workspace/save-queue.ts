export interface UnsavedWrite {
  kind: 'box' | 'plan'
  id: string
  content: string
}

/** One ordered stream per document. Different boxes may save concurrently. */
export function createSaveQueue() {
  const tails = new Map<string, Promise<boolean>>()
  const unsaved = new Map<string, UnsavedWrite>()
  return {
    pending: () => Array.from(unsaved.values()),
    hasPending: (kind: UnsavedWrite['kind'], id: string) => unsaved.has(`${kind}:${id}`),
    enqueue(write: UnsavedWrite, persist: () => Promise<boolean>): Promise<boolean> {
      const key = `${write.kind}:${write.id}`
      unsaved.set(key, write)
      const previous = tails.get(key) ?? Promise.resolve(true)
      const next = previous.then(persist, persist).catch(() => false).then(saved => {
        if (saved && unsaved.get(key) === write) unsaved.delete(key)
        if (tails.get(key) === next) tails.delete(key)
        return saved
      })
      tails.set(key, next)
      return next
    },
    async settled(): Promise<void> {
      // A flush can append another save while earlier writes are resolving.
      while (tails.size) await Promise.all(Array.from(tails.values()))
    },
  }
}
