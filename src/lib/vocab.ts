// Saved vocabulary: a workspace's entries, saving one with its tags, and
// turning entries on or off or removing them. Tags belong to the user
// (vocab_tags), linked to entries through vocab_item_tags.
import { createClient } from '@/lib/supabase/client'
import type { VocabItem } from '@/types/database'
import type { VocabTagValue } from '@/components/ui/VocabTagInput'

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

/** The tags as rows: picked ones as they are, new ones created (or found,
 *  if the user already has one by that name). */
async function resolveTags(userId: string, tags: VocabTagValue[]): Promise<Tag[]> {
  const supabase = createClient()
  const resolved: Tag[] = []
  for (const tag of tags) {
    if (tag.id) {
      resolved.push({ id: tag.id, name: tag.name })
    } else {
      const { data } = await supabase
        .from('vocab_tags')
        .upsert({ user_id: userId, name: tag.name }, { onConflict: 'user_id,name' })
        .select('id, name').single()
      if (data) resolved.push(data as Tag)
    }
  }
  return resolved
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
  { id, projectId, userId }: { id?: string; projectId: string; userId: string },
  draft: VocabDraft,
): Promise<VocabItem | null> {
  const supabase = createClient()
  const tags = await resolveTags(userId, draft.tags)
  const { phrase, example, note, enabled } = draft
  const { data, error } = id
    ? await supabase
        .from('vocab_items')
        .update({ phrase, example, note, enabled, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select().single()
    : await supabase
        .from('vocab_items')
        .insert({ project_id: projectId, user_id: userId, phrase, example, note, enabled })
        .select().single()
  if (error || !data) return null
  const itemId = (data as VocabItem).id
  if (id) await supabase.from('vocab_item_tags').delete().eq('vocab_item_id', itemId)
  if (tags.length > 0) {
    await supabase.from('vocab_item_tags').insert(tags.map(t => ({ vocab_item_id: itemId, vocab_tag_id: t.id })))
  }
  return { ...(data as VocabItem), enabled, tags }
}

export async function setVocabEnabled(id: string, enabled: boolean): Promise<void> {
  await createClient().from('vocab_items').update({ enabled }).eq('id', id)
}

export async function deleteVocabItem(id: string): Promise<void> {
  await createClient().from('vocab_items').delete().eq('id', id)
}

/** How many entries this user saved from a workspace. */
export async function countWorkspaceVocab(projectId: string, userId: string): Promise<number> {
  const { count } = await createClient()
    .from('vocab_items')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('user_id', userId)
  return count || 0
}

/** Removes every entry this user saved from a workspace. */
export async function deleteWorkspaceVocab(projectId: string, userId: string): Promise<void> {
  await createClient().from('vocab_items').delete().eq('project_id', projectId).eq('user_id', userId)
}
