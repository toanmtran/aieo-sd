// Saved vocabulary: a workspace's entries, saving one with its tags, and
// turning entries on or off or removing them. Tags belong to the user
// (vocab_tags), linked to entries through vocab_item_tags.
import { createClient } from '@/lib/supabase/client'
import { acknowledged } from '@/lib/mutations'
import type { VocabItem } from '@/types/database'
import type { VocabTagValue } from '@/types/tags'

type Tag = { id: string; name: string }

/** A vocab_items row read with its tags, as the app uses it. Entries saved
 *  before the switch existed count as on. */
export function withTags<T extends Record<string, any>>(row: T): T & { enabled: boolean; tags: Tag[] } {
  return {
    ...row,
    enabled: row.enabled ?? true,
    tags: (row.vocab_item_tags || []).map((vit: any) => vit.vocab_tag).filter(Boolean),
  }
}

/** One workspace's entries, oldest first. */
export async function fetchWorkspaceVocab(projectId: string): Promise<VocabItem[]> {
  const { data } = await createClient()
    .from('vocab_items')
    .select('*, vocab_item_tags(vocab_tag:vocab_tags(id, name))')
    .eq('project_id', projectId)
    .order('created_at', { ascending: true })
  return (data || []).map(withTags) as VocabItem[]
}

export interface VocabDraft {
  phrase: string
  example: string
  note: string
  enabled: boolean
  tags: VocabTagValue[]
}

/** Saves an entry, new (no `id`) or edited, with exactly these tags. The
 *  saved entry, or null if it couldn't be saved. */
export async function saveVocabItem(
  { id, projectId }: { id?: string; projectId: string },
  draft: VocabDraft,
): Promise<VocabItem | null> {
  return acknowledged<VocabItem>(createClient().rpc('save_vocab_item', {
    p_id: id ?? null, p_project_id: projectId, p_draft: draft,
  }))
}

export async function setVocabEnabled(id: string, enabled: boolean): Promise<boolean> {
  return !!await acknowledged(createClient().from('vocab_items').update({ enabled }).eq('id', id).select('id').single())
}

export async function deleteVocabItem(id: string): Promise<boolean> {
  return !!await acknowledged(createClient().from('vocab_items').delete().eq('id', id).select('id').single())
}

/** How many entries this user saved from a workspace. */
export async function countWorkspaceVocab(projectId: string, userId: string): Promise<number | null> {
  try {
    const { count, error } = await createClient().from('vocab_items')
      .select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId)
    return error ? null : count
  } catch { return null }
}
