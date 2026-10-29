// Tag suggestions for the tag filters: tags whose names contain the typed
// text, up to 8.
import { createClient } from '@/lib/supabase/client'
import type { TagOption } from '@/components/ui/TagFilter'

/** Task tags, the most used first, with how many tasks have each. */
export async function searchTaskTags(text: string): Promise<TagOption[] | null> {
  const { data } = await createClient()
    .from('tags')
    .select('id, name, task_count')
    .ilike('name', `%${text}%`)
    .order('task_count', { ascending: false })
    .limit(8)
  return data ? data.map((t: { id: string; name: string; task_count: number }) => ({ id: t.id, name: t.name, count: t.task_count })) : null
}

/** The signed-in user's vocab tags (RLS), alphabetically. */
export async function searchVocabTags(text: string): Promise<TagOption[] | null> {
  const { data } = await createClient()
    .from('vocab_tags')
    .select('id, name')
    .ilike('name', `%${text}%`)
    .order('name', { ascending: true })
    .limit(8)
  return data as TagOption[] | null
}
