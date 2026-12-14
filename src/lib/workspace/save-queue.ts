export interface UnsavedWrite {
  readonly kind: 'box' | 'plan'
  readonly id: string
  readonly content: string
}

export interface SaveCommand {
  readonly write: UnsavedWrite
  readonly execute: () => Promise<boolean>
}

/** The queued operation and the leave beacon must refer to the same edit. */
export function createSaveCommand(write: UnsavedWrite, persist: (snapshot: UnsavedWrite) => Promise<boolean>): SaveCommand {
  const snapshot = Object.freeze({ ...write })
  return { write: snapshot, execute: () => persist(snapshot) }
}

/** Serialize saves per document. Different boxes may save concurrently. */
export function createSaveQueue() {
  const tails = new Map<string, Promise<boolean>>()
  const unsaved = new Map<string, UnsavedWrite>()
  return {
    pending: () => Array.from(unsaved.values()),
    hasPending: (kind: UnsavedWrite['kind'], id: string) => unsaved.has(`${kind}:${id}`),
    enqueue(command: SaveCommand): Promise<boolean> {
      const { write, execute } = command
      const key = `${write.kind}:${write.id}`
      unsaved.set(key, write)
      const previous = tails.get(key) ?? Promise.resolve(true)
      const next = previous.then(execute).catch(() => false).then(saved => {
        // Only the most recent command can acknowledge this document.
        if (tails.get(key) === next) {
          tails.delete(key)
          if (saved) unsaved.delete(key)
        }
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
