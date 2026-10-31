import { createClient } from '@/lib/supabase/client'
import { acknowledged } from '@/lib/mutations'

/** Delete a workspace and, optionally, the owner's vocabulary together. */
export async function deleteWorkspace(projectId: string, alsoDeleteVocab: boolean): Promise<boolean> {
  return !!await acknowledged(createClient().rpc('delete_workspace', {
    p_project_id: projectId, p_delete_vocab: alsoDeleteVocab,
  }))
}
