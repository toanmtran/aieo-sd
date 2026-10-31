/** A saved tag returned by search; counts are optional for personal tags. */
export interface TagOption {
  id: string
  name: string
  count?: number
}

/** A selected vocabulary tag can be saved already or awaiting creation. */
export interface VocabTagValue {
  id?: string
  name: string
}
