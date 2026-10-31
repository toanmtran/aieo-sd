'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/components/auth/AuthProvider'
import { useToast } from '@/components/ui/Toast'
import Loading from '@/components/ui/Loading'
import SignInButton from '@/components/auth/SignInButton'
import { DiagramRenderer, SystemChartFrame } from '@/components/task/TaskPreview'
import TaskEditorDialog, { type TaskDraft } from '@/components/task/TaskEditorDialog'
import PeopleStack from '@/components/task/PeopleStack'
import { MyRequests, OwnerRequests, type OwnerTab } from '@/components/task/TaskRequests'
import { ConfirmModal } from '@/components/ui/Modal'
import type { Task, TaskContribution, TaskVersion, Profile } from '@/types/database'
import { getTagKind, tagKindChipClass } from '@/lib/tag-kinds'
import { SYSTEM_CHARTS } from '@/lib/system-charts'
import {
  deleteTask, fetchLiked, fetchRequests, fetchTask, fetchVersions as readVersions, reviewRequest, revertTask,
  sendUpdateRequest, setLiked as saveLiked, startWorkspace, updateTask,
} from '@/lib/tasks'

const CHART_MAX_WIDTH = 700

export default function TaskPage() {
  const params = useParams()
  const router = useRouter()
  const requestParam = useSearchParams().get('request')
  const { user, profile } = useAuth()
  const { toast } = useToast()
  const supabase = createClient()

  // Task state
  const [task, setTask] = useState<Task | null>(null)
  const [loading, setLoading] = useState(true)
  const [tags, setTags] = useState<{ id: string; name: string }[]>([])
  const [acceptedContributors, setAcceptedContributors] = useState<Profile[]>([])
  const [liked, setLiked] = useState(false)
  const [likeCount, setLikeCount] = useState(0)
  const [likeLoading, setLikeLoading] = useState(false)
  const [starting, setStarting] = useState(false)

  // Ownership — admins are treated as owners so they can edit, delete,
  // revert, and review contributions on any task as if it were their own.
  const isOwner = !!(user && task && (task.creator_id === user.id || profile?.is_admin))

  // The editor dialog: the owner edits, anyone else proposes an update.
  const [editor, setEditor] = useState<'edit' | 'request' | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  // Owner section tabs
  const [ownerTab, setOwnerTab] = useState<OwnerTab>('pending')

  // Contributions & versions
  const [contributions, setContributions] = useState<TaskContribution[]>([])
  const [versions, setVersions] = useState<TaskVersion[]>([])
  const [contribsLoading, setContribsLoading] = useState(false)
  // Set once this user's requests have loaded, so the "Propose an update"
  // button doesn't flash before a pending request replaces it.
  const [contribsReady, setContribsReady] = useState(false)
  const [versionsLoading, setVersionsLoading] = useState(false)

  // Expandable items
  const [expandedContrib, setExpandedContrib] = useState<string | null>(null)
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null)

  // Confirm modals
  const [confirmDecline, setConfirmDecline] = useState<{ id: string; name: string } | null>(null)
  const [confirmAccept, setConfirmAccept] = useState<{ id: string; name: string } | null>(null)
  const [confirmRevert, setConfirmRevert] = useState<{ id: string; versionNumber: number } | null>(null)

  // Action in-flight
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [revertingId, setRevertingId] = useState<string | null>(null)

  // Effects below key on these ids rather than on the user and task objects:
  // auth announces the same user again on load and whenever the tab regains
  // focus, and each announcement used to refetch the whole page.
  const userId = user?.id
  const isAdmin = !!profile?.is_admin
  const taskId = task?.id

  // ── Fetch task ──────────────────────────────────────────────────────────────
  // The creator and tags come embedded in the task query, with accepted
  // contributors alongside it: two parallel requests instead of seven in a
  // row. Contributors stay a separate query so a permission problem on
  // task_contributions can't fail the whole page. Neither waits for sign-in;
  // the Supabase client attaches the session to each request itself.
  // Re-run whenever the task changes under the page (an accepted request, a
  // revert); only the first load treats a failure as "task not found".
  const loadTask = useCallback(async (firstLoad = false) => {
    const found = await fetchTask(params.id as string)
    if (!found) {
      if (firstLoad) {
        toast('Task not found', 'error')
        router.push('/')
      }
      return
    }
    setAcceptedContributors(found.contributors)
    setTags(found.tags)
    setTask(found.task)
    setLikeCount(found.task.like_count || 0)
    setLoading(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id])

  useEffect(() => {
    if (params.id) loadTask(true)
  }, [params.id, loadTask])

  useEffect(() => {
    if (!params.id || !userId) { setLiked(false); return }
    let cancelled = false
    fetchLiked(params.id as string, userId).then(liked => { if (!cancelled) setLiked(liked) })
    return () => { cancelled = true }
  }, [params.id, userId])

  // ── Fetch contributions (once task + user loaded) ───────────────────────────
  const fetchContributions = useCallback(async () => {
    if (!task || !user) return
    setContribsLoading(true)
    const ownerFetch = task.creator_id === user.id || !!profile?.is_admin
    const data = await fetchRequests(task.id, ownerFetch ? undefined : user.id)
    if (data) setContributions(data)
    setContribsLoading(false)
    setContribsReady(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task, user, profile])

  // ── Fetch versions (any authenticated user, for diff base resolution) ────────
  const fetchVersions = useCallback(async () => {
    if (!task || !user) return
    setVersionsLoading(true)
    setVersions(await readVersions(task, tags))
    setVersionsLoading(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task, user, tags])

  useEffect(() => {
    if (taskId && userId) fetchContributions()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, userId, isAdmin])

  useEffect(() => {
    if (taskId && userId) fetchVersions()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, userId])

  // ── After a request changes ─────────────────────────────────────────────────
  // Re-read the requests, and when one was accepted also the task (with its
  // tags and contributors) and its versions. Changes arriving together, like
  // this page's own accept and the live echo of it, make one refresh.
  const refreshFns = useRef({ fetchContributions, fetchVersions, loadTask })
  refreshFns.current = { fetchContributions, fetchVersions, loadTask }
  const pendingRefresh = useRef<{ timer: ReturnType<typeof setTimeout> | null; task: boolean }>({ timer: null, task: false })
  const refreshAfterRequestChange = useCallback((taskChanged: boolean) => {
    const pending = pendingRefresh.current
    pending.task = pending.task || taskChanged
    if (pending.timer) clearTimeout(pending.timer)
    pending.timer = setTimeout(() => {
      const withTask = pending.task
      pending.timer = null
      pending.task = false
      const { fetchContributions, fetchVersions, loadTask } = refreshFns.current
      fetchContributions()
      if (withTask) { loadTask(); fetchVersions() }
    }, 250)
  }, [])
  useEffect(() => () => {
    if (pendingRefresh.current.timer) clearTimeout(pendingRefresh.current.timer)
  }, [])

  // ── Live updates ────────────────────────────────────────────────────────────
  // Requests change in other people's browsers: the owner accepts or declines
  // one, someone sends one. Realtime reports those for this task (migration
  // 062), limited by row-level security to the requests this user may read:
  // all of them for the owner, their own for a proposer. Signed-in viewers
  // only; a signed-out reader doesn't need a live connection.
  useEffect(() => {
    if (!taskId || !userId) return
    const channel = supabase
      .channel(`task-requests-${taskId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_contributions', filter: `task_id=eq.${taskId}` },
        (payload: any) => {
          // Telling the proposer what became of their request is the
          // notification's job (migration 063); this keeps the page current.
          refreshAfterRequestChange(payload.new?.status === 'accepted')
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, userId])


  // ── Actions ─────────────────────────────────────────────────────────────────
  const toggleLike = async () => {
    if (!user) { toast('Sign in to like tasks', 'error'); return }
    setLikeLoading(true)
    const next = !liked
    if (await saveLiked(task!.id, user.id, next)) {
      setLiked(next)
      setLikeCount(c => next ? c + 1 : Math.max(0, c - 1))
    } else {
      toast(next ? 'Failed to like task' : 'Failed to unlike task', 'error')
    }
    setLikeLoading(false)
  }

  const handleStartWriting = async () => {
    if (!user) return
    setStarting(true)
    const { data: project } = await startWorkspace(task!.id)
    if (!project) { toast('Failed to create workspace', 'error'); setStarting(false); return }
    router.push(`/write/${project.id}`)
  }

  const buildDraft = (): TaskDraft => ({
    type: task?.type || 'task2',
    visibility: task?.visibility || 'public',
    prompt: task?.prompt || '',
    diagramImageUrl: task?.diagram_image_url || '',
    diagramCode: task?.diagram_code || '',
    tags: tags.map(t => ({ id: t.id, name: t.name })),
  })

  // Both resolve to an error for the dialog to show, or null once done.
  const handleEdit = async (data: TaskDraft): Promise<string | null> => {
    const { data: updated, error } = await updateTask(task!.id, data)
    if (error !== null) return error
    setTask(updated)
    setTags(data.tags.map((t, i) => ({ id: t.id || String(i), name: t.name })))
    fetchVersions()
    setEditor(null)
    toast('Task updated')
    return null
  }

  const handleDeleteTask = async () => {
    if (!await deleteTask(task!.id)) { toast('Could not delete this task. Please try again.', 'error'); return }
    router.push('/dashboard')
  }

  const handleSendRequest = async (data: TaskDraft): Promise<string | null> => {
    const { data: sent, error } = await sendUpdateRequest(task!.id, data)
    if (error !== null) return error
    setEditor(null)
    toast('Update request sent — the owner will review it')
    await fetchContributions()
    if (sent?.id) showMyRequest(sent.id)
    return null
  }

  // Open one of this user's requests in "My update requests" and bring it
  // into view.
  const showMyRequest = (id: string) => {
    setExpandedContrib(id)
    requestAnimationFrame(() =>
      document.getElementById('my-update-requests')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // ── Opened from a notification (?request=<id>) ──────────────────────────────
  // Show that request: to the owner, open it under Pending Requests, or once
  // accepted, the version it made; to the proposer, open it under My Update
  // Requests. It's outlined for a moment so the eye finds it.
  const [linkedRequest, setLinkedRequest] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  useEffect(() => { setLinkedRequest(requestParam) }, [requestParam])
  useEffect(() => {
    const id = linkedRequest
    if (!id || !task || !contribsReady || (isOwner && versions.length === 0)) return
    setLinkedRequest(null)
    const request = contributions.find(c => c.id === id)
    const reveal = (elementId: string, highlight: string) => {
      setHighlighted(highlight)
      setTimeout(() => setHighlighted(h => (h === highlight ? null : h)), 2500)
      requestAnimationFrame(() => requestAnimationFrame(() =>
        document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })))
    }
    if (!isOwner) {
      if (request) { setExpandedContrib(id); reveal(`request-${id}`, id) }
      return
    }
    const version = versions.find(v => v.contribution_id === id)
    if (request?.status === 'pending' || !version) {
      setOwnerTab('pending')
      if (request?.status === 'pending') { setExpandedContrib(id); reveal(`request-${id}`, id) }
      else reveal('owner-requests', '')
    } else {
      setOwnerTab('history')
      setExpandedVersion(version.id)
      reveal(`version-${version.id}`, version.id)
    }
  }, [linkedRequest, task, contribsReady, contributions, versions, isOwner])

  const handleReview = async (contribId: string, action: 'accept' | 'decline') => {
    setReviewingId(contribId)
    const { error } = await reviewRequest(task!.id, contribId, action)
    if (error !== null) {
      toast(error, 'error')
    } else {
      toast(action === 'accept' ? 'Request accepted — the task is updated' : 'Request declined')
      refreshAfterRequestChange(action === 'accept')
    }
    setReviewingId(null)
  }

  const handleRevert = async (versionId: string) => {
    setRevertingId(versionId)
    const { error } = await revertTask(task!.id, versionId)
    if (error !== null) {
      toast(error, 'error')
    } else {
      toast('Reverted to that version')
      fetchVersions()
      await loadTask() // with its tags, which a revert can change too
    }
    setRevertingId(null)
    setConfirmRevert(null)
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loading /></div>
  if (!task) return null

  const systemChart = SYSTEM_CHARTS[task.id]
  const pendingContribs = contributions.filter(c => c.status === 'pending')
  const myContributions = isOwner ? [] : contributions
  const myPending = myContributions.find(c => c.status === 'pending')

  return (
    <>
      {/* Confirm modals */}
      {deleteConfirmOpen && (
        <ConfirmModal
          open
          title="Delete this task?"
          message="This will permanently delete the task and all associated writing projects. This cannot be undone."
          danger
          onConfirm={handleDeleteTask}
          onClose={() => setDeleteConfirmOpen(false)}
        />
      )}
      {confirmDecline && (
        <ConfirmModal
          open
          title="Decline this request?"
          message="The contributor will be notified that their request was declined."
          confirmText="Decline"
          danger
          onConfirm={() => { handleReview(confirmDecline.id, 'decline'); setConfirmDecline(null) }}
          onClose={() => setConfirmDecline(null)}
        />
      )}
      {confirmAccept && (
        <ConfirmModal
          open
          title="Accept this request?"
          message="This will update the task with the contributor's version and create a new checkpoint in version history."
          confirmText="Accept"
          onConfirm={() => { handleReview(confirmAccept.id, 'accept'); setConfirmAccept(null) }}
          onClose={() => setConfirmAccept(null)}
        />
      )}
      {confirmRevert && (
        <ConfirmModal
          open
          title={`Revert to version ${confirmRevert.versionNumber}?`}
          message="This will update the task to that version and create a new checkpoint in history."
          confirmText="Revert"
          onConfirm={() => handleRevert(confirmRevert.id)}
          onClose={() => setConfirmRevert(null)}
        />
      )}
      {editor && (
        <TaskEditorDialog
          mode={editor}
          shortId={task.short_id}
          initial={buildDraft()}
          onSubmit={editor === 'edit' ? handleEdit : handleSendRequest}
          onClose={() => setEditor(null)}
        />
      )}

      <div className="page-container pt-8 pb-20 max-w-3xl mx-auto">
        <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) both' }}>

          {/* ── Header ── */}
          <div className="flex items-center gap-2.5 mb-6 flex-wrap">
            <button
              onClick={() => router.back()}
              className="w-10 h-10 flex items-center justify-center border-2 border-black bg-white shadow-nb-sm hover:bg-bright-yellow active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all shrink-0"
              aria-label="Go back"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
              </svg>
            </button>
            <span className={`badge ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>{task.type === 'task1' ? 'Task 1' : 'Task 2'}</span>
            <span className="text-sm font-bold text-dim font-mono">{task.short_id}</span>
            {task.visibility === 'private' && <span className="badge badge-dim">Private</span>}
            <div className="ml-auto flex items-center gap-2 shrink-0">
              {(task.workspace_count || 0) > 0 && (
                <span className="flex items-center gap-1.5 px-3 py-2 rounded-lg border-2 border-black bg-white text-black" title="Workspaces created from this task">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                  <span className="text-sm font-extrabold">{task.workspace_count}</span>
                </span>
              )}
              <button onClick={toggleLike} disabled={likeLoading || !user}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border-2 border-black transition-colors ${liked ? 'bg-red text-white' : 'bg-white text-black hover:bg-bright-yellow'} ${!user ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill={liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
                <span className="text-sm font-extrabold">{likeCount}</span>
              </button>
            </div>
          </div>

          {/* ── Prompt ── */}
          <div className="prompt-block mb-8" style={{ fontSize: '18px', padding: '22px 26px', lineHeight: '1.75' }}>
            <span className="prompt-label">{task.type === 'task1' ? 'Task 1' : 'Task 2'}</span>
            {task.prompt}
          </div>

          {/* ── Diagram (system tasks via iframe; custom tasks via image or code) ── */}
          {systemChart && (
            <div style={{ maxWidth: CHART_MAX_WIDTH, margin: '0 auto 2rem' }}>
              <SystemChartFrame src={systemChart.src} height={systemChart.height} />
            </div>
          )}
          {!systemChart && task.type === 'task1' && task.diagram_image_url && (
            <div className="mb-8">
              <img src={task.diagram_image_url} alt="Diagram" className="w-full rounded-xl border-2 border-black" loading="lazy" />
            </div>
          )}
          {!systemChart && task.type === 'task1' && !task.diagram_image_url && task.diagram_code && (
            <div style={{ maxWidth: CHART_MAX_WIDTH, margin: '0 auto 2rem' }}>
              <DiagramRenderer code={task.diagram_code} />
            </div>
          )}

          {/* ── Edit (owner) / propose an update (everyone else signed in) ── */}
          {user && !task.is_system && isOwner && (
            <div className="flex justify-end gap-2 mb-6">
              <button onClick={() => setEditor('edit')} className="btn-secondary text-sm">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                </svg>
                Edit task
              </button>
              <button onClick={() => setDeleteConfirmOpen(true)} className="btn-danger text-sm">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                </svg>
                Remove Task
              </button>
            </div>
          )}
          {/* One request at a time per task: while one is pending, say so
              instead of offering a form the server would refuse. */}
          {user && !task.is_system && !isOwner && contribsReady && (
            myPending ? (
              <div className="flex items-center gap-3 flex-wrap mb-6 px-4 py-3 border-2 border-black rounded-xl bg-white shadow-nb-sm">
                <span className="text-sm px-2.5 py-0.5 rounded-md border-2 border-black font-extrabold bg-golden-yellow text-black">Pending</span>
                <p className="flex-1 min-w-[12rem] text-sm font-semibold text-black">
                  Your update request is waiting for the owner&rsquo;s review. You can propose another once it&rsquo;s been reviewed.
                </p>
                <button onClick={() => showMyRequest(myPending.id)} className="btn-ghost text-sm py-2 px-4">
                  View request
                </button>
              </div>
            ) : (
              <div className="flex justify-end mb-6">
                <button onClick={() => setEditor('request')} className="btn-secondary text-sm">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                  </svg>
                  Propose an update
                </button>
              </div>
            )
          )}

          {/* ── Start Writing CTA ── */}
          <div className="text-center mt-12">
            {user ? (
              <button onClick={handleStartWriting} disabled={starting} className="btn-primary text-lg px-10 py-4">
                {starting
                  ? <span className="flex items-center gap-2"><div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin"/>Creating…</span>
                  : <span className="flex items-center gap-2"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>Start Writing</span>}
              </button>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <p className="text-base font-medium text-dark-gray">Sign in to start practicing</p>
                <SignInButton nextPath={`/task/${task.id}`} />
              </div>
            )}
          </div>

          {/* ── Tags ── */}
          {tags.length > 0 && (
            <div className="mt-10 flex flex-wrap gap-2">
              {tags.map(tag => (
                <span
                  key={tag.id}
                  className={`inline-flex items-center px-3 py-1 rounded-md border-2 text-sm font-bold ${tagKindChipClass(getTagKind(tag.name))}`}
                >
                  {tag.name}
                </span>
              ))}
            </div>
          )}

          {/* ── People stack (creator + accepted contributors) ── */}
          {(task.creator || acceptedContributors.length > 0) && (
            <div className="mt-10 flex items-center" style={{ paddingLeft: 2 }}>
              <PeopleStack creator={task.creator} contributors={acceptedContributors} />
            </div>
          )}
          {task.is_system && (
            <div className="mt-4 flex items-center gap-2 text-sm font-medium text-black">
              <div className="w-5 h-5 border border-black bg-off-white flex items-center justify-center"><span className="text-[11px] font-medium text-black">A</span></div>
              System task by Aieo
            </div>
          )}

          {isOwner && !task.is_system && (
            <OwnerRequests
              tab={ownerTab}
              onTab={setOwnerTab}
              pending={pendingContribs}
              versions={versions}
              pendingLoading={contribsLoading}
              versionsLoading={versionsLoading}
              highlighted={highlighted}
              openRequest={expandedContrib}
              onOpenRequest={setExpandedContrib}
              openVersion={expandedVersion}
              onOpenVersion={setExpandedVersion}
              reviewingId={reviewingId}
              revertingId={revertingId}
              onAccept={c => setConfirmAccept({ id: c.id, name: c.contributor?.display_name || '' })}
              onDecline={c => setConfirmDecline({ id: c.id, name: c.contributor?.display_name || '' })}
              onRevert={v => setConfirmRevert({ id: v.id, versionNumber: v.version_number })}
            />
          )}

          {!isOwner && user && myContributions.length > 0 && (
            <MyRequests
              requests={myContributions}
              versions={versions}
              highlighted={highlighted}
              openRequest={expandedContrib}
              onOpenRequest={setExpandedContrib}
            />
          )}

        </div>
      </div>
    </>
  )
}
