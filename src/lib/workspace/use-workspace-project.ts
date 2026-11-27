'use client'

import { useCallback, useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { fetchProjectMembers, selfAsMember, toMembers, type ProjectMember } from '@/lib/project-members'
import type { Profile, Project, QuestionSnapshot, Task } from '@/types/database'

export interface NewerQuestion {
  id: string
  version_number: number
  task_short_id: string
}

/** The question a workspace shows: the snapshot taken when it was made (or
 *  last updated), so later edits to the task don't change it under the
 *  writer. */
function snapshotTask(sourceTaskId: string | null, snap: QuestionSnapshot): Task {
  return {
    id: sourceTaskId ?? '',
    short_id: snap.task_short_id,
    creator_id: null,
    type: snap.type,
    prompt: snap.prompt,
    diagram_code: snap.diagram_code,
    diagram_image_url: snap.diagram_image_url,
    visibility: 'public',
    is_system: false,
    like_count: 0,
    workspace_count: 0,
    created_at: '',
    updated_at: '',
  }
}

// The workspace's own record, read before (and without) the lock: the
// project, the question it shows, its members and the signed-in user's
// place among them, and whether the task has a newer version of the
// question (which the owner can switch to).
export function useWorkspaceProject(projectId: string | null, user: User | null, profile: Profile | null, authLoading: boolean) {
  const [project, setProject] = useState<Project | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [isContributor, setIsContributor] = useState(false)
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [latestVersion, setLatestVersion] = useState<NewerQuestion | null>(null)
  const [loading, setLoading] = useState(true)
  const [accessDenied, setAccessDenied] = useState(false)
  const [workspaceDeleted, setWorkspaceDeleted] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retryLoad = useCallback(() => setAttempt(value => value + 1), [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!projectId) return
      if (authLoading) return
      setLoading(true)
      setAccessDenied(false)
      setWorkspaceDeleted(false)
      setLoadError(null)
      if (!user) { setAccessDenied(true); setLoading(false); return }
      const supabase = createClient()

      // Ensure Supabase client has its JWT hydrated before any DB call.
      // Without this, auth.uid() may be null server-side on a fresh page load,
      // causing RLS to filter out all rows and RPC calls to fail.
      await supabase.auth.getSession()

      // The project, its member list and a direct contributor check all need
      // only the workspace id, so they go out together: one round trip
      // before the lock rather than two.
      //  - Not tasks(*): that would also ship the task's embedding and search
      //    vector, which the workspace never uses.
      //  - The projects SELECT RLS already gates access (only creator +
      //    contributors can read the row), so an empty member list for a
      //    logged-in user is a JWT hydration race, NOT a real access denial.
      const [{ data: proj, error }, { data: membersData }, { data: contribRow, error: membershipError }] = await Promise.all([
        supabase
          .from('projects')
          .select('*, source_task:tasks(id, short_id, creator_id, type, prompt, diagram_code, diagram_image_url, visibility, is_system, like_count, workspace_count, created_at, updated_at)')
          .eq('id', projectId)
          .single(),
        supabase.rpc('get_project_members', { proj_id: projectId }),
        supabase
          .from('project_contributors')
          .select('user_id')
          .eq('project_id', projectId)
          .eq('user_id', user.id)
          .maybeSingle(),
      ])
      if (cancelled) return
      if (membershipError || (error && error.code !== 'PGRST116')) throw new Error('Workspace read failed')
      if (!proj) {
        const { data: exists, error: existenceError } = await supabase.rpc('check_project_exists', { proj_id: projectId })
        if (cancelled) return
        if (existenceError) throw new Error('Workspace read failed')
        if (exists === false) { setWorkspaceDeleted(true); setLoading(false); return }
        setAccessDenied(true); setLoading(false); return
      }

      const ownerIsMe = proj.creator_id === user.id

      // Whether a newer version of the question exists only adds a banner,
      // so it doesn't hold up the workspace.
      if (proj.source_task_id && proj.question_version_id) {
        supabase
          .from('task_versions')
          .select('id, version_number, task:tasks!task_id(short_id)')
          .eq('task_id', proj.source_task_id)
          .order('version_number', { ascending: false })
          .limit(1)
          .single()
          .then(({ data: latestVer }) => {
            if (!cancelled && latestVer && latestVer.id !== proj.question_version_id) {
              setLatestVersion({
                id: latestVer.id,
                version_number: latestVer.version_number,
                task_short_id: (latestVer.task as any)?.short_id ?? '',
              })
            }
          })
      }

      setProject(proj)
      // Workspaces made before snapshots existed show the live task.
      setTask(proj.question_snapshot
        ? snapshotTask(proj.source_task_id, proj.question_snapshot as QuestionSnapshot)
        : proj.source_task as Task)
      setIsOwner(ownerIsMe)

      // The owner (this user) is always in the list.
      const memberList = toMembers(membersData)
      if (ownerIsMe && !memberList.find(m => m.user_id === user.id)) {
        memberList.unshift(selfAsMember(user, profile, 'owner'))
      }

      // Verify contributor status with a direct query so admin-observer mode
      // never false-fires for admins who are actually workspace contributors.
      // The get_project_members RPC can return empty in rare JWT-hydration
      // races; this independent read is the source of truth for "am I a
      // member of this workspace?".
      const contribIsMe = !ownerIsMe && !!contribRow
      if (contribIsMe && !memberList.find(m => m.user_id === user.id)) {
        memberList.push(selfAsMember(user, profile, 'contributor'))
      }
      setIsContributor(contribIsMe)
      setMembers(memberList)

      setLoading(false)
    }
    load().catch(() => {
      if (!cancelled) { setLoadError('Could not connect to your workspace. Please try again.'); setLoading(false) }
    })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, authLoading, user?.id, attempt])

  const refreshMembers = useCallback(async () => {
    if (!project) return
    const memberList = await fetchProjectMembers(project.id)
    if (isOwner && user && !memberList.find(m => m.user_id === user.id)) {
      memberList.unshift(selfAsMember(user, profile, 'owner'))
    }
    setMembers(memberList)
  }, [project, isOwner, user, profile])

  /** Switches the workspace's question to the newer version. True once
   *  done; false if it couldn't be read or saved. */
  const updateQuestion = useCallback(async (): Promise<boolean> => {
    if (!latestVersion || !project) return false
    let snapshot: QuestionSnapshot
    try {
      const response = await fetch(`/api/projects/${project.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_version_id: latestVersion.id }),
      })
      if (!response.ok) return false
      const saved = await response.json() as Project
      if (!saved.question_snapshot) return false
      snapshot = saved.question_snapshot
    } catch { return false }

    setTask(snapshotTask(project.source_task_id, snapshot))
    setProject(prev => prev ? { ...prev, question_version_id: latestVersion.id, question_snapshot: snapshot } : prev)
    setLatestVersion(null)
    return true
  }, [project, latestVersion])

  return {
    project, task, isOwner, isContributor, members, refreshMembers,
    latestVersion, updateQuestion, loading, accessDenied, workspaceDeleted, loadError, retryLoad,
  }
}
