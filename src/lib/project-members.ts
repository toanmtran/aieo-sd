// Who is in a workspace: reading its members, adding and removing
// contributors. Used by the workspace page and the dashboard.
import type { User } from '@supabase/supabase-js'
import type { Profile } from '@/types/database'
import { createClient } from '@/lib/supabase/client'

// Workspaces hold the owner and up to two contributors.
export const MAX_MEMBERS = 3

export interface ProjectMember {
  user_id: string
  role: 'owner' | 'contributor'
  display_name: string
  email: string
  avatar_url: string
}

/** Rows from the get_project_members RPC. */
export function toMembers(rows: unknown): ProjectMember[] {
  return ((rows || []) as any[]).map(m => ({
    user_id: m.user_id,
    role: m.role as ProjectMember['role'],
    display_name: m.display_name || '',
    email: m.email || '',
    avatar_url: m.avatar_url || '',
  }))
}

/** The signed-in user as a member, for when RLS or a race leaves them out
 *  of the list. */
export function selfAsMember(user: User, profile: Profile | null, role: ProjectMember['role']): ProjectMember {
  return {
    user_id: user.id,
    role,
    display_name: profile?.display_name || user.user_metadata?.full_name || user.email || '',
    email: profile?.email || user.email || '',
    avatar_url: profile?.avatar_url || user.user_metadata?.avatar_url || '',
  }
}

/** A workspace's members, from get_project_members. If the RPC fails, from
 *  project_contributors instead, without emails (profiles doesn't expose
 *  them, migration 061). */
export async function fetchProjectMembers(projectId: string): Promise<ProjectMember[]> {
  const supabase = createClient()
  const { data, error } = await supabase.rpc('get_project_members', { proj_id: projectId })
  if (!error && data) return toMembers(data)
  const { data: contribs } = await supabase
    .from('project_contributors')
    .select('user_id, role, profiles(display_name, avatar_url)')
    .eq('project_id', projectId)
  return (contribs || []).map((c: any) => ({
    user_id: c.user_id,
    role: c.role as ProjectMember['role'],
    display_name: c.profiles?.display_name || '',
    email: '',
    avatar_url: c.profiles?.avatar_url || '',
  }))
}

/** The owner as a member, read from the workspace and their profile: for a
 *  contributor whose member list came back without them. */
export async function fetchOwnerAsMember(projectId: string): Promise<ProjectMember | null> {
  const supabase = createClient()
  const { data: proj } = await supabase.from('projects').select('creator_id').eq('id', projectId).single()
  if (!proj?.creator_id) return null
  const { data: owner } = await supabase
    .from('profiles')
    .select('display_name, avatar_url')
    .eq('id', proj.creator_id)
    .single()
  return {
    user_id: proj.creator_id, role: 'owner',
    display_name: owner?.display_name || '', email: '', avatar_url: owner?.avatar_url || '',
  }
}

/** Adds contributors one by one; someone already in the workspace (23505)
 *  isn't an error. False if any insert failed. */
export async function addContributors(projectId: string, userIds: string[]): Promise<boolean> {
  const supabase = createClient()
  for (const userId of userIds) {
    const { error } = await supabase
      .from('project_contributors')
      .insert({ project_id: projectId, user_id: userId, role: 'contributor' })
    if (error && error.code !== '23505') return false
  }
  return true
}

export async function removeContributor(projectId: string, userId: string): Promise<void> {
  await createClient().from('project_contributors').delete().eq('project_id', projectId).eq('user_id', userId)
}
