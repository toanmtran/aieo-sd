// The system prompts for AI feedback and chat. They are the product's own
// know-how, so they aren't in the repository: they live in the ai_prompts
// table (migration 069), which only the service role can read, and are
// loaded here, on the server only. The owner edits them from a private
// copy (SETUP.md, "AI prompts").
import { createServiceRoleClient } from '@/lib/supabase/server'

export const PROMPT_KEYS = [
  'task1_chart_review', 'task1_chart_refine',
  'task1_diagram_review', 'task1_diagram_refine',
  'task2_review', 'task2_refine', 'task2_format',
  'chat_system', 'chat_summary',
] as const
export type PromptKey = typeof PROMPT_KEYS[number]

// Prompts are kept this long, so an edit in the table applies within it.
const KEEP_MS = 5 * 60_000
let kept: { at: number; prompts: Map<string, string> } | null = null

export class PromptsMissingError extends Error {
  constructor(public missing: string[]) {
    super(`AI prompts missing from the ai_prompts table: ${missing.join(', ')}`)
    this.name = 'PromptsMissingError'
  }
}

/** These prompts' text. Throws PromptsMissingError if any isn't in the
 *  table (nothing is kept then, so adding it applies at once). */
export async function loadPrompts<K extends PromptKey>(keys: readonly K[]): Promise<Record<K, string>> {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    const { data, error } = await createServiceRoleClient().from('ai_prompts').select('key, body')
    if (error) throw new Error(`Could not read the AI prompts: ${error.message}`)
    kept = { at: Date.now(), prompts: new Map((data ?? []).map((r: { key: string; body: string }) => [r.key, r.body])) }
  }
  const prompts = kept.prompts
  const missing = keys.filter((k) => !prompts.get(k)?.trim())
  if (missing.length > 0) {
    kept = null
    throw new PromptsMissingError(missing)
  }
  return Object.fromEntries(keys.map((k) => [k, prompts.get(k)!])) as Record<K, string>
}
