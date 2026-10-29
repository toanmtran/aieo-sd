'use client'

import type { WritingBox, PlanningBox, VocabItem } from '@/types/database'
import VocabModal from '@/components/workspace/VocabModal'
import ChatPanel, { type ChatPanelHandle, type ChatPanelState } from '@/components/workspace/ChatPanel'
import { buildChatBaseContext } from '@/lib/chat/base-context'
import type { VocabTagValue } from '@/components/ui/VocabTagInput'
import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/components/auth/AuthProvider'
import { ConfirmModal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { useIsSubscribed } from '@/lib/use-subscription'
import Loading from '@/components/ui/Loading'
import AccessDenied, { SignInRequired, WorkspaceDeleted } from '@/components/ui/AccessDenied'
import { acceptChange, rejectChange, reconstructChanges, reanchorComment, extractAnchorContext } from '@/lib/workspace/tracked-changes'
import type { TrackedChange, TrackedChangeAuthor } from '@/lib/workspace/tracked-changes'
import { useWorkspaceLock } from '@/lib/workspace/lock'
import { useAiPreferences } from '@/lib/workspace/ai-preferences'
import { useSplitPane } from '@/lib/workspace/split-pane'
import { useIsMobile } from '@/lib/use-is-mobile'
import { useCreditBalance } from '@/lib/use-credit-balance'
import WorkspaceTimer from '@/components/workspace/WorkspaceTimer'
import PaneTab from '@/components/workspace/PaneTab'
import TaskPanel from '@/components/workspace/TaskPanel'
import VocabPanel from '@/components/workspace/VocabPanel'
import CommentTrayPanel from '@/components/workspace/CommentTrayPanel'
import { useWorkspacePresence } from '@/lib/workspace/presence'
import { useWorkspaceProject } from '@/lib/workspace/use-workspace-project'
import { useWorkspaceSync } from '@/lib/workspace/use-workspace-sync'
import { groupRemarks, readBoxExtras, readBoxes, toLocalComments, withPlanBox } from '@/lib/workspace/content'
import { useSaveOnLeave } from '@/lib/workspace/save-on-leave'
import { dateFormat } from '@/lib/time'
import type { LocalComment, TrayOrderedItem, TrayState, BoxRemark, OpenedContent } from '@/components/workspace/types'
import { clockStamp } from '@/lib/time'
import PlanBox, { MAX_PLAN_BOXES } from '@/components/workspace/PlanBox'
import ContributorModal from '@/components/workspace/ContributorModal'
import { deleteVocabItem, fetchWorkspaceVocab, saveVocabItem, setVocabEnabled } from '@/lib/vocab'
import EditorBox from '@/components/workspace/EditorBox'

// ─── Constants ────────────────────────────────────────────────────────────────
const MAX_BOXES = 30

// ─── Main page ────────────────────────────────────────────────────────────────
export default function WritingWorkspacePage() {
  const params = useParams()
  const { user, profile, loading: authLoading } = useAuth()
  const supabase = createClient()

  const projectId = typeof params.projectId === 'string' ? params.projectId : null
  const {
    project, task, isOwner, isContributor, members, refreshMembers,
    latestVersion, updateQuestion, loading, accessDenied, workspaceDeleted,
  } = useWorkspaceProject(projectId, user, profile, authLoading)
  const isSubscribed = useIsSubscribed(user?.id)
  const [creditsBalance, setCreditsBalance] = useCreditBalance(user?.id, isSubscribed)
  const {
    highThinking: aiHighThinking, includePrompt: aiIncludePrompt, provider: aiProvider,
    setHighThinking: updateAiHighThinking, setIncludePrompt: updateAiIncludePrompt, setProvider: updateAiProvider,
  } = useAiPreferences(project?.id)
  const [boxes, setBoxes] = useState<WritingBox[]>([])
  const [planBoxes, setPlanBoxes] = useState<PlanningBox[]>([])
  const [leftTab, setLeftTab] = useState<'write' | 'plan'>('write')
  const [saving, setSaving] = useState(false)
  const [boxModes, setBoxModes] = useState<Record<string, 'editing' | 'suggesting'>>({})
  // Ref mirror of boxModes so closures (e.g. Postgres Changes handler) always see current modes
  const boxModesRef = useRef<Record<string, 'editing' | 'suggesting'>>({})

  const [boxRemarks, setBoxRemarks] = useState<Record<string, BoxRemark[]>>({})
  const boxRemarkDirtyRef = useRef<Set<string>>(new Set())
  // Boxes currently mid-AI-feedback (from the moment the user clicks "Get
  // AI feedback" until the post-result animation finishes). The remark
  // realtime handler suppresses live updates for these boxes so the remark
  // box doesn't flicker into view while the user is still seeing the
  // animation; onAiComplete reconciles the box's remarks against the DB
  // once playback ends.
  const aiBusyBoxesRef = useRef<Set<string>>(new Set())
  // Boxes that may have an AI review still running, as open_workspace found
  // them (null when it wasn't used: then every box looks for itself). A box
  // that starts one is added, so it looks again if it remounts.
  const aiJobBoxesRef = useRef<Set<string> | null>(null)
  const mayHaveAiJob = useCallback((boxId: string) => aiJobBoxesRef.current?.has(boxId) ?? true, [])
  const markAiBoxBusy = useCallback((boxId: string, busy: boolean) => {
    if (busy) {
      aiBusyBoxesRef.current.add(boxId)
      aiJobBoxesRef.current?.add(boxId)
    } else {
      aiBusyBoxesRef.current.delete(boxId)
    }
  }, [])

  const [showContributorModal, setShowContributorModal] = useState(false)
  const [rightTab, setRightTab] = useState<'task' | 'vocab' | 'tray' | 'chat'>('task')
  // Chat panel link-up: a handle to push attached edits in, plus the
  // panel's reported state so we know when to offer "Add to chat".
  const chatPanelRef = useRef<ChatPanelHandle | null>(null)
  const [chatState, setChatState] = useState<ChatPanelState>({
    selectedBoxId: null,
    activeConversationId: null,
  })
  // ── Comment Tray state ───────────────────────────────────────────────────
  // Which writing box was most recently focused/clicked. The tray's dropdown
  // pre-selects to this value and follows it on focus changes (unless the
  // user manually overrides via the dropdown).
  const [lastActiveBoxId, setLastActiveBoxId] = useState<string | null>(null)
  // User-overridden selection from the tray dropdown. When null, the tray
  // follows `lastActiveBoxId`.
  const [trayOverrideBoxId, setTrayOverrideBoxId] = useState<string | null>(null)
  // Currently-focused tray item (highlighted + scrolled into view). Set by
  // clicks on spans inside writing boxes.
  const [trayHighlightId, setTrayHighlightId] = useState<string | null>(null)
  // Counter bumped whenever comments/tracked changes/editor DOM might have
  // changed — triggers recomputation of the ordered list.
  const [trayTick, setTrayTick] = useState(0)
  const bumpTrayTick = useCallback(() => setTrayTick(t => t + 1), [])
  // Last-known document order of comment/tracked-change span ids for each box.
  // Populated whenever the editor DOM is mounted so the Comment Tray can keep
  // showing write-tab reading order after the editor unmounts (Plan tab).
  const trayOrderCacheRef = useRef<Map<string, Map<string, number>>>(new Map())
  // Duplicate-title guard modal
  const [duplicateTitleModal, setDuplicateTitleModal] = useState<{ open: boolean; title: string }>({ open: false, title: '' })
  const [vocabItems, setVocabItems] = useState<VocabItem[]>([])
  const [vocabModal, setVocabModal] = useState<{ phrase: string; blockText: string } | null>(null)
  const [editingVocabItem, setEditingVocabItem] = useState<VocabItem | null>(null)

  // Editor DOM nodes by box id, for handlers that run outside EditorBox.
  const editorRefsMap = useRef<Map<string, HTMLElement>>(new Map())

  // Build the chat "base information" for a writing box from live
  // workspace state — the task prompt, the box's tracked-change markup,
  // its comments and remarks, and the accept/reject word counts. Called by
  // ChatPanel at send time so every message reflects the current box.
  const getChatBaseContext = useCallback((boxId: string) => {
    const editor = editorRefsMap.current.get(boxId) ?? null
    const comments = commentsRef.current
      .filter(c => c.gid === boxId)
      .map(c => ({ quote: c.quote, text: c.text }))
    const remarks = (boxRemarks[boxId] || []).map(r => ({ text: r.text }))
    return buildChatBaseContext({
      taskType: task?.type === 'task1' || task?.type === 'task2' ? task.type : null,
      taskPrompt: task?.prompt || '',
      editor,
      comments,
      remarks,
    })
  }, [task, boxRemarks])

  // ── Admin observer mode ───────────────────────────────────────────────────
  // True iff: signed-in admin, project loaded, and admin is NOT a member of
  // this project. Admin-as-member (owner OR contributor) behaves as a normal
  // user. Membership is checked via the explicit isOwner/isContributor flags
  // set during load — relying on `members.some(...)` was fragile because the
  // get_project_members RPC can return empty in rare races, leaving admin
  // contributors stuck in observer mode.
  const isObserver = !loading
                  && !!profile?.is_admin
                  && !!project
                  && !!user
                  && !isOwner
                  && !isContributor
  // Hold the lock hook dormant until load completes — otherwise we'd briefly
  // try to acquire as the admin (who isn't a member) and log a spurious
  // "Not a member of this project" error. Someone who isn't an admin can't
  // be an observer, so their lock (and with it the workspace's content, see
  // openWorkspace) is asked for alongside the project instead of after it.
  const earlyLock = profile?.is_admin === false && !!user?.id && !!projectId
  const lockReady = earlyLock || (!loading && !!project?.id && !!user?.id)
  const lockProjectId = earlyLock ? projectId : project?.id ?? null

  // Flush pending autosaves when the user leaves (see workspace/save-on-leave.ts).
  const saves = useSaveOnLeave()
  const { toast } = useToast()

  // ── Workspace lock — single-user editing (admin: silent peek only) ────────
  // The first attempt goes through open_workspace (migration 066): it takes
  // the lock and, in the same transaction, reads what must be read under it,
  // which the content load below then uses instead of reading it again.
  const openedRef = useRef<{ projectId: string; content: OpenedContent } | null>(null)
  const openWorkspace = useCallback(async (projectId: string) => {
    const { data, error } = await supabase.rpc('open_workspace', { p_project_id: projectId })
    if (error) {
      // Not there yet (migration 066 not run): take the lock on its own.
      if (error.code === 'PGRST202') return supabase.rpc('acquire_workspace_lock', { p_project_id: projectId })
      return { data: null, error }
    }
    const { lock, ...content } = data as { lock: unknown } & Partial<OpenedContent>
    if (content.boxes) openedRef.current = { projectId, content: content as OpenedContent }
    return { data: lock, error: null }
  }, [supabase])
  const wsLock = useWorkspaceLock(
    supabase,
    lockReady ? lockProjectId : null,
    lockReady ? user!.id : null,
    isObserver,
    saves,
    openWorkspace,
  )

  // Ref mirror of isObserver so mutation useCallback closures can read the
  // current value without forcing every callback to re-create when admin
  // status resolves. Defence-in-depth: even if a stale closure runs,
  // the underlying RLS write policies still reject the call.
  const isObserverRef = useRef(isObserver)
  useEffect(() => { isObserverRef.current = isObserver }, [isObserver])

  // ── Presence — who else has this workspace open ─────────────────────────
  const onlineMembers = useWorkspacePresence(
    supabase,
    lockReady ? lockProjectId : null,
    lockReady
      ? {
          userId: user!.id,
          displayName: profile?.display_name || user!.user_metadata?.full_name || user!.email || '',
          avatarUrl: profile?.avatar_url || user!.user_metadata?.avatar_url || '',
        }
      : null,
    isObserver,
  )

  const { leftWidth, dragging, startDrag, leftPaneRef } = useSplitPane()
  const isMobile = useIsMobile()
  const [mobileTab, setMobileTab] = useState<'write' | 'task'>('write')

  const [confirmModal, setConfirmModal] = useState<{ open: boolean; title: string; message?: string; onConfirm: () => void; danger?: boolean; confirmText?: string }>({ open: false, title: '', onConfirm: () => {} })

  // Switching to a newer version of the question (see useWorkspaceProject)
  const [showQuestionUpdateModal, setShowQuestionUpdateModal] = useState(false)
  const [updatingQuestion, setUpdatingQuestion] = useState(false)

  // Author identity for tracked changes (stamped on spans for persistence)
  const trackedChangeAuthor: TrackedChangeAuthor = useMemo(() => ({
    userId: user?.id ?? '',
    displayName: profile?.display_name || user?.user_metadata?.full_name || user?.email || 'Unknown',
  }), [user?.id, user?.email, user?.user_metadata?.full_name, profile?.display_name])

  // Comments — persisted to the `comments` table, loaded on mount
  const commentsRef = useRef<LocalComment[]>([])
  const commentsLoadedRef = useRef(false)
  // Tracked changes from all boxes — populated by attachTrackedChanges engine
  const trackedChangesRef = useRef<TrackedChange[]>([])
  const [tray, setTray] = useState<TrayState>({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
  const trayRef = useRef(tray)
  useEffect(() => { trayRef.current = tray }, [tray])
  // Synchronous ref: set immediately when a pending comment exists for a gid,
  // before any React state updates. Both Realtime handler and the 500ms interval
  // check this to avoid wiping the cm-hl while the user is writing the comment.
  const pendingCommentGidRef = useRef<string | null>(null)
  // Set to true whenever the tray is opened programmatically so onDocClick
  // (which fires in the same tick) knows NOT to immediately close it.
  const trayJustOpenedRef = useRef(false)

  // Selection popup
  const selPopRef = useRef<HTMLDivElement>(null)
  const selCtxRef = useRef<{ range: Range; quote: string; gid: string; edEl: HTMLElement | null } | null>(null)
  const [selPopPos, setSelPopPos] = useState<{ x: number; y: number } | null>(null)

  // ── Fetch (phase 2): boxes, comments, suggestions, vocab — only after lock acquired ──
  const contentLoadedRef = useRef(false)
  useEffect(() => {
    if (!project || wsLock.status !== 'acquired' || contentLoadedRef.current) return
    contentLoadedRef.current = true

    async function loadContent() {
      const projectId = project!.id
      const opened = openedRef.current?.projectId === projectId ? openedRef.current.content : null
      openedRef.current = null

      // Not read under the lock, so it goes out straight away either way.
      const vocabRead = fetchWorkspaceVocab(projectId)

      const showBoxes = (list: WritingBox[]) => {
        setBoxes(list)
        const modes: Record<string, 'editing' | 'suggesting'> = {}
        list.forEach((b: WritingBox) => { modes[b.id] = b.mode ?? 'editing' })
        setBoxModes(modes)
        boxModesRef.current = modes
        // Default the Comment Tray to the first box (the "original" box)
        setLastActiveBoxId(prev => prev ?? (list[0]?.id ?? null))
      }
      const showComments = (list: LocalComment[]) => {
        if (list.length === 0) return
        commentsRef.current = list
        commentsLoadedRef.current = true
      }

      let plans: PlanningBox[]
      let remarks: Record<string, BoxRemark[]> | null
      if (opened) {
        // Everything arrived together. Comments go first, so each box links
        // its highlights as it mounts.
        aiJobBoxesRef.current = new Set(opened.ai_job_boxes)
        showComments(toLocalComments(opened.comments))
        showBoxes(opened.boxes)
        plans = opened.plans
        remarks = groupRemarks(opened.remarks)
      } else {
        // The rest doesn't wait for the boxes, which render as soon as
        // they're in.
        const extras = readBoxExtras(projectId)
        showBoxes(await readBoxes(projectId))
        const rest = await extras
        showComments(rest.comments)
        plans = rest.plans
        remarks = rest.remarks
      }

      setPlanBoxes(await withPlanBox(projectId, plans))
      if (remarks) setBoxRemarks(remarks)
      setVocabItems(await vocabRead)
    }
    loadContent()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, wsLock.status])

  // ── Clear content when kicked — don't keep box data in client memory ──────
  useEffect(() => {
    if (wsLock.status === 'kicked') {
      setBoxes([])
      setPlanBoxes([])
      setBoxModes({})
      boxModesRef.current = {}
      commentsRef.current = []
      commentsLoadedRef.current = false
      setVocabItems([])
      setBoxRemarks({})
      trackedChangesRef.current = []
      trayOrderCacheRef.current.clear()
      editorRefsMap.current.clear()
      // Allow content to reload if lock is re-acquired later
      contentLoadedRef.current = false
      aiJobBoxesRef.current = null
    }
  }, [wsLock.status])

  // ── Live updates from elsewhere (see workspace/use-workspace-sync.ts) ─────
  // Only the lock holder can write boxes, so for them a box update is their
  // own save echoing back and the DOM already has it. While a box is mid-AI,
  // the AI handler owns the editor DOM and mounts the result itself. An
  // admin observer makes no edits of its own, so it mirrors everything else.
  const mirrorBoxHtml = useCallback((updated: WritingBox) => {
    const edEl = editorRefsMap.current.get(updated.id)
    if (!edEl || !isObserverRef.current || aiBusyBoxesRef.current.has(updated.id)) return
    edEl.innerHTML = updated.content_html
    reconstructChanges(edEl, updated.id, trackedChangesRef.current)
    // Re-anchor comments whose cm-hl spans may have been lost in the HTML update
    for (const c of commentsRef.current) {
      if (c.gid === updated.id && c.quote) {
        const span = reanchorComment(edEl, c.id, c.quote, (c as any).anchorPrefix, (c as any).anchorSuffix)
        if (span) c.hlEl = span
      }
    }
  }, [])
  useWorkspaceSync(supabase, project?.id ?? null, {
    setBoxes,
    setPlanBoxes,
    setBoxRemarks,
    onBoxHtml: mirrorBoxHtml,
    isBoxBusy: (boxId) => aiBusyBoxesRef.current.has(boxId),
    members,
  })

  // ── Save box ──────────────────────────────────────────────────────────────
  // RLS only accepts box writes from the member holding a fresh workspace
  // lock (migration 021), and it rejects a write by matching zero rows, not
  // by raising an error. The lock goes stale after 30s without a heartbeat,
  // which can happen while the tab sits in the background (browsers
  // throttle timers there). So a zero-row save renews the lock once and
  // retries instead of silently dropping the edit.
  const writeBox = useCallback(async (id: string, html: string) => {
    setSaving(true)
    // Any user-driven save (typing, accept/reject, comment add/delete, etc.)
    // flips ai_review_dirty=true so the admin Replay button hides for this
    // box. The AI worker resets it to false on a fresh AI run.
    const write = () => supabase
      .from('writing_boxes')
      .update({ content_html: html, ai_review_dirty: true })
      .eq('id', id)
      .select('id')
    let { data, error } = await write()
    if (!error && data?.length === 0 && project?.id) {
      await supabase.rpc('acquire_workspace_lock', { p_project_id: project.id })
      ;({ data, error } = await write())
    }
    const saved = !error && (data?.length ?? 0) > 0
    if (!saved) {
      console.error('[workspace] box save rejected:', error?.message ?? 'workspace lock not held')
    }
    setSaving(false)
    // The editor DOM may have reshuffled spans (new tracked change, reconstructed
    // comment anchor, etc.) — tell the Comment Tray to recompute its ordering.
    bumpTrayTick()
    return saved
  }, [supabase, bumpTrayTick, project?.id])
  const saveBox = useCallback(
    (id: string, html: string) => saves.trackSave({ kind: 'box', id, content: html }, writeBox(id, html)),
    [writeBox, saves],
  )

  // ── AI feedback complete ──────────────────────────────────────────────────
  // Called by EditorBox after the /api/ai-feedback route has persisted new
  // comments + content_html for a box. Reload commentsRef from DB, clear any
  // local remarks for the box, drop tracked changes (the API replaced the
  // entire content), and re-anchor cm-hl spans in the new editor DOM.
  const onAiComplete = useCallback(async (boxId: string) => {
    // Drop old tracked changes for this box — they were derived from the pre-AI DOM.
    // reconstructChanges was already called in EditorBox, but we wipe here and
    // re-run below so the new AI sg-add/sg-del spans are in the array.
    trackedChangesRef.current = trackedChangesRef.current.filter(c => c.gid !== boxId)
    // Re-run reconstructChanges on the live editor DOM so the newly inserted
    // AI sg-add/sg-del spans are picked back up into trackedChangesRef.
    const tcEdEl = editorRefsMap.current.get(boxId)
    if (tcEdEl) {
      reconstructChanges(tcEdEl, boxId, trackedChangesRef.current)
    }
    // Drop local cached comments for this box; reload from DB
    commentsRef.current = commentsRef.current.filter(c => c.gid !== boxId)

    const { data } = await supabase
      .from('comments')
      .select('id, writing_box_id, author_id, text, quoted_text, span_data, created_at, profiles!author_id(display_name)')
      .eq('writing_box_id', boxId)
      .order('created_at', { ascending: true })

    if (data) {
      for (const c of data as any[]) {
        const isAi = c.span_data?.ai === true
        const aiName = c.span_data?.ai_name as string | undefined
        commentsRef.current.push({
          id: c.id,
          gid: c.writing_box_id,
          hlEl: null as unknown as HTMLSpanElement,
          quote: c.quoted_text || '',
          text: c.text || '',
          authorId: c.author_id,
          author: isAi && aiName ? aiName : (c.profiles?.display_name || 'Unknown'),
          time: dateFormat('default', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(c.created_at)),
          createdAt: c.created_at || new Date().toISOString(),
          anchorPrefix: c.span_data?.anchorPrefix || '',
          anchorSuffix: c.span_data?.anchorSuffix || '',
        })
      }
    }

    // Re-anchor cm-hl spans in the live editor DOM (the API stamped them with
    // data-cid already, so this is just a bookkeeping pass to wire hlEl refs).
    const edEl = editorRefsMap.current.get(boxId)
    if (edEl) {
      for (const c of commentsRef.current) {
        if (c.gid !== boxId) continue
        let span = edEl.querySelector<HTMLSpanElement>(`.cm-hl[data-cid="${c.id}"]`)
        if (!span && c.quote) {
          span = reanchorComment(edEl, c.id, c.quote, c.anchorPrefix, c.anchorSuffix)
        }
        if (span) c.hlEl = span
      }
    }

    // Reconcile remarks against the DB. The AI worker deleted any
    // pre-existing remarks and may have inserted a fresh one for the AI's
    // overall feedback (word count, structural advice, etc.). We
    // suppressed the realtime events for this box during the wait +
    // animation so the user wouldn't see a flicker, so this is the point
    // where the new remark (if any) becomes visible. After we sync, drop
    // the box from the busy set so subsequent realtime events flow through
    // normally.
    const { data: rmRows } = await supabase
      .from('writing_box_remarks')
      .select('id, writing_box_id, author_id, text, profiles!author_id(display_name, avatar_url)')
      .eq('writing_box_id', boxId)
      .order('created_at', { ascending: true })
    setBoxRemarks(prev => {
      const next = { ...prev }
      if (rmRows && rmRows.length > 0) {
        next[boxId] = (rmRows as any[]).map(r => ({
          id: r.id,
          text: r.text,
          author_id: r.author_id,
          author_name: r.profiles?.display_name || 'Unknown',
          author_avatar: r.profiles?.avatar_url || '',
        }))
      } else {
        delete next[boxId]
      }
      return next
    })

    bumpTrayTick()
  }, [supabase, bumpTrayTick])

  // ── Remark CRUD ───────────────────────────────────────────────────────────
  // Each workspace member (owner + contributors) may create at most ONE
  // remark per writing box. The DB enforces this with a unique index on
  // (writing_box_id, author_id) and RLS restricts writes to members, and
  // updates/deletes to the remark's author.
  const createRemark = useCallback(async (boxId: string, text: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (!user) return
    // Optimistic: check the user doesn't already have a remark on this box.
    const existing = (boxRemarks[boxId] || []).find(r => r.author_id === user.id)
    if (existing) return
    // Generate a temporary ID so the remark appears instantly
    const tempId = `__temp_${Date.now()}`
    const me = members.find(m => m.user_id === user.id)
    const optimistic: BoxRemark = {
      id: tempId,
      text,
      author_id: user.id,
      author_name: me?.display_name || profile?.display_name || user.email || '',
      author_avatar: me?.avatar_url || profile?.avatar_url || user.user_metadata?.avatar_url || '',
    }
    // Show immediately
    setBoxRemarks(prev => {
      const cur = prev[boxId] || []
      return { ...prev, [boxId]: [...cur, optimistic] }
    })
    boxRemarkDirtyRef.current.add(boxId)
    // Persist to DB, then swap temp ID for real ID
    const { data, error } = await supabase
      .from('writing_box_remarks')
      .insert({ writing_box_id: boxId, author_id: user.id, text })
      .select('id, writing_box_id, author_id, text')
      .single()
    if (error || !data) {
      // Rollback optimistic insert on failure
      setBoxRemarks(prev => {
        const cur = prev[boxId] || []
        return { ...prev, [boxId]: cur.filter(r => r.id !== tempId) }
      })
      return
    }
    // Replace temp ID with real DB id
    setBoxRemarks(prev => {
      const cur = prev[boxId] || []
      return { ...prev, [boxId]: cur.map(r => r.id === tempId ? { ...r, id: data.id } : r) }
    })
  }, [user, profile, members, supabase, boxRemarks])

  const updateRemark = useCallback(async (remarkId: string, text: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (!user) return
    // Optimistic: update UI immediately
    setBoxRemarks(prev => {
      const next: Record<string, BoxRemark[]> = {}
      for (const k of Object.keys(prev)) {
        next[k] = prev[k].map(r => r.id === remarkId ? { ...r, text } : r)
      }
      return next
    })
    await supabase
      .from('writing_box_remarks')
      .update({ text })
      .eq('id', remarkId)
      .eq('author_id', user.id)  // defence-in-depth (RLS also enforces this)
    // On error the RT handler will eventually reconcile, so no explicit rollback needed
  }, [user, supabase])

  const deleteRemark = useCallback(async (remarkId: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (!user) return
    const { error } = await supabase
      .from('writing_box_remarks')
      .delete()
      .eq('id', remarkId)
      .eq('author_id', user.id)  // defence-in-depth
    if (error) return
    setBoxRemarks(prev => {
      const next: Record<string, BoxRemark[]> = {}
      for (const k of Object.keys(prev)) {
        next[k] = prev[k].filter(r => r.id !== remarkId)
      }
      return next
    })
  }, [user, supabase])

  // ── Box CRUD ──────────────────────────────────────────────────────────────
  const addBox = useCallback(async (afterId?: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (!project || boxes.length >= MAX_BOXES) return
    const idx = afterId ? boxes.findIndex(b => b.id === afterId) : boxes.length - 1
    const ord = idx + 1
    const { data } = await supabase.from('writing_boxes').insert({ project_id: project.id, box_order: ord, title: '', content_html: '', mode: 'editing' }).select().single()
    if (data) {
      const u = [...boxes]; u.splice(ord, 0, data); u.forEach((b, i) => { b.box_order = i }); setBoxes(u)
      setBoxModes(prev => ({ ...prev, [data.id]: 'editing' }))
    }
  }, [project, boxes, supabase])

  const moveBox = useCallback((id: string, dir: 'up' | 'down') => {
    if (isObserverRef.current) return        // admin observer: no reorder
    const i = boxes.findIndex(b => b.id === id); const ni = dir === 'up' ? i - 1 : i + 1
    if (ni < 0 || ni >= boxes.length) return
    const u = [...boxes]; const [m] = u.splice(i, 1); u.splice(ni, 0, m); u.forEach((b, j) => { b.box_order = j }); setBoxes(u)
    u.forEach(b => supabase.from('writing_boxes').update({ box_order: b.box_order }).eq('id', b.id))
  }, [boxes, supabase])

  const deleteBox = useCallback(async (id: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (boxes.length <= 1) {
      // Only box — clear content instead of deleting
      const { error } = await supabase.from('writing_boxes').update({ content_html: '', title: '' }).eq('id', id)
      if (!error) {
        setBoxes(p => p.map(b => b.id === id ? { ...b, content_html: '', title: '' } : b))
        // Also clear the live editor DOM
        const edEl = document.querySelector(`[data-gid="${id}"] .ws-ed`) as HTMLElement | null
        if (edEl) edEl.innerHTML = ''
      }
      return
    }
    const { error } = await supabase.from('writing_boxes').delete().eq('id', id)
    if (!error) setBoxes(p => p.filter(b => b.id !== id))
  }, [boxes, supabase])

  // ── Planning Box CRUD ─────────────────────────────────────────────────────
  const addPlanBox = useCallback(async (afterId?: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (!project) return
    if (planBoxes.length >= MAX_PLAN_BOXES) return
    const idx = afterId ? planBoxes.findIndex(b => b.id === afterId) : planBoxes.length - 1
    const ord = idx + 1
    const { data } = await supabase
      .from('planning_boxes')
      .insert({ project_id: project.id, box_order: ord, content_md: '' })
      .select()
      .single()
    if (data) {
      const u = [...planBoxes]
      u.splice(ord, 0, data)
      u.forEach((b, i) => { b.box_order = i })
      setPlanBoxes(u)
      // Persist reordering for boxes whose order changed
      u.forEach(b => {
        if (b.id !== data.id) supabase.from('planning_boxes').update({ box_order: b.box_order }).eq('id', b.id)
      })
    }
  }, [project, planBoxes, supabase])

  const deletePlanBox = useCallback(async (id: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    if (planBoxes.length <= 1) {
      // Clear content on the only remaining box
      const { error } = await supabase.from('planning_boxes').update({ content_md: '' }).eq('id', id)
      if (!error) setPlanBoxes(prev => prev.map(b => b.id === id ? { ...b, content_md: '' } : b))
      return
    }
    const { error } = await supabase.from('planning_boxes').delete().eq('id', id)
    if (!error) setPlanBoxes(prev => prev.filter(b => b.id !== id))
  }, [planBoxes, supabase])

  const savePlanBox = useCallback(async (id: string, md: string) => {
    if (isObserverRef.current) return        // admin observer: no writes
    setPlanBoxes(prev => prev.map(b => b.id === id ? { ...b, content_md: md } : b))
    const write = supabase.from('planning_boxes').update({ content_md: md }).eq('id', id).then(({ error }) => !error)
    await saves.trackSave({ kind: 'plan', id, content: md }, Promise.resolve(write))
  }, [supabase, saves])

  const updateMode = useCallback((id: string, m: 'editing' | 'suggesting') => {
    setBoxModes(prev => ({ ...prev, [id]: m }))
    boxModesRef.current = { ...boxModesRef.current, [id]: m }
    supabase.from('writing_boxes').update({ mode: m }).eq('id', id)
  }, [supabase])

  // Commit a writing-box title. Rejects duplicates (case-insensitive, after
  // trim) so the Comment Tray's title dropdown is unambiguous. Blank titles
  // are always allowed — multiple untitled boxes can coexist.
  const commitBoxTitle = useCallback(async (id: string, nextTitle: string): Promise<boolean> => {
    const trimmed = nextTitle.trim()
    if (trimmed) {
      const key = trimmed.toLowerCase()
      const clash = boxes.some(b => b.id !== id && (b.title || '').trim().toLowerCase() === key)
      if (clash) {
        setDuplicateTitleModal({ open: true, title: trimmed })
        return false
      }
    }
    await supabase.from('writing_boxes').update({ title: trimmed }).eq('id', id)
    setBoxes(prev => prev.map(b => b.id === id ? { ...b, title: trimmed } : b))
    return true
  }, [boxes, supabase])

  // ── Comment tray ──────────────────────────────────────────────────────────
  function openSpan(cid: string, type: 'comment' | 'tracked', candidates?: Array<{ id: string; type: 'comment' | 'tracked' }>) {
    trayJustOpenedRef.current = true
    const t = trayRef.current
    let finalId = cid
    let finalType: 'comment' | 'tracked' = type

    // If multiple overlapping spans cover the click point (comments and/or
    // tracked changes, nested at any depth), cycle through them: pick the
    // next entry after the currently-active one, wrapping around.
    if (candidates && candidates.length > 1) {
      const currentIdx = t.activeId
        ? candidates.findIndex(c => c.id === t.activeId && c.type === t.activeIdType)
        : -1
      const next = candidates[(currentIdx + 1) % candidates.length]
      finalId = next.id
      finalType = next.type
    }

    setTray({ ...t, open: true, activeId: finalId, activeIdType: finalType, editingId: null, pendingHl: null, text: '' })
    // Mirror the click into the Comment Tray list so the tray card is
    // highlighted and scrolled into view for ALL item types.
    setTrayHighlightId(finalId)
    bumpTrayTick()
  }

  function cancelTray() {
    pendingCommentGidRef.current = null
    if (tray.pendingHl) {
      // Remove all pending cm-hl spans (multi-fragment comments have no data-cid yet)
      const edEl = document.querySelector(`[data-gid="${tray.pendingHl.gid}"] .ws-ed`) as HTMLElement | null
      const root = edEl ?? document
      root.querySelectorAll<HTMLSpanElement>('.cm-hl:not([data-cid])').forEach(sp => {
        if (sp.parentNode) { const p = sp.parentNode; while (sp.firstChild) p.insertBefore(sp.firstChild, sp); sp.remove() }
      })
    }
    setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
    setTrayHighlightId(null)
  }

  // Remove all cm-hl spans for a given comment id from the gid's editor
  function removeCommentSpans(id: string, gid: string) {
    const edEl = document.querySelector(`[data-gid="${gid}"] .ws-ed`) as HTMLElement | null
    const root = edEl ?? document
    root.querySelectorAll<HTMLSpanElement>(`.cm-hl[data-cid="${id}"]`).forEach(sp => {
      if (sp.parentNode) { const p = sp.parentNode; while (sp.firstChild) p.insertBefore(sp.firstChild, sp); sp.remove() }
    })
  }

  // The composer closes straight away and the comment saves in the
  // background: it is already in the editor and the tray, so waiting on the
  // database round trip only made saving feel slow. A failed save is rolled
  // back and reported.
  async function saveTray() {
    const txt = tray.text.trim(); if (!txt) return
    if (tray.editingId) {
      const editingId = tray.editingId
      setTray(t => ({ ...t, activeId: editingId, editingId: null, text: '' }))
      const c = commentsRef.current.find(x => x.id === editingId)
      if (!c) return
      const previousText = c.text
      c.text = txt
      // Persist comment text update to DB
      const { error } = await supabase.from('comments').update({ text: txt, updated_at: new Date().toISOString() }).eq('id', c.id)
      if (error) {
        c.text = previousText
        bumpTrayTick()
        toast('Couldn\u2019t save your comment. Please try again.', 'error')
        return
      }
      // Editing comment text mutates the AI review surface — flip dirty
      // so the admin Replay button hides for this box.
      await supabase.from('writing_boxes').update({ ai_review_dirty: true }).eq('id', c.gid)
    } else if (tray.pendingHl) {
      const pending = tray.pendingHl
      const id = crypto.randomUUID()
      // Stamp ALL cm-hl spans that don't yet have a data-cid (the ones we just inserted)
      const edEl = document.querySelector(`[data-gid="${pending.gid}"] .ws-ed`) as HTMLElement | null
      const root = edEl ?? document
      root.querySelectorAll<HTMLSpanElement>('.cm-hl:not([data-cid])').forEach(sp => { sp.dataset.cid = id })
      const displayName = profile?.display_name || user?.user_metadata?.full_name || user?.email || 'You'
      // Compute anchor context for re-anchoring if spans are lost later
      const anchorCtx = edEl ? extractAnchorContext(edEl, pending.quote, pending.hlEl) : { prefix: '', suffix: '' }
      commentsRef.current.push({ id, gid: pending.gid, hlEl: pending.hlEl, quote: pending.quote, text: txt, authorId: user?.id ?? '', author: displayName, time: clockStamp(new Date()), createdAt: new Date().toISOString(), anchorPrefix: anchorCtx.prefix, anchorSuffix: anchorCtx.suffix })
      bumpTrayTick()
      pendingCommentGidRef.current = null
      setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
      if (!user?.id) return
      // Persist comment to DB (store anchor context in span_data for re-anchoring)
      const { error } = await supabase.from('comments').insert({
        id,
        writing_box_id: pending.gid,
        author_id: user.id,
        text: txt,
        quoted_text: pending.quote,
        comment_type: 'comment',
        span_data: { anchorPrefix: anchorCtx.prefix, anchorSuffix: anchorCtx.suffix },
      })
      if (error) {
        // Take the comment back out of the editor and the tray.
        removeCommentSpans(id, pending.gid)
        commentsRef.current = commentsRef.current.filter(c => c.id !== id)
        bumpTrayTick()
        if (edEl) saveBox(pending.gid, edEl.innerHTML)
        toast('Couldn\u2019t save your comment. Please try again.', 'error')
        return
      }
      // Persist the stamped cm-hl to the writing box HTML
      if (edEl) saveBox(pending.gid, edEl.innerHTML)
    }
  }

  async function deleteComment(id: string) {
    if (trayHighlightId === id) setTrayHighlightId(null)
    // Try tracked change first (reject = undo the suggestion)
    const tc = trackedChangesRef.current.find(c => c.id === id)
    if (tc) {
      rejectChange(tc, trackedChangesRef.current)
      const edEl = document.querySelector(`[data-gid="${tc.gid}"] .ws-ed`) as HTMLElement | null
      if (edEl) saveBox(tc.gid, edEl.innerHTML)
      setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
      bumpTrayTick()
      return
    }
    // Fallback to comment — remove all cm-hl spans sharing this cid
    const idx = commentsRef.current.findIndex(c => c.id === id); if (idx === -1) return
    const c = commentsRef.current[idx]
    removeCommentSpans(id, c.gid)
    commentsRef.current.splice(idx, 1)
    // Delete from DB and persist updated HTML
    await supabase.from('comments').delete().eq('id', id)
    const edEl = document.querySelector(`[data-gid="${c.gid}"] .ws-ed`) as HTMLElement | null
    if (edEl) saveBox(c.gid, edEl.innerHTML)
    setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
    bumpTrayTick()
  }

  async function acceptComment(id: string) {
    if (trayHighlightId === id) setTrayHighlightId(null)
    // Try tracked change first (accept = keep the suggestion)
    const tc = trackedChangesRef.current.find(c => c.id === id)
    if (tc) {
      acceptChange(tc, trackedChangesRef.current)
      const edEl = document.querySelector(`[data-gid="${tc.gid}"] .ws-ed`) as HTMLElement | null
      if (edEl) saveBox(tc.gid, edEl.innerHTML)
      setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
      bumpTrayTick()
      return
    }
    // Fallback to comment (comments don't have accept — shouldn't reach here)
    const idx = commentsRef.current.findIndex(c => c.id === id); if (idx === -1) return
    const c = commentsRef.current[idx]
    removeCommentSpans(id, c.gid)
    commentsRef.current.splice(idx, 1)
    await supabase.from('comments').delete().eq('id', id)
    const edEl = document.querySelector(`[data-gid="${c.gid}"] .ws-ed`) as HTMLElement | null
    if (edEl) saveBox(c.gid, edEl.innerHTML)
    setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
    bumpTrayTick()
  }

  // ── Selection popup ───────────────────────────────────────────────────────
  useEffect(() => {
    function handleSelection(clientX: number, clientY: number, target: EventTarget | null) {
      if (selPopRef.current?.contains(target as Node)) return
      setSelPopPos(null)
      const sel = window.getSelection(); if (!sel || sel.isCollapsed || !sel.toString().trim()) return
      const range = sel.getRangeAt(0)
      const anchor = range.commonAncestorContainer
      const ed = anchor.nodeType === Node.TEXT_NODE
        ? (anchor as Text).parentElement?.closest('.ws-ed')
        : (anchor as Element).closest?.('.ws-ed')
      if (!ed) return
      const gid = (ed.closest('[data-gid]') as HTMLElement)?.dataset.gid ?? ''
      selCtxRef.current = { range: range.cloneRange(), quote: sel.toString().trim().slice(0, 80), gid, edEl: ed as HTMLElement }
      setSelPopPos({ x: Math.min(clientX, window.innerWidth - 140), y: clientY - 46 })
    }
    function onMouseUp(e: MouseEvent) { handleSelection(e.clientX, e.clientY, e.target) }
    function onTouchEnd(e: TouchEvent) {
      if (selPopRef.current?.contains(e.target as Node)) return
      const touch = e.changedTouches[0]
      if (!touch) return
      // Small delay so the browser has time to update getSelection() after touch
      setTimeout(() => handleSelection(touch.clientX, touch.clientY, e.target), 50)
    }
    function onMouseDown(e: MouseEvent) { if (!selPopRef.current?.contains(e.target as Node)) setSelPopPos(null) }
    function onTouchStart(e: TouchEvent) { if (!selPopRef.current?.contains(e.target as Node)) setSelPopPos(null) }
    function onDocClick(e: MouseEvent) {
      const target = e.target as Element
      // If the click target was unmounted by a React re-render triggered by its
      // own handler (e.g. the tray's Edit button sets activeId:null → card
      // unmounts → target is detached → closest() returns null), don't treat
      // it as an outside click. The handler has already done its job.
      if (target && !target.isConnected) return
      // close opts menus on outside click
      if (!target.closest?.('.ws-left-bar')) {
        document.querySelectorAll('.ws-opts-menu.show').forEach(m => m.classList.remove('show'))
      }
      // close comment tray when clicking outside it (not on tray or selection popup)
      if (!target.closest?.('.ws-ct') && !target.closest?.('.ws-sel-pop')) {
        // Guard: if the tray was just opened by this same click (e.g. span click),
        // don't immediately close it.
        if (trayJustOpenedRef.current) { trayJustOpenedRef.current = false; return }
        const t = trayRef.current
        if (t.open) {
          if (t.pendingHl) {
            pendingCommentGidRef.current = null
            const edEl = document.querySelector(`[data-gid="${t.pendingHl.gid}"] .ws-ed`) as HTMLElement | null
            const root = edEl ?? document
            root.querySelectorAll<HTMLSpanElement>('.cm-hl:not([data-cid])').forEach(sp => {
              if (sp.parentNode) { const p = sp.parentNode; while (sp.firstChild) p.insertBefore(sp.firstChild, sp); sp.remove() }
            })
          }
          setTray({ open: false, activeId: null, activeIdType: null, editingId: null, pendingHl: null, text: '' })
          setTrayHighlightId(null)
        }
      }
    }
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('touchend', onTouchEnd)
    document.addEventListener('touchstart', onTouchStart)
    document.addEventListener('click', onDocClick)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('click', onDocClick)
    }
  }, [])

  function addCommentFromSelection() {
    if (!selCtxRef.current) return
    const ctx = selCtxRef.current
    cancelTray()
    const range = ctx.range

    // Collect all text nodes within the range (works across sg-add/sg-del boundaries)
    const iter = document.createNodeIterator(
      range.commonAncestorContainer,
      NodeFilter.SHOW_TEXT,
      { acceptNode: (n) => range.intersectsNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT }
    )
    const textNodes: Text[] = []
    let n: Node | null
    while ((n = iter.nextNode())) textNodes.push(n as Text)

    // For each text node, wrap the selected portion using splitText (reliable across
    // any DOM nesting — sg-add, sg-del, etc. — unlike surroundContents).
    let firstSpan: HTMLSpanElement | null = null
    for (const tn of textNodes) {
      const startOff = range.startContainer === tn ? range.startOffset : 0
      const endOff   = range.endContainer   === tn ? range.endOffset   : tn.length
      if (startOff >= endOff) continue
      if (!tn.textContent?.slice(startOff, endOff).trim()) continue
      const hlSpan = document.createElement('span')
      hlSpan.className = 'cm-hl'
      try {
        if (endOff < tn.length) tn.splitText(endOff)
        const target: Text = startOff > 0 ? tn.splitText(startOff) : tn
        target.parentNode!.insertBefore(hlSpan, target)
        hlSpan.appendChild(target)
        if (!firstSpan) firstSpan = hlSpan
      } catch { continue }
    }

    if (!firstSpan) return  // nothing was wrapped (e.g. empty selection)

    // Set synchronously BEFORE setTray so Realtime handler and interval see it immediately
    pendingCommentGidRef.current = ctx.gid
    trayJustOpenedRef.current = true
    setTray({ open: true, activeId: null, activeIdType: null, editingId: null, pendingHl: { hlEl: firstSpan, quote: ctx.quote, gid: ctx.gid }, text: '' })
    window.getSelection()?.removeAllRanges()
    setSelPopPos(null)
  }

  function addToVocab() {
    if (!selCtxRef.current) return
    const fullPhrase = selCtxRef.current.range.toString().trim()
    if (!fullPhrase) return
    const edEl = selCtxRef.current.edEl
    const blockText = edEl ? (edEl.innerText ?? '') : ''
    setVocabModal({ phrase: fullPhrase, blockText })
    setSelPopPos(null)
    window.getSelection()?.removeAllRanges()
  }

  async function handleSaveVocab(phrase: string, example: string, note: string, tags: VocabTagValue[], enabled: boolean) {
    if (!project || !user) return
    const editing = editingVocabItem
    const saved = await saveVocabItem(
      { id: editing?.id, projectId: project.id, userId: user.id },
      { phrase, example, note, enabled, tags },
    )
    if (saved) {
      if (editing) {
        setVocabItems(prev => prev.map(v => v.id === saved.id ? saved : v))
      } else {
        setVocabItems(prev => [...prev, saved])
        setRightTab('vocab')
      }
    }
    setVocabModal(null)
    setEditingVocabItem(null)
  }

  async function handleToggleVocabEnabled(id: string, enabled: boolean) {
    await setVocabEnabled(id, enabled)
    setVocabItems(prev => prev.map(v => v.id === id ? { ...v, enabled } : v))
  }

  async function handleDeleteVocab(id: string) {
    await deleteVocabItem(id)
    setVocabItems(prev => prev.filter(v => v.id !== id))
  }

  // ── Question version update ────────────────────────────────────────────────
  async function updateQuestionToLatest() {
    setUpdatingQuestion(true)
    try {
      if (await updateQuestion()) setShowQuestionUpdateModal(false)
    } finally {
      setUpdatingQuestion(false)
    }
  }

  // ── Derived ───────────────────────────────────────────────────────────────
  const activeComment = tray.activeId != null && tray.activeIdType === 'comment' ? commentsRef.current.find(c => c.id === tray.activeId) : null
  const activeTracked = tray.activeId != null && tray.activeIdType === 'tracked' ? trackedChangesRef.current.find(c => c.id === tray.activeId) : null
  const editingComment = tray.editingId != null ? commentsRef.current.find(c => c.id === tray.editingId) : null

  // What the comment tray shows. While it slides shut it keeps showing the
  // content it had, instead of emptying first and then collapsing an empty
  // band; once the slide is over the content goes, so a reopened composer
  // mounts fresh (and autofocuses).
  const trayContent = { tray, activeComment, activeTracked, editingComment }
  const lastOpenTrayRef = useRef(trayContent)
  if (tray.open) lastOpenTrayRef.current = trayContent
  const [traySlidShut, setTraySlidShut] = useState(true)
  useEffect(() => {
    if (tray.open) { setTraySlidShut(false); return }
    const t = setTimeout(() => setTraySlidShut(true), 350)   // .ws-ct's transition in src/styles/workspace.css
    return () => clearTimeout(t)
  }, [tray.open])
  const shown = tray.open ? trayContent : traySlidShut ? null : lastOpenTrayRef.current
  const shownTray = shown?.tray ?? null
  const shownComment = shown?.activeComment ?? null
  const shownTracked = shown?.activeTracked ?? null
  const shownEditing = shown?.editingComment ?? null

  // The box a chat conversation is currently open on — only when the Chat
  // tab is showing AND a conversation is active. An edit/comment may be
  // "Added to chat" only if it belongs to this box. Null = don't offer it.
  const chatTagBoxId =
    rightTab === 'chat' && chatState.activeConversationId
      ? chatState.selectedBoxId
      : null

  // ── Comment Tray: selected box ────────────────────────────────────────────
  // The dropdown follows `lastActiveBoxId` until the user manually overrides
  // via the dropdown; if the overridden box disappears, fall back to active.
  const traySelectedBoxId = useMemo(() => {
    if (trayOverrideBoxId && boxes.some(b => b.id === trayOverrideBoxId)) return trayOverrideBoxId
    if (lastActiveBoxId && boxes.some(b => b.id === lastActiveBoxId)) return lastActiveBoxId
    return boxes[0]?.id ?? null
  }, [trayOverrideBoxId, lastActiveBoxId, boxes])

  // ── Comment Tray: ordered items for the selected box ─────────────────────
  // Walks the editor DOM for comments (.cm-hl) and tracked changes
  // (.sg-add, .sg-del) in document order, then sorts by:
  //   1. first-span index in document order (the "start" in the text)
  //   2. ISO createdAt ascending (earlier additions appear first)
  //   3. id ascending (fully-stable final tie-breaker)
  const trayOrderedItems = useMemo<TrayOrderedItem[]>(() => {
    // `trayTick` is a dependency so this recomputes on demand even though
    // commentsRef / trackedChangesRef are refs, not state.
    void trayTick
    if (!traySelectedBoxId) return []
    const ed = editorRefsMap.current.get(traySelectedBoxId)

    // First-index-in-doc-order for each relevant span id. Comments may have
    // several cm-hl fragments (multi-segment selections) — the earliest
    // fragment wins. Tracked changes always have a single span.
    // When the editor is not mounted (e.g. Plan tab active), we skip the
    // DOM walk and fall back to createdAt ordering so the tray still shows
    // all comments/tracked changes for the selected box.
    let firstIdx = new Map<string, number>()
    if (ed) {
      const spans = ed.querySelectorAll<HTMLElement>('.cm-hl, .sg-add, .sg-del')
      spans.forEach((el, i) => {
        const id = el.dataset.cid || el.dataset.sgId
        if (!id) return
        if (!firstIdx.has(id)) firstIdx.set(id, i)
      })
      // Cache the latest order so the tray keeps reading order when this
      // editor later unmounts (e.g. user switches to the Plan tab).
      trayOrderCacheRef.current.set(traySelectedBoxId, firstIdx)
    } else {
      // Editor not mounted — reuse the last-known order from the cache so
      // the tray list doesn't collapse back to createdAt order (which may
      // not match reading order when comments were added out of order).
      const cached = trayOrderCacheRef.current.get(traySelectedBoxId)
      if (cached) firstIdx = cached
    }

    const items: TrayOrderedItem[] = []

    for (const c of commentsRef.current) {
      if (c.gid !== traySelectedBoxId) continue
      const idx = firstIdx.get(c.id)
      // When editor DOM is available, drop orphaned comments (span lost, not
      // re-anchored). When it's not, include every comment for this box.
      if (ed && idx === undefined) continue
      items.push({
        kind: 'comment',
        id: c.id,
        orderIdx: idx ?? 0,
        createdAt: c.createdAt || '',
        quote: c.quote,
        text: c.text,
        author: c.author,
        authorId: c.authorId,
        time: c.time,
      })
    }

    for (const tc of trackedChangesRef.current) {
      if (tc.gid !== traySelectedBoxId) continue
      const idx = firstIdx.get(tc.id)
      if (ed && idx === undefined) continue
      items.push({
        kind: tc.type,
        id: tc.id,
        orderIdx: idx ?? 0,
        createdAt: tc.createdAt || '',
        quote: tc.text,
        author: tc.authorName,
        authorId: tc.authorId,
        time: tc.time,
      })
    }

    items.sort((a, b) => {
      if (a.orderIdx !== b.orderIdx) return a.orderIdx - b.orderIdx
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
      return a.id < b.id ? -1 : 1
    })

    return items
  }, [traySelectedBoxId, trayTick, boxes, leftTab])

  // Poll the ordered list a few times/sec while the tray tab is open so
  // remote changes and in-flight edits show up without manual refresh.
  useEffect(() => {
    if (rightTab !== 'tray') return
    const h = window.setInterval(() => bumpTrayTick(), 900)
    return () => window.clearInterval(h)
  }, [rightTab, bumpTrayTick])

  // Picking a box in the tray: it follows that box until another is focused.
  const selectTrayBox = (boxId: string) => {
    setTrayOverrideBoxId(boxId)
    setLastActiveBoxId(boxId)
    setTrayHighlightId(null)
    bumpTrayTick()
  }

  // Clicking an item in the tray opens its card in the box and brings
  // its first span into view; the span stays highlighted (see below).
  const openTrayItem = (it: TrayOrderedItem) => {
    setTrayHighlightId(it.id)
    openSpan(it.id, it.kind === 'comment' ? 'comment' : 'tracked')
    const ed = traySelectedBoxId ? editorRefsMap.current.get(traySelectedBoxId) : null
    const selector = it.kind === 'comment'
      ? `.cm-hl[data-cid="${it.id}"]`
      : `.sg-add[data-sg-id="${it.id}"], .sg-del[data-sg-id="${it.id}"], .sg-add[data-cid="${it.id}"], .sg-del[data-cid="${it.id}"]`
    ed?.querySelector<HTMLElement>(selector)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  // ── Persistent highlight on editor spans linked to the active tray item ──
  // Applies .tray-focus-hl to all matching spans when an item is selected,
  // and removes it when deselected (click-outside, cancel, or new selection).
  useEffect(() => {
    const prevClass = 'tray-focus-hl'
    // Remove from all editors first
    document.querySelectorAll<HTMLElement>(`.${prevClass}`).forEach(el => el.classList.remove(prevClass))
    const activeId = tray.activeId
    const activeType = tray.activeIdType
    if (!activeId) return
    // Find the matching editor
    const boxId = traySelectedBoxId ?? lastActiveBoxId
    const ed = boxId ? editorRefsMap.current.get(boxId) : null
    if (!ed) return
    const selector = activeType === 'comment'
      ? `.cm-hl[data-cid="${activeId}"]`
      : `.sg-add[data-sg-id="${activeId}"], .sg-del[data-sg-id="${activeId}"], .sg-add[data-cid="${activeId}"], .sg-del[data-cid="${activeId}"]`
    ed.querySelectorAll<HTMLElement>(selector).forEach(el => el.classList.add(prevClass))
    return () => {
      document.querySelectorAll<HTMLElement>(`.${prevClass}`).forEach(el => el.classList.remove(prevClass))
    }
  }, [tray.activeId, tray.activeIdType, traySelectedBoxId, lastActiveBoxId])

  if (loading) return <div className="h-screen flex items-center justify-center"><Loading /></div>
  if (workspaceDeleted) return <WorkspaceDeleted />
  if (accessDenied) return !user ? <SignInRequired /> : <AccessDenied />
  if (!project || !task) return null

  // Pull the workspace pane content out so we can wrap it differently in
  // observer mode (banner needs its own row above; non-observer keeps the
  // original flat flex-row layout to minimise risk of UI regressions).
  const workspaceBody = (
    <>
      {/* ── LEFT PANE ─────────────────────────────────────────────────────── */}
      <div ref={leftPaneRef} className="ws-left-pane" style={{ width: isMobile ? '100%' : `${leftWidth}%`, minWidth: isMobile ? 0 : 280, display: isMobile && mobileTab !== 'write' ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden' }}>

        {/* Header — YOUR WORK row with contributor avatars and manage button.
            minHeight is locked to match the right-pane tab row so the
            Write/Plan tabs here align vertically with the Task/Vocab/Tray tabs. */}
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '0 24px', minHeight: 41, background: 'var(--color-off-white)', borderBottom: '2px solid var(--color-black)', position: 'relative', zIndex: 110 }}>
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '3px', textTransform: 'uppercase', color: 'var(--color-black)', flexShrink: 0 }}>Your Work</span>
          {/* Contributor avatars — show members + any online users not yet in members list */}
          <div style={{ display: 'flex', alignItems: 'center', marginLeft: 4 }}>
            {(() => {
              // Merge members list with online presence (presence is always fresh even if RPC failed)
              const seen = new Set<string>()
              const displayList: { id: string; name: string; email: string; avatar: string; role: string; isOnline: boolean; color?: string }[] = []
              members.forEach(m => {
                seen.add(m.user_id)
                const pres = onlineMembers.find(p => p.userId === m.user_id)
                displayList.push({ id: m.user_id, name: m.display_name || m.email, email: m.email, avatar: m.avatar_url, role: m.role, isOnline: !!pres, color: pres?.color })
              })
              onlineMembers.forEach(p => {
                if (!seen.has(p.userId)) {
                  displayList.push({ id: p.userId, name: p.displayName || p.userId.slice(0, 8), email: '', avatar: p.avatarUrl, role: 'contributor', isOnline: true, color: p.color })
                }
              })
              return displayList.slice(0, 5).map((m, i) => (
                <div key={m.id} title={`${m.name}${m.role ? ` (${m.role})` : ''}${m.isOnline ? ' • online' : ''}`}
                  style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${m.isOnline && m.color ? m.color : 'var(--color-black)'}`, background: 'var(--amber)', marginLeft: i === 0 ? 0 : -7, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 800, color: '#000', overflow: 'hidden', zIndex: 5 - i, position: 'relative', flexShrink: 0, transition: 'border-color 0.3s' }}>
                  {m.avatar ? <img src={m.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : m.name.charAt(0).toUpperCase()}
                  {m.isOnline && (
                    <div style={{ position: 'absolute', bottom: -1, right: -1, width: 8, height: 8, borderRadius: '50%', background: 'var(--color-teal)', border: '1.5px solid var(--color-black)', zIndex: 2 }} className="rt-presence-pulse" />
                  )}
                </div>
              ))
            })()}
          </div>
          <button onClick={() => setShowContributorModal(true)} className="ws-offset-btn" style={{ fontSize: 11, fontWeight: 800, color: 'var(--color-black)', background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 6, padding: '4px 11px', cursor: 'pointer', flexShrink: 0 }}>
            {isOwner ? 'Manage' : 'Members'}
          </button>
          {saving && <span style={{ fontSize: 13, opacity: 0.6, letterSpacing: '0.5px', fontWeight: 600, color: 'var(--color-black)', flexShrink: 0 }}>saving…</span>}
          <div style={{ flex: 1 }} />
          {/* Credit balance — only for active subscribers. Updates via
              Realtime on profiles.credits + the onCreditsUpdated
              callback wired from each EditorBox's AI completion. Plain
              text, no chrome; turns red when negative. */}
          {isSubscribed && creditsBalance !== null && (
            <Link
              href="/usage"
              title="View AI usage history"
              style={{
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: '0.3px',
                color: creditsBalance >= 0 ? 'var(--color-teal)' : 'var(--color-red)',
                marginRight: 12,
                textDecoration: 'none',
                whiteSpace: 'nowrap',
                fontFamily: 'Manrope,sans-serif',
                flexShrink: 0,
              }}
            >
              {creditsBalance.toLocaleString()} credits
            </Link>
          )}
          {/* Write | Plan tabs (right-positioned, styled like right-pane tabs) */}
          <div style={{ display: 'flex', alignItems: 'stretch', alignSelf: 'stretch' }}>
            <button
              onClick={() => setLeftTab('write')}
              style={{ padding: '10px 14px', fontSize: 13, fontWeight: 800, background: 'none', border: 'none', boxShadow: leftTab === 'write' ? 'inset 0 -3px 0 var(--color-black)' : 'none', color: leftTab === 'write' ? 'var(--color-black)' : 'var(--dim)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', letterSpacing: '0.5px', whiteSpace: 'nowrap', transition: 'color 0.2s, box-shadow 0.2s' }}
            >
              Write
            </button>
            <button
              onClick={() => setLeftTab('plan')}
              style={{ padding: '10px 14px', fontSize: 13, fontWeight: 800, background: 'none', border: 'none', boxShadow: leftTab === 'plan' ? 'inset 0 -3px 0 var(--color-black)' : 'none', color: leftTab === 'plan' ? 'var(--color-black)' : 'var(--dim)', cursor: 'pointer', fontFamily: 'Manrope,sans-serif', letterSpacing: '0.5px', whiteSpace: 'nowrap', transition: 'color 0.2s, box-shadow 0.2s' }}
            >
              Plan
            </button>
          </div>
        </div>

        {/* ── Workspace lock gate ──────────────────────────────────────────
            Admins in observer mode never participate in the lock — skip the
            overlay entirely so they always see the live editor. */}
        {!isObserver && (wsLock.status === 'blocked' || wsLock.status === 'kicked') ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40 }}>
            <div style={{ textAlign: 'center', maxWidth: 380 }}>
              {/* Lock icon */}
              <div style={{ margin: '0 auto 20px', width: 58, height: 58, borderRadius: 14, border: '2px solid var(--color-black)', background: wsLock.status === 'kicked' ? 'var(--color-golden-yellow)' : 'var(--color-gray)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--color-black)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                </svg>
              </div>

              {wsLock.status === 'kicked' ? (
                <>
                  <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-black)', marginBottom: 8 }}>Owner has taken over</div>
                  <div style={{ fontSize: 13, color: 'var(--dim)', lineHeight: 1.6 }}>
                    The workspace owner has reclaimed this workspace. Your recent changes have been saved. You can work here again once the workspace is vacant.
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Workspace occupied</div>
                  <div style={{ fontSize: 13, color: 'var(--dim)', lineHeight: 1.6, marginBottom: 16 }}>
                    {wsLock.holder ? (
                      <span>
                        <strong style={{ color: 'var(--color-black)' }}>{wsLock.holder.name || wsLock.holder.email}</strong> is currently working in this workspace. You can edit once they leave.
                      </span>
                    ) : (
                      <span>Another user is currently working in this workspace.</span>
                    )}
                  </div>

                  {/* Holder avatar */}
                  {wsLock.holder && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 20, padding: '12px 16px', background: 'var(--color-white)', borderRadius: 10, border: '2px solid var(--color-black)' }}>
                      <div style={{ width: 36, height: 36, borderRadius: '50%', border: '2px solid var(--color-black)', background: 'var(--amber)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 800, color: '#000', overflow: 'hidden', flexShrink: 0 }}>
                        {wsLock.holder.avatar
                          ? <img src={wsLock.holder.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          : (wsLock.holder.name || wsLock.holder.email || '?').charAt(0).toUpperCase()}
                      </div>
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{wsLock.holder.name || 'Unknown'}</div>
                        <div style={{ fontSize: 11, color: 'var(--dim)' }}>{wsLock.holder.email}</div>
                      </div>
                      <div style={{ marginLeft: 'auto', width: 9, height: 9, borderRadius: '50%', background: 'var(--color-teal)', border: '1.5px solid var(--color-black)', flexShrink: 0 }} title="Online" />
                    </div>
                  )}

                  {/* Owner takeover button */}
                  {wsLock.isOwner && (
                    <button
                      onClick={() => setConfirmModal({
                        open: true,
                        title: 'Take over workspace?',
                        message: `This will remove ${wsLock.holder?.name || 'the current user'} from the workspace. Their unsaved changes in the current session may be lost.`,
                        danger: true,
                        confirmText: 'Take Over',
                        onConfirm: () => wsLock.takeover(),
                      })}
                      style={{ marginTop: 4, padding: '10px 24px', background: 'var(--amber)', color: '#000', border: '2px solid var(--color-black)', borderRadius: 8, fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'Manrope,sans-serif', boxShadow: 'var(--nb-shadow-sm)', transition: 'opacity 0.2s' }}
                    >
                      Take Over
                    </button>
                  )}
                </>
              )}

              <div style={{ marginTop: 24, fontSize: 12, fontWeight: 500, color: 'var(--dim)' }}>
                The workspace will unlock automatically when the current user leaves.
              </div>
            </div>
          </div>
        ) : wsLock.status === 'loading' ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Loading />
          </div>
        ) : leftTab === 'plan' ? (
          <div className="ws-plan-pane" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', scrollbarWidth: 'thin', scrollbarColor: 'var(--color-black) var(--color-off-white)' }}>
            <div className="ws-plan-scroll">
              <div className="ws-plan-header">
                <div className="ws-plan-eyebrow">
                  <span className="ws-plan-eyebrow-dot" />
                  <span>PLANNING</span>
                </div>
                <div className="ws-plan-subtitle">
                  Map out your approach before you write. You can create up to 10 plan boxes.
                </div>
              </div>
              {planBoxes.map((pb, i) => (
                <PlanBox
                  key={pb.id}
                  box={pb}
                  index={i}
                  total={planBoxes.length}
                  canEdit={true}
                  onSave={savePlanBox}
                  onDelete={deletePlanBox}
                  onAddAfter={() => addPlanBox(pb.id)}
                  onRegisterFlush={saves.registerFlush}
                />
              ))}
            </div>
          </div>
        ) : (
        <>
        {/* Comment tray */}
        <div className={`ws-ct${tray.open ? ' open' : ''}`}>
          <div className="ws-ct-clip">
            <div className="ws-ct-inner">
              {/* Active tracked change card (from suggest engine) */}
              {shownTracked && !shownTray?.editingId && (
                <div className="ws-cm-card">
                  <div style={{ fontSize: 13, color: 'var(--dim)', marginBottom: 6 }}>
                    <strong>{shownTracked.authorName || 'Someone'}</strong> {shownTracked.type === 'add' ? 'added' : 'deleted'}{shownTracked.time ? ` • ${shownTracked.time}` : ''}
                  </div>
                  <div className={`ws-cm-quote${shownTracked.type === 'add' ? ' c-add' : ' c-del'}`}>&ldquo;{shownTracked.text}&rdquo;</div>
                  <div className="ws-cm-row">
                    <button className="ws-cm-btn acc" title="Accept" onClick={() => setConfirmModal({ open: true, title: `Accept this ${shownTracked.type === 'add' ? 'addition' : 'deletion'}?`, onConfirm: () => acceptComment(String(shownTracked.id)) })}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                    </button>
                    <button className="ws-cm-btn del" title="Reject" onClick={() => setConfirmModal({ open: true, title: 'Reject suggestion?', onConfirm: () => deleteComment(String(shownTracked.id)), danger: true })}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                  </div>
                  {chatTagBoxId === shownTracked.gid && (
                    <button
                      className="ws-add-to-chat"
                      onClick={() => chatPanelRef.current?.addEditTag({
                        sourceId: String(shownTracked.id),
                        kind: shownTracked.type,
                        content: shownTracked.text,
                      })}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      Add to chat
                    </button>
                  )}
                </div>
              )}

              {/* Active comment card */}
              {shownComment && !shownTray?.editingId && (
                <div className="ws-cm-card">
                  <div style={{ fontSize: 13, color: 'var(--dim)', marginBottom: 6 }}>
                    <strong>{shownComment.author}</strong> commented • {shownComment.time}
                  </div>
                  <div className="ws-cm-quote">&ldquo;{shownComment.quote}&rdquo;</div>
                  <div className="ws-cm-row">
                    <div className="ws-cm-text">{shownComment.text}</div>
                    <button className="ws-cm-btn" title="Edit" onClick={() => setTray(t => ({ ...t, editingId: t.activeId, activeId: null, text: shownComment.text }))}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button className="ws-cm-btn del" title="Delete" onClick={() => setConfirmModal({ open: true, title: 'Delete comment?', onConfirm: () => deleteComment(shownComment.id), danger: true })}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                  </div>
                  {chatTagBoxId === shownComment.gid && (
                    <button
                      className="ws-add-to-chat"
                      onClick={() => chatPanelRef.current?.addEditTag({
                        sourceId: shownComment.id,
                        kind: 'comment',
                        // content = the comment body, quote = the span it
                        // sits on — kept separate so the chip can preview
                        // the span and the bubble can colour them.
                        content: shownComment.text,
                        quote: shownComment.quote,
                      })}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      Add to chat
                    </button>
                  )}
                </div>
              )}

              {/* Input area (new comment or edit) */}
              {(shownTray?.pendingHl || shownTray?.editingId != null) && (
                <div>
                  {shownTray?.pendingHl && <div className="ws-cm-quote">&ldquo;{shownTray.pendingHl.quote}&rdquo;</div>}
                  {shownEditing && <div className="ws-cm-quote">&ldquo;{shownEditing.quote}&rdquo;</div>}
                  <div className="ws-ct-ta-wrap">
                    <textarea
                      className="ws-ct-ta"
                      value={shownTray?.text ?? ''}
                      onChange={e => { setTray(t => ({ ...t, text: e.target.value })); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
                      placeholder="Write a comment…"
                      autoFocus
                      rows={1}
                    />
                    <div className="ws-ct-footer">
                      <button className="ws-ct-btn ws-ct-cancel" onClick={cancelTray}>Cancel</button>
                      <button className="ws-ct-btn ws-ct-save" onClick={saveTray}>↵ Save</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Boxes */}
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', scrollbarWidth: 'thin', scrollbarColor: 'var(--color-black) var(--color-off-white)' }}>
          <div style={{ padding: '16px 24px 60px', display: 'flex', flexDirection: 'column', gap: 0 }}>
            {boxes.map((box, i) => (
              <EditorBox
                key={box.id}
                box={box}
                index={i}
                total={boxes.length}
                mode={boxModes[box.id] ?? 'editing'}
                trackedChangesRef={trackedChangesRef}
                isOwner={isOwner}
                remarks={boxRemarks[box.id] || []}
                currentUserId={user?.id || ''}
                author={trackedChangeAuthor}
                isSubscribed={isSubscribed}
                isAdmin={!!profile?.is_admin}
                taskType={task?.type ?? null}
                aiHighThinking={aiHighThinking}
                onAiHighThinkingChange={updateAiHighThinking}
                aiIncludePrompt={aiIncludePrompt}
                onAiIncludePromptChange={updateAiIncludePrompt}
                aiProvider={aiProvider}
                onAiProviderChange={updateAiProvider}
                mayHaveAiJob={mayHaveAiJob}
                onAiBoxBusy={markAiBoxBusy}
                onAiComplete={onAiComplete}
                onCreditsUpdated={setCreditsBalance}
                onSave={saveBox}
                onModeChange={updateMode}
                onMoveUp={() => moveBox(box.id, 'up')}
                onMoveDown={() => moveBox(box.id, 'down')}
                onDelete={() => setConfirmModal({ open: true, title: 'Delete this box?', message: 'This cannot be undone.', onConfirm: () => deleteBox(box.id), danger: true })}
                onAddAfter={() => addBox(box.id)}
                onSpanClick={openSpan}
                onRemarkSave={(text) => createRemark(box.id, text)}
                onRemarkUpdate={(id, text) => updateRemark(id, text)}
                onRemarkDelete={(id) => deleteRemark(id)}
                onRegisterFlush={saves.registerFlush}
                onRegisterEditor={(el) => {
                  if (el) {
                    editorRefsMap.current.set(box.id, el)
                    // Link comment hlEl references to live DOM spans, re-anchoring if needed
                    if (commentsLoadedRef.current) {
                      for (const c of commentsRef.current) {
                        if (c.gid === box.id) {
                          // Try existing span first
                          let span = el.querySelector<HTMLSpanElement>(`.cm-hl[data-cid="${c.id}"]`)
                          if (!span && c.quote) {
                            // Span missing — re-anchor from quoted text
                            const anchorData = (c as any).anchorPrefix != null ? c : null
                            span = reanchorComment(el, c.id, c.quote, anchorData?.anchorPrefix, anchorData?.anchorSuffix)
                          }
                          if (span) c.hlEl = span
                        }
                      }
                    }
                    // Tray list depends on DOM ordering — refresh immediately
                    // when an editor (re)mounts (e.g., after Plan → Write switch)
                    // so we don't wait up to 900ms for the poll.
                    bumpTrayTick()
                  } else {
                    editorRefsMap.current.delete(box.id)
                  }
                }}
                onActivate={() => {
                  // Update last-active on focus/click. Clear any manual tray
                  // override so the tray follows the newly-active box.
                  setLastActiveBoxId(box.id)
                  setTrayOverrideBoxId(null)
                  bumpTrayTick()
                }}
                onTitleCommit={commitBoxTitle}
              />
            ))}
          </div>
        </div>
        </>
        )}
      </div>

      {/* ── DIVIDER ───────────────────────────────────────────────────────── */}
      {!isMobile && (
        <div
          style={{ flexShrink: 0, width: 4, height: '100%', background: dragging ? 'var(--color-bright-yellow)' : 'var(--color-black)', cursor: 'col-resize', position: 'relative', zIndex: 50, transition: 'background 0.2s' }}
          onMouseDown={startDrag}
        >
          <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 6, height: 42, background: dragging ? 'var(--color-pink)' : 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 4, transition: 'background 0.2s' }} />
        </div>
      )}

      {/* ── RIGHT PANE ────────────────────────────────────────────────────── */}
      <div
        style={{ flex: 1, display: isMobile && mobileTab !== 'task' ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: isMobile ? 0 : 280 }}
      >
        {/* Tab bar + timer in one row — tighter on mobile so everything fits */}
        <div style={{ display: 'flex', alignItems: 'center', borderBottom: '2px solid var(--color-black)', flexShrink: 0, padding: isMobile ? '0 6px' : '0 16px 0 24px', minHeight: 41, background: 'var(--color-off-white)' }}>
          <PaneTab active={rightTab === 'task'} compact={isMobile} onClick={() => setRightTab('task')}>Task</PaneTab>
          <PaneTab active={rightTab === 'vocab'} compact={isMobile} count={vocabItems.length} onClick={() => setRightTab('vocab')}>Vocab</PaneTab>
          <PaneTab active={rightTab === 'tray'} compact={isMobile} count={trayOrderedItems.length} onClick={() => { setRightTab('tray'); bumpTrayTick() }}>
            {isMobile ? 'Tray' : 'Comment Tray'}
          </PaneTab>
          <PaneTab active={rightTab === 'chat'} compact={isMobile} onClick={() => setRightTab('chat')}>Chat</PaneTab>
          <div style={{ flex: 1 }} />
          {/* Link to task page */}
          {task?.id && (
            <a
              href={`/task/${task.id}`}
              target="_blank"
              rel="noopener noreferrer"
              title="View task page"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 6, color: 'var(--color-black)', background: 'var(--color-white)', border: '2px solid var(--color-black)', marginRight: isMobile ? 4 : 6, flexShrink: 0, transition: 'background 0.15s' }}
              onMouseEnter={e => { (e.currentTarget as HTMLAnchorElement).style.background = 'var(--color-bright-yellow)' }}
              onMouseLeave={e => { (e.currentTarget as HTMLAnchorElement).style.background = 'var(--color-white)' }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                <polyline points="15 3 21 3 21 9"/>
                <line x1="10" y1="14" x2="21" y2="3"/>
              </svg>
            </a>
          )}
          <WorkspaceTimer compact={isMobile} />
        </div>

        {/* Scrollable content area — tab bar above stays frozen. The chat
            panel fills this area exactly and scrolls its list and thread
            itself, so this area doesn't scroll in the chat tab: otherwise the
            panel's slide-in animation (it starts 20px low) briefly overflowed
            it, flashed a scrollbar and re-wrapped the text. The other tabs
            keep the scrollbar's space reserved: the chart scales with the
            width, so a scrollbar appearing could shrink it out of overflow
            and make the scrollbar flicker on and off. */}
        <div style={{ flex: 1, overflowY: rightTab === 'chat' ? 'hidden' : 'auto', overflowX: 'hidden', scrollbarGutter: rightTab === 'chat' ? 'auto' : 'stable', scrollbarWidth: 'thin', scrollbarColor: 'var(--color-black) var(--color-off-white)' }}>

        <TaskPanel
          task={task}
          visible={rightTab === 'task'}
          sourceTaskId={project.source_task_id}
          hasNewerVersion={!!latestVersion}
          onUpdateQuestion={() => setShowQuestionUpdateModal(true)}
        />

        {rightTab === 'vocab' && (
          <VocabPanel
            items={vocabItems}
            onToggle={item => handleToggleVocabEnabled(item.id, !item.enabled)}
            onEdit={item => { setEditingVocabItem(item); setVocabModal({ phrase: item.phrase, blockText: '' }) }}
            onRemove={item => setConfirmModal({ open: true, title: 'Remove this vocab entry?', message: 'This will permanently remove this vocabulary entry.', onConfirm: () => handleDeleteVocab(item.id), danger: true })}
          />
        )}

        {rightTab === 'tray' && (
          <CommentTrayPanel
            boxes={boxes}
            selectedBoxId={traySelectedBoxId}
            items={trayOrderedItems}
            highlightId={trayHighlightId}
            onSelectBox={selectTrayBox}
            onOpenItem={openTrayItem}
          />
        )}

        {/* Always mounted, so the chat keeps its conversations (and a reply
            still streaming) while another tab is open. */}
        <ChatPanel
          visible={rightTab === 'chat'}
          ref={chatPanelRef}
          boxes={boxes.map(b => ({ id: b.id, title: b.title || '' }))}
          selectedBoxId={traySelectedBoxId}
          isSubscribed={isSubscribed}
          creditsBalance={creditsBalance}
          taskType={task?.type === 'task1' || task?.type === 'task2' ? task.type : null}
          getBaseContext={getChatBaseContext}
          onSelectBox={(id) => { setTrayOverrideBoxId(id); setLastActiveBoxId(id) }}
          onCreditsUpdated={setCreditsBalance}
          onStateChange={setChatState}
        />

        </div>{/* end scrollable content */}
      </div>

      {/* ── SELECTION POPUP ───────────────────────────────────────────────── */}
      {selPopPos && (
        <div ref={selPopRef} className="ws-sel-pop show" style={{ left: selPopPos.x, top: selPopPos.y }}>
          <button className="ws-sp-btn" onClick={addCommentFromSelection}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            Comment
          </button>
          <div style={{ width: 2, background: 'var(--color-black)', margin: '3px 2px' }} />
          <button className="ws-sp-btn" onClick={addToVocab}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            Add to Vocab
          </button>
        </div>
      )}

      {/* ── MOBILE TAB BAR ────────────────────────────────────────────────── */}
      {isMobile && (
        <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 200, height: 56, display: 'flex', background: 'var(--color-white)', borderTop: '2px solid var(--color-black)' }}>
          <button onClick={() => setMobileTab('write')} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, color: mobileTab === 'write' ? 'var(--color-black)' : 'var(--dim)', background: mobileTab === 'write' ? 'var(--color-bright-yellow)' : 'none', border: 'none', cursor: 'pointer' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            <span style={{ fontSize: 11, fontWeight: 800, fontFamily: 'Manrope,sans-serif' }}>Write</span>
          </button>
          <div style={{ width: 2, background: 'var(--color-black)' }} />
          <button onClick={() => setMobileTab('task')} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, color: mobileTab === 'task' ? 'var(--color-black)' : 'var(--dim)', background: mobileTab === 'task' ? 'var(--color-bright-yellow)' : 'none', border: 'none', cursor: 'pointer' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            <span style={{ fontSize: 11, fontWeight: 800, fontFamily: 'Manrope,sans-serif' }}>Task</span>
          </button>
        </div>
      )}

      {/* ── MODALS ────────────────────────────────────────────────────────── */}
      {showContributorModal && project && (
        <ContributorModal
          isOwner={isOwner}
          projectId={project.id}
          onClose={() => setShowContributorModal(false)}
          onChanged={refreshMembers}
        />
      )}

      <ConfirmModal
        open={confirmModal.open}
        onClose={() => setConfirmModal(p => ({ ...p, open: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText ?? (confirmModal.danger ? 'Delete' : 'Confirm')}
        danger={confirmModal.danger}
      />

      {/* Duplicate-title guard */}
      {duplicateTitleModal.open && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)' }}
          onClick={e => { if (e.target === e.currentTarget) setDuplicateTitleModal({ open: false, title: '' }) }}>
          <div style={{ width: 420, maxWidth: '90vw', background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 16, padding: 28, boxShadow: 'var(--nb-shadow-lg)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-red)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--color-black)' }}>Duplicate title</div>
            </div>
            <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', lineHeight: 1.7, marginBottom: 22 }}>
              Another writing box in this workspace is already titled <strong style={{ color: 'var(--color-black)' }}>&ldquo;{duplicateTitleModal.title}&rdquo;</strong>. Titles must be unique so the Comment Tray can identify each box unambiguously.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                onClick={() => setDuplicateTitleModal({ open: false, title: '' })}
                style={{ padding: '8px 18px', borderRadius: 8, border: '2px solid var(--color-black)', background: 'var(--amber)', color: 'var(--color-black)', fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'Manrope,sans-serif', boxShadow: 'var(--nb-shadow-sm)' }}
              >Got it</button>
            </div>
          </div>
        </div>
      )}

      {/* Question version update modal */}
      {showQuestionUpdateModal && latestVersion && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)' }}
          onClick={e => { if (e.target === e.currentTarget) setShowQuestionUpdateModal(false) }}>
          <div style={{ width: 420, maxWidth: '90vw', background: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 16, padding: 28, boxShadow: 'var(--nb-shadow-lg)' }}>
            <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--color-black)', marginBottom: 10 }}>Update workspace question?</div>
            <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', lineHeight: 1.7, marginBottom: 22 }}>
              This will replace the question displayed in your workspace with the latest version. Your writing will not be affected.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                onClick={() => setShowQuestionUpdateModal(false)}
                style={{ padding: '8px 18px', borderRadius: 8, border: '2px solid var(--color-black)', background: 'var(--color-white)', color: 'var(--color-black)', fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'Manrope,sans-serif' }}
              >Discard</button>
              <button
                onClick={updateQuestionToLatest}
                disabled={updatingQuestion}
                style={{ padding: '8px 18px', borderRadius: 8, border: '2px solid var(--color-black)', background: 'var(--color-teal)', color: 'var(--color-white)', fontSize: 13, fontWeight: 800, cursor: updatingQuestion ? 'wait' : 'pointer', fontFamily: 'Manrope,sans-serif', opacity: updatingQuestion ? 0.7 : 1 }}
              >{updatingQuestion ? 'Updating…' : 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Vocab modal */}
      {vocabModal && (
        <VocabModal
          phrase={vocabModal.phrase}
          blockText={vocabModal.blockText}
          existingItem={editingVocabItem ?? undefined}
          onSave={handleSaveVocab}
          onDiscard={() => { setVocabModal(null); setEditingVocabItem(null) }}
        />
      )}
    </>
  )

  // ── Render: observer mode wraps the workspace body in a flex column so
  // the admin banner takes its own row above and pushes the panes below.
  // Non-observer keeps the original flat layout (no wrapper, no banner)
  // to minimise the chance of subtle UI regressions for normal users. */
  if (isObserver) {
    return (
      <div
        className="ws-observer"
        style={{ position: 'fixed', inset: 0, top: 80, display: 'flex', flexDirection: 'column', overflow: 'hidden', bottom: isMobile ? 56 : 0 }}
      >
        <div
          style={{
            flexShrink: 0, padding: '7px 16px',
            background: 'var(--color-lavender)',
            borderBottom: '2px solid var(--color-black)',
            color: 'var(--color-black)', fontSize: 12, fontWeight: 700, letterSpacing: '0.5px',
            display: 'flex', alignItems: 'center', gap: 12,
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
          </svg>
          <span style={{ fontWeight: 600 }}>Observing as admin · read-only · invisible to members</span>
          <span style={{ flex: 1 }} />
          {wsLock.holder ? (
            <span>Currently locked by <strong>{wsLock.holder.name || wsLock.holder.email || 'unknown'}</strong></span>
          ) : (
            <span style={{ opacity: 0.7 }}>Workspace vacant</span>
          )}
        </div>
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
          {workspaceBody}
        </div>
      </div>
    )
  }

  return (
    <div style={{ position: 'fixed', inset: 0, top: 80, display: 'flex', overflow: 'hidden', bottom: isMobile ? 56 : 0 }}>
      {workspaceBody}
    </div>
  )
}
