'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/components/auth/AuthProvider'
import { useToast } from '@/components/ui/Toast'
import Sidebar from '@/components/layout/Sidebar'
import Loading from '@/components/ui/Loading'
import AccessDenied, { SignInRequired } from '@/components/ui/AccessDenied'
import Modal, { ConfirmModal } from '@/components/ui/Modal'
import Link from 'next/link'
import type { Class, ClassMember, Task, Profile, Project } from '@/types/database'
import UserSearchInput from '@/components/ui/UserSearchInput'

// ── helpers ──────────────────────────────────────────────────────────────────

function formatLastEdited(dateStr: string) {
  const d = new Date(dateStr)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  if (diff > 365 * 86_400_000) opts.year = 'numeric'
  return (
    d.toLocaleDateString('en-US', opts) +
    ', ' +
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  )
}

type MemberWithProfile = ClassMember & { user: Profile }
type TaskWithProjects = Task & { writing_projects: (Project & { creator?: Profile })[] }

// ── component ─────────────────────────────────────────────────────────────────

export default function ClassPage() {
  const params = useParams()
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const { toast } = useToast()
  const supabase = createClient()

  const [cls, setCls] = useState<Class | null>(null)
  const [members, setMembers] = useState<MemberWithProfile[]>([])
  const [classTasks, setClassTasks] = useState<TaskWithProjects[]>([])
  const [loading, setLoading] = useState(true)
  const [accessDenied, setAccessDenied] = useState(false)
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set())
  const dragItem = useRef<number | null>(null)
  const dragOverItem = useRef<number | null>(null)

  // Confirm modal (shared)
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean; title: string; message?: string
    confirmText?: string; danger?: boolean; onConfirm: () => void
  }>({ open: false, title: '', onConfirm: () => {} })

  const showConfirm = (opts: Omit<typeof confirmModal, 'open'>) =>
    setConfirmModal({ open: true, ...opts })
  const closeConfirm = () => setConfirmModal(p => ({ ...p, open: false }))

  // Modals
  const [addStudentOpen, setAddStudentOpen] = useState(false)
  const [addCoTeacherOpen, setAddCoTeacherOpen] = useState(false)
  const [addTaskOpen, setAddTaskOpen] = useState(false)
  const [addingStudent, setAddingStudent] = useState(false)
  const [addingCoTeacher, setAddingCoTeacher] = useState(false)
  const [pendingTasks, setPendingTasks] = useState<Task[]>([])
  const [taskSearchQuery, setTaskSearchQuery] = useState('')
  const [taskSearchResults, setTaskSearchResults] = useState<Task[]>([])
  const [assigningTasks, setAssigningTasks] = useState(false)

  // Derived roles
  const teachers = members.filter(m => m.role === 'teacher')
  const students = members.filter(m => m.role === 'student')
  const isCreator = cls?.creator_id === user?.id
  const isTeacher = isCreator || members.some(m => m.user_id === user?.id && m.role === 'teacher')
  const isMember = members.some(m => m.user_id === user?.id)

  // ── fetch ──────────────────────────────────────────────────────────────────

  const fetchClass = useCallback(async () => {
    if (!params.id || !user) return

    // Force the client to hydrate its JWT from storage before making any
    // queries. Without this, a freshly-created (non-singleton) client sends
    // requests before its auth state is loaded, auth.uid() returns null in
    // the DB, and RLS filters out every row — showing "Start Work" / "Not
    // started" even when a workspace exists.
    await supabase.auth.getSession()

    const { data: classData } = await supabase
      .from('classes')
      .select('*')
      .eq('id', params.id as string)
      .single()

    if (!classData) {
      setAccessDenied(true); setLoading(false)
      return
    }

    // Fetch members with profiles — also used as membership check
    const { data: membersData } = await supabase
      .from('class_members')
      .select('*, user:profiles(*)')
      .eq('class_id', params.id as string)

    const memberList = (membersData || []) as MemberWithProfile[]

    // Verify caller is the creator or a class member before exposing data
    const isCreatorOrMember = classData.creator_id === user.id || memberList.some(m => m.user_id === user.id)
    if (!isCreatorOrMember) {
      setAccessDenied(true); setLoading(false)
      return
    }

    setCls(classData)
    setMembers(memberList)

    // Fetch assigned tasks ordered by sort_order
    const { data: taskLinks } = await supabase
      .from('class_tasks')
      .select('task_id, sort_order, tasks(*)')
      .eq('class_id', params.id as string)
      .order('sort_order', { ascending: true })

    const sortOrderMap: Record<string, number> = {}
    ;(taskLinks || []).forEach((t: any) => { sortOrderMap[t.task_id] = t.sort_order ?? 0 })

    const tasks = (taskLinks || []).map((t: any) => t.tasks).filter(Boolean) as Task[]

    // For each task, fetch class writing projects (all students' workspaces)
    const tasksWithProjects = await Promise.all(
      tasks.map(async (task: Task) => {
        const { data: projects } = await supabase
          .from('projects')
          .select('*, creator:profiles!projects_creator_id_fkey(*)')
          .eq('source_task_id', task.id)
          .eq('class_id', params.id as string)
          .eq('type', 'writing')
        return { ...task, writing_projects: projects || [], _sort_order: sortOrderMap[task.id] ?? 0 } as TaskWithProjects & { _sort_order: number }
      })
    )
    tasksWithProjects.sort((a: any, b: any) => a._sort_order - b._sort_order)

    // Merge with existing state so realtime-added projects aren't wiped by a re-fetch
    setClassTasks(prev => {
      if (!prev.length) return tasksWithProjects
      return tasksWithProjects.map(newTask => {
        const prevTask = prev.find(t => t.id === newTask.id)
        if (!prevTask) return newTask
        const merged = [...newTask.writing_projects]
        for (const pp of prevTask.writing_projects) {
          if (!merged.some(np => np.id === pp.id)) merged.push(pp)
        }
        return { ...newTask, writing_projects: merged }
      })
    })
    // Default: expand all tasks (only on first load)
    setExpandedTasks(prev => prev.size ? prev : new Set(tasks.map(t => t.id)))
    setLoading(false)
  }, [params.id, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchClass() }, [fetchClass])

  // Handle unauthenticated users — fetchClass bails with `if (!user) return`,
  // so we need a separate check once auth loading is resolved.
  useEffect(() => {
    if (!authLoading && !user) { setAccessDenied(true); setLoading(false) }
  }, [authLoading, user])

  // Keep a stable ref to fetchClass so realtime/visibility handlers can
  // call the latest version without needing to be in their dependency arrays.
  const fetchClassRef = useRef(fetchClass)
  useEffect(() => { fetchClassRef.current = fetchClass }, [fetchClass])

  // ── realtime: watch for new student workspaces ─────────────────────────────
  // When a student's project INSERT fires, re-fetch from the DB instead of
  // patching state from the payload. This guarantees the teacher always sees
  // the authoritative DB state rather than a partial realtime snapshot.
  // A 400 ms delay lets the full transaction (including project_contributors
  // inserts) commit before we read it back.

  useEffect(() => {
    if (!cls) return

    const channel = supabase
      .channel(`class-projects-${cls.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'projects',
          filter: `class_id=eq.${cls.id}`,
        },
        () => {
          setTimeout(() => fetchClassRef.current(), 400)
        },
      )
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [cls?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── visibility: re-fetch when teacher returns to the tab ──────────────────
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchClassRef.current()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // ── task search ────────────────────────────────────────────────────────────

  const searchTasks = async (q: string) => {
    setTaskSearchQuery(q)
    if (!q.trim()) { setTaskSearchResults([]); return }

    const trimmed = q.trim()
    const likePattern = `%${trimmed.split(/\s+/).filter(Boolean).join('%')}%`

    // Run short_id exact match + prompt keyword match in parallel,
    // then merge and deduplicate (same approach as the homepage search bar).
    const [{ data: byId }, { data: byText }] = await Promise.all([
      supabase
        .from('tasks')
        .select('*')
        .ilike('short_id', trimmed)
        .limit(4),
      supabase
        .from('tasks')
        .select('*')
        .ilike('prompt', likePattern)
        .limit(8),
    ])

    const seen = new Set<string>()
    const merged: Task[] = []
    for (const t of [...(byId ?? [] as Task[]), ...(byText ?? [] as Task[])]) {
      if (!seen.has(t.id)) { seen.add(t.id); merged.push(t) }
    }
    setTaskSearchResults(merged.slice(0, 10))
  }

  // ── assign pending tasks ───────────────────────────────────────────────────

  const handleAssignPendingTasks = async () => {
    if (!cls || pendingTasks.length === 0) return
    setAssigningTasks(true)

    const baseOrder = classTasks.length
    const inserts = pendingTasks.map((task, i) => ({
      class_id: cls.id,
      task_id: task.id,
      sort_order: baseOrder + i,
    }))

    const { error } = await supabase.from('class_tasks').insert(inserts)

    if (error) {
      toast('Failed to assign tasks', 'error')
    } else {
      const newTasks = pendingTasks.map(t => ({ ...t, writing_projects: [] })) as TaskWithProjects[]
      setClassTasks(prev => [...prev, ...newTasks])
      setExpandedTasks(prev => {
        const next = new Set(prev)
        pendingTasks.forEach(t => next.add(t.id))
        return next
      })
      toast(`${pendingTasks.length} task${pendingTasks.length > 1 ? 's' : ''} assigned!`)
      setAddTaskOpen(false)
      setPendingTasks([])
      setTaskSearchQuery('')
      setTaskSearchResults([])
    }
    setAssigningTasks(false)
  }

  // ── remove task ────────────────────────────────────────────────────────────

  const handleRemoveTask = (task: TaskWithProjects) => {
    showConfirm({
      title: 'Remove task from class?',
      message: 'Existing student workspaces will be preserved.',
      confirmText: 'Remove Task',
      danger: true,
      onConfirm: async () => {
        if (!cls) return
        const { error } = await supabase
          .from('class_tasks')
          .delete()
          .eq('class_id', cls.id)
          .eq('task_id', task.id)
        if (error) { toast('Failed to remove task', 'error'); return }
        setClassTasks(prev => prev.filter(t => t.id !== task.id))
        toast('Task removed')
      },
    })
  }

  // ── reorder tasks ──────────────────────────────────────────────────────────

  const handleDragEnd = async () => {
    if (dragItem.current === null || dragOverItem.current === null) return
    if (dragItem.current === dragOverItem.current) { dragItem.current = null; dragOverItem.current = null; return }

    const reordered = [...classTasks]
    const [moved] = reordered.splice(dragItem.current, 1)
    reordered.splice(dragOverItem.current, 0, moved)
    dragItem.current = null
    dragOverItem.current = null

    setClassTasks(reordered)

    if (!cls) return
    await Promise.all(
      reordered.map((task, idx) =>
        supabase
          .from('class_tasks')
          .update({ sort_order: idx })
          .eq('class_id', cls.id)
          .eq('task_id', task.id)
      )
    )
  }

  // ── add student ────────────────────────────────────────────────────────────

  const addStudent = async (userId: string) => {
    if (!cls) return
    if (userId === cls.creator_id || members.some(m => m.user_id === userId && m.role === 'teacher')) {
      toast('This person is already a teacher in this class', 'error')
      return
    }
    setAddingStudent(true)

    const { error } = await supabase.from('class_members').insert({
      class_id: cls.id,
      user_id: userId,
      role: 'student',
    })

    if (error) {
      toast('Failed to add student', 'error')
      setAddingStudent(false)
      return
    }

    toast('Student added!')
    setAddStudentOpen(false)
    setAddingStudent(false)

    // Refresh members
    const { data } = await supabase
      .from('class_members')
      .select('*, user:profiles(*)')
      .eq('class_id', cls.id)
    setMembers((data || []) as MemberWithProfile[])
  }

  // ── add co-teacher ─────────────────────────────────────────────────────────

  const addCoTeacher = async (userId: string) => {
    if (!cls) return
    if (members.some(m => m.user_id === userId && m.role === 'student')) {
      toast('This person is already a student in this class', 'error')
      return
    }
    setAddingCoTeacher(true)

    const { error } = await supabase.from('class_members').insert({
      class_id: cls.id,
      user_id: userId,
      role: 'teacher',
    })

    if (error) {
      toast('Failed to add co-teacher', 'error')
      setAddingCoTeacher(false)
      return
    }

    toast('Co-teacher added!')
    setAddCoTeacherOpen(false)
    setAddingCoTeacher(false)

    const { data } = await supabase
      .from('class_members')
      .select('*, user:profiles(*)')
      .eq('class_id', cls.id)
    setMembers((data || []) as MemberWithProfile[])
  }

  // ── remove student ─────────────────────────────────────────────────────────

  const removeStudent = (member: MemberWithProfile) => {
    showConfirm({
      title: `Remove ${member.user?.display_name || 'this student'}?`,
      message: 'They will lose access to this class. Their existing workspaces will be preserved.',
      confirmText: 'Remove Student',
      danger: true,
      onConfirm: async () => {
        if (!cls) return
        const { error } = await supabase
          .from('class_members')
          .delete()
          .eq('class_id', cls.id)
          .eq('user_id', member.user_id)
        if (error) { toast('Failed to remove student', 'error'); return }
        setMembers(prev => prev.filter(m => m.user_id !== member.user_id))
        toast('Student removed')
      },
    })
  }

  // ── leave class ────────────────────────────────────────────────────────────

  const handleLeaveClass = () => {
    showConfirm({
      title: 'Leave this class?',
      message: 'You will no longer have access to this class. Your existing workspaces will be preserved.',
      confirmText: 'Leave Class',
      danger: true,
      onConfirm: async () => {
        if (!cls || !user) return
        const { error } = await supabase
          .from('class_members')
          .delete()
          .eq('class_id', cls.id)
          .eq('user_id', user.id)
        if (error) { toast('Failed to leave class', 'error'); return }
        toast('You have left the class')
        router.push('/dashboard')
      },
    })
  }

  // ── delete class ───────────────────────────────────────────────────────────

  const handleDeleteClass = () => {
    if (!cls) return
    showConfirm({
      title: `Delete "${cls.name}"?`,
      message: 'This cannot be undone. All class data will be removed, but student workspaces will be preserved.',
      confirmText: 'Delete Class',
      danger: true,
      onConfirm: async () => {
        const { error } = await supabase
          .from('classes')
          .delete()
          .eq('id', cls.id)
        if (error) { toast('Failed to delete class', 'error'); return }
        toast('Class deleted')
        router.push('/dashboard')
      },
    })
  }

  // ── start writing ──────────────────────────────────────────────────────────

  const handleStartWriting = async (task: Task) => {
    if (!user || !cls) return

    const teacherIds = teachers.map(t => t.user_id).filter(id => id !== user.id)

    // If the student already has a workspace rooted in THIS class for this task,
    // don't create a duplicate — just navigate to it.
    // (A project created from the task page has a different class_id / null and
    // is intentionally kept separate; class assignments always get their own instance.)
    const { data: existing } = await supabase
      .from('projects')
      .select('id')
      .eq('source_task_id', task.id)
      .eq('creator_id', user.id)
      .eq('class_id', cls.id)
      .eq('type', 'writing')
      .maybeSingle()

    if (existing) {
      router.push(`/write/${existing.id}`)
      return
    }

    const { data: project, error } = await supabase
      .from('projects')
      .insert({
        type: 'writing',
        source_task_id: task.id,
        creator_id: user.id,
        class_id: cls.id,
      })
      .select()
      .single()

    if (error || !project) {
      toast('Failed to start writing', 'error')
      return
    }

    // Student is owner
    await supabase.from('project_contributors').insert({
      project_id: project.id,
      user_id: user.id,
      role: 'owner',
    })

    // Add ALL teachers as contributors (up to 2 teachers = max 3 workspace members total)
    for (const teacherId of teacherIds) {
      await supabase.from('project_contributors').insert({
        project_id: project.id,
        user_id: teacherId,
        role: 'contributor',
      })
    }

    // Create first writing box
    await supabase.from('writing_boxes').insert({
      project_id: project.id,
      box_order: 0,
    })

    // Immediately reflect the new workspace in local state so the student
    // sees "Open" right away and the teacher's realtime subscription picks
    // it up — don't wait for a re-fetch.
    setClassTasks(prev => prev.map(t => {
      if (t.id !== task.id) return t
      if (t.writing_projects.some(p => p.id === project.id)) return t
      return { ...t, writing_projects: [...t.writing_projects, project] }
    }))

    router.push(`/write/${project.id}`)
  }

  // ── toggle expand ──────────────────────────────────────────────────────────

  const toggleTask = (taskId: string) => {
    setExpandedTasks(prev => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  // ── close task modal helpers ───────────────────────────────────────────────

  const closeTaskModal = () => {
    setAddTaskOpen(false)
    setPendingTasks([])
    setTaskSearchQuery('')
    setTaskSearchResults([])
  }

  // ── render ─────────────────────────────────────────────────────────────────

  if (loading && !accessDenied) {
    return (
      <div className="flex">
        <Sidebar />
        <div className="flex-1 lg:ml-64"><Loading /></div>
      </div>
    )
  }

  if (accessDenied) return !user ? <SignInRequired /> : <AccessDenied />
  if (!cls) return null

  return (
    <div className="flex">
      <Sidebar />
      <div className="flex-1 lg:ml-64 min-w-0">
        <div className="page-container pt-4 md:pt-8 pb-20">
          <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25, 1, 0.5, 1) both' }}>

            {/* ── Header ──────────────────────────────────────────────────── */}
            <div className="flex items-start justify-between mb-4 md:mb-8 gap-3 flex-wrap">
              <div className="min-w-0 w-full md:w-auto">
                <div className="flex items-center gap-2 md:gap-3 mb-1.5 md:mb-2 min-w-0">
                  <button
                    onClick={() => router.push('/dashboard')}
                    className="text-dim hover:text-text transition-colors shrink-0"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="md:w-5 md:h-5">
                      <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
                    </svg>
                  </button>
                  <h1 className="text-lg md:text-2xl font-bold truncate min-w-0 flex-1">{cls.name}</h1>
                  <span className="badge badge-dim text-[9px] md:text-[10px] font-mono shrink-0">{cls.short_id}</span>
                </div>
                {cls.description && (
                  <p className="text-xs md:text-sm text-dim ml-6 md:ml-8 break-words">{cls.description}</p>
                )}
              </div>

              <div className="flex gap-1.5 md:gap-2 flex-wrap w-full md:w-auto">
                {/* Creator actions */}
                {isCreator && (
                  <>
                    <button
                      onClick={() => setAddStudentOpen(true)}
                      className="btn-secondary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2 flex items-center gap-1.5 md:gap-2"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="md:w-[14px] md:h-[14px]">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/>
                        <line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>
                      </svg>
                      <span className="md:hidden">Student</span>
                      <span className="hidden md:inline">Add Student</span>
                    </button>
                    {teachers.length < 2 && (
                      <button
                        onClick={() => setAddCoTeacherOpen(true)}
                        className="btn-secondary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2 flex items-center gap-1.5 md:gap-2"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="md:w-[14px] md:h-[14px]">
                          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
                          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                          <line x1="22" y1="10" x2="22" y2="16"/><line x1="19" y1="13" x2="25" y2="13"/>
                        </svg>
                        <span className="md:hidden">Co-Teacher</span>
                        <span className="hidden md:inline">Add Co-Teacher</span>
                      </button>
                    )}
                    <button
                      onClick={() => setAddTaskOpen(true)}
                      className="btn-primary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2 flex items-center gap-1.5 md:gap-2"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="md:w-[14px] md:h-[14px]">
                        <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                      </svg>
                      <span className="md:hidden">Tasks</span>
                      <span className="hidden md:inline">Add Tasks</span>
                    </button>
                    <button
                      onClick={handleLeaveClass}
                      className="btn-secondary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2"
                    >
                      Leave
                    </button>
                    <button
                      onClick={handleDeleteClass}
                      className="btn-danger max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2"
                    >
                      Delete
                    </button>
                  </>
                )}

                {/* Secondary teacher actions */}
                {isTeacher && !isCreator && (
                  <>
                    <button
                      onClick={() => setAddTaskOpen(true)}
                      className="btn-primary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2 flex items-center gap-1.5 md:gap-2"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="md:w-[14px] md:h-[14px]">
                        <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                      </svg>
                      <span className="md:hidden">Tasks</span>
                      <span className="hidden md:inline">Add Tasks</span>
                    </button>
                    <button
                      onClick={handleLeaveClass}
                      className="btn-danger max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2"
                    >
                      Leave Class
                    </button>
                  </>
                )}

                {/* Student actions */}
                {!isTeacher && isMember && (
                  <button
                    onClick={handleLeaveClass}
                    className="btn-secondary max-md:!text-[11px] max-md:!px-2.5 max-md:!py-1.5 text-xs px-4 py-2"
                  >
                    Leave Class
                  </button>
                )}
              </div>
            </div>

            {/* ── Members Summary ──────────────────────────────────────────── */}
            <div className="glass-card-flat p-3 md:p-5 mb-4 md:mb-8">
              <div className="flex items-start gap-4 md:gap-6 flex-wrap">
                {/* Teachers */}
                <div className="min-w-0">
                  <span className="text-[10px] font-bold tracking-[2px] uppercase text-dim">Teachers</span>
                  <div className="flex flex-col gap-1.5 mt-2">
                    {teachers.map(t => (
                      <div key={t.user_id} className="flex items-center gap-2">
                        {t.user?.avatar_url ? (
                          <img
                            src={t.user.avatar_url}
                            alt=""
                            className="w-6 h-6 rounded-full shrink-0"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-[rgba(239,157,106,0.2)] flex items-center justify-center text-[10px] text-amber font-bold shrink-0">
                            {t.user?.display_name?.[0]}
                          </div>
                        )}
                        <span className="text-sm text-text truncate">{t.user?.display_name}</span>
                        {t.user_id === cls.creator_id ? (
                          <span className="badge badge-amber text-[9px] shrink-0">Primary</span>
                        ) : (
                          <span className="badge badge-dim text-[9px] shrink-0">Co-Teacher</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="w-px self-stretch bg-[rgba(255,255,255,0.06)] hidden md:block" />

                {/* Students count */}
                <div>
                  <span className="text-[10px] font-bold tracking-[2px] uppercase text-dim">Students</span>
                  <p className="text-sm text-text mt-2">{students.length} enrolled</p>
                </div>
              </div>

              {/* Student list (teachers only) */}
              {isTeacher && students.length > 0 && (
                <div className="border-t border-[rgba(255,255,255,0.06)] pt-3 mt-4">
                  <div className="text-[10px] font-bold tracking-[2px] uppercase text-dim mb-2">Enrolled Students</div>
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {students.map(s => (
                      <div
                        key={s.user_id}
                        className="flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-[rgba(255,255,255,0.03)] transition-all"
                      >
                        {s.user?.avatar_url ? (
                          <img src={s.user.avatar_url} alt="" className="w-6 h-6 rounded-full shrink-0" referrerPolicy="no-referrer" />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-[rgba(255,255,255,0.06)] flex items-center justify-center text-[10px] font-bold text-dim shrink-0">
                            {s.user?.display_name?.[0]}
                          </div>
                        )}
                        <span className="text-sm text-text flex-1 truncate">{s.user?.display_name}</span>
                        <span className="text-[10px] text-dim truncate hidden md:block">{s.user?.email}</span>
                        {isCreator && (
                          <button
                            onClick={() => removeStudent(s)}
                            className="text-dim hover:text-[#e76a6a] transition-colors shrink-0 p-1"
                            title="Remove student"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                            </svg>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* ── Tasks ────────────────────────────────────────────────────── */}
            <div className="section-hdr">Assigned Tasks</div>

            {classTasks.length === 0 ? (
              <div className="empty-state py-12">
                <p className="text-sm text-dim">
                  {isTeacher
                    ? 'No tasks assigned yet. Click "Add Tasks" to get started.'
                    : 'No tasks have been assigned yet.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {classTasks.map((task, idx) => {
                  const isExpanded = expandedTasks.has(task.id)
                  return (
                    <div
                      key={task.id}
                      className="glass-card-flat overflow-hidden"
                      draggable={isTeacher}
                      onDragStart={() => { dragItem.current = idx }}
                      onDragEnter={() => { dragOverItem.current = idx }}
                      onDragEnd={handleDragEnd}
                      onDragOver={e => e.preventDefault()}
                      style={{ cursor: isTeacher ? 'grab' : undefined }}
                    >
                      {/* Task header row */}
                      <div className="p-2.5 md:p-4 flex items-center gap-1.5 md:gap-3">
                        {/* Drag handle (teacher only) */}
                        {isTeacher && (
                          <div className="text-dim/30 hover:text-dim/70 transition-colors shrink-0 cursor-grab" title="Drag to reorder">
                            <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
                              <circle cx="4" cy="3" r="1.5"/><circle cx="8" cy="3" r="1.5"/>
                              <circle cx="4" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/>
                              <circle cx="4" cy="13" r="1.5"/><circle cx="8" cy="13" r="1.5"/>
                            </svg>
                          </div>
                        )}
                        {/* Expand/collapse toggle */}
                        <button
                          onClick={() => toggleTask(task.id)}
                          className="text-dim hover:text-text transition-colors shrink-0"
                          title={isExpanded ? 'Collapse' : 'Expand'}
                        >
                          <svg
                            width="16" height="16" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                            style={{ transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
                          >
                            <polyline points="9 18 15 12 9 6"/>
                          </svg>
                        </button>

                        {/* Task type badge + prompt */}
                        <div className="flex items-center gap-1.5 md:gap-2 flex-1 min-w-0">
                          <span className={`badge text-[9px] md:text-[10px] shrink-0 ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                            {task.type === 'task1' ? 'T1' : 'T2'}
                          </span>
                          <span className="text-xs md:text-sm font-medium text-text truncate">
                            {task.prompt.length > 90 ? task.prompt.slice(0, 90) + '…' : task.prompt}
                          </span>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
                          <Link
                            href={`/task/${task.id}`}
                            className="text-[11px] md:text-xs text-dim hover:text-amber transition-colors"
                            onClick={e => e.stopPropagation()}
                          >
                            View →
                          </Link>
                          {isTeacher && (
                            <button
                              onClick={() => handleRemoveTask(task)}
                              className="text-dim hover:text-[#e76a6a] transition-colors p-1"
                              title="Remove task from class"
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                <polyline points="3 6 5 6 21 6"/>
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                                <path d="M10 11v6"/><path d="M14 11v6"/>
                                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                              </svg>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Expandable student tree */}
                      {isExpanded && (
                        <div className="border-t border-[rgba(255,255,255,0.06)] px-2.5 md:px-4 py-2.5 md:py-3">
                          {students.length === 0 ? (
                            <p className="text-xs text-dim/50 italic py-1">No students enrolled yet</p>
                          ) : (
                            <div className="space-y-1.5">
                              {students.map(student => {
                                const workspace = task.writing_projects.find(
                                  p => p.creator_id === student.user_id
                                )
                                const isActive = !!workspace
                                const isMe = student.user_id === user?.id

                                return (
                                  <div
                                    key={student.user_id}
                                    className="flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-[rgba(255,255,255,0.03)] transition-all"
                                  >
                                    {/* Active / inactive indicator */}
                                    <div
                                      className="shrink-0 w-2 h-2 rounded-full"
                                      style={{
                                        background: isActive
                                          ? 'var(--teal)'
                                          : 'rgba(255,255,255,0.15)',
                                      }}
                                    />

                                    {/* Avatar */}
                                    {student.user?.avatar_url ? (
                                      <img
                                        src={student.user.avatar_url}
                                        alt=""
                                        className="w-7 h-7 rounded-full shrink-0"
                                        referrerPolicy="no-referrer"
                                      />
                                    ) : (
                                      <div className="w-7 h-7 rounded-full bg-[rgba(255,255,255,0.06)] flex items-center justify-center text-[10px] font-bold text-dim shrink-0">
                                        {student.user?.display_name?.[0]}
                                      </div>
                                    )}

                                    {/* Name */}
                                    <span
                                      className={`text-sm flex-1 truncate ${isActive ? 'text-text' : 'text-dim'}`}
                                    >
                                      {student.user?.display_name}
                                    </span>

                                    {/* State: active workspace */}
                                    {isActive && (
                                      <>
                                        <span className="text-[10px] text-dim/60 shrink-0 hidden md:block">
                                          {formatLastEdited(workspace!.updated_at)}
                                        </span>
                                        {(isMe || isTeacher) ? (
                                          <Link
                                            href={`/write/${workspace!.id}`}
                                            className="badge badge-teal text-[10px] cursor-pointer hover:bg-[rgba(69,188,169,0.25)] transition-all shrink-0"
                                          >
                                            Open →
                                          </Link>
                                        ) : (
                                          <span className="badge badge-teal text-[10px] opacity-50 shrink-0">Active</span>
                                        )}
                                      </>
                                    )}

                                    {/* State: not started */}
                                    {!isActive && (
                                      isMe && !isTeacher ? (
                                        <button
                                          onClick={() => handleStartWriting(task)}
                                          className="btn-primary text-xs px-3 py-1.5 shrink-0"
                                        >
                                          Start Work
                                        </button>
                                      ) : (
                                        <span className="badge badge-dim text-[10px] shrink-0">Not started</span>
                                      )
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Confirm Modal (shared) ────────────────────────────────────────── */}
      <ConfirmModal
        open={confirmModal.open}
        onClose={closeConfirm}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText}
        danger={confirmModal.danger}
      />

      {/* ── Add Student Modal ──────────────────────────────────────────────── */}
      <Modal open={addStudentOpen} onClose={() => setAddStudentOpen(false)}>
        <h3 className="text-lg font-semibold text-text mb-1">Add Student</h3>
        <p className="text-sm text-dim mb-4">Search by email — select a result to add them instantly.</p>
        <UserSearchInput
          excludeIds={[...members.map(m => m.user_id), cls?.creator_id].filter(Boolean) as string[]}
          placeholder="Type a student email…"
          onSelect={u => addStudent(u.id)}
          disabled={addingStudent}
          variant="field"
        />
        <div className="flex justify-end mt-4">
          <button onClick={() => setAddStudentOpen(false)} className="btn-ghost text-sm py-2 px-5">
            Close
          </button>
        </div>
      </Modal>

      {/* ── Add Co-Teacher Modal ───────────────────────────────────────────── */}
      <Modal open={addCoTeacherOpen} onClose={() => setAddCoTeacherOpen(false)}>
        <h3 className="text-lg font-semibold text-text mb-1">Add Co-Teacher</h3>
        <p className="text-sm text-dim mb-4">
          Search by email. The co-teacher can assign tasks and view all student work, but cannot add or remove students.
        </p>
        <UserSearchInput
          excludeIds={members.map(m => m.user_id)}
          placeholder="Type a teacher email…"
          onSelect={u => addCoTeacher(u.id)}
          disabled={addingCoTeacher}
          variant="field"
        />
        <div className="flex justify-end mt-4">
          <button onClick={() => setAddCoTeacherOpen(false)} className="btn-ghost text-sm py-2 px-5">
            Close
          </button>
        </div>
      </Modal>

      {/* ── Add Tasks Modal ────────────────────────────────────────────────── */}
      <Modal open={addTaskOpen} onClose={closeTaskModal}>
        <h3 className="text-lg font-semibold text-text mb-1">Add Tasks</h3>
        <p className="text-sm text-dim mb-4">
          Search for tasks and select them. Hit OK when done.
        </p>

        {/* Search */}
        <input
          value={taskSearchQuery}
          onChange={e => searchTasks(e.target.value)}
          placeholder="Search by ID or keywords…"
          className="input-field mb-3"
          autoFocus
        />

        {/* Results (filtered: exclude already-assigned and pending) */}
        {taskSearchQuery.trim() && taskSearchResults.length > 0 && (
          <div className="space-y-1 max-h-48 overflow-y-auto mb-4">
            {taskSearchResults
              .filter(
                t =>
                  !classTasks.some(ct => ct.id === t.id) &&
                  !pendingTasks.some(pt => pt.id === t.id)
              )
              .map(task => (
                <button
                  key={task.id}
                  onClick={() => setPendingTasks(prev => [...prev, task])}
                  className="w-full text-left p-3 rounded-lg hover:bg-[rgba(255,255,255,0.06)] transition-all"
                >
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className={`badge text-[10px] ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                      {task.type === 'task1' ? 'Task 1' : 'Task 2'}
                    </span>
                    <span className="text-[10px] text-dim font-mono">{task.short_id}</span>
                  </div>
                  <p className="text-sm text-dim line-clamp-2">{task.prompt}</p>
                </button>
              ))}
            {taskSearchResults.filter(
              t =>
                !classTasks.some(ct => ct.id === t.id) &&
                !pendingTasks.some(pt => pt.id === t.id)
            ).length === 0 && (
              <p className="text-xs text-dim/50 italic px-2 py-1">All matching tasks are already added.</p>
            )}
          </div>
        )}

        {taskSearchQuery.trim() && taskSearchResults.length === 0 && (
          <p className="text-xs text-dim/50 italic mb-4">No tasks found.</p>
        )}

        {/* Pending selections */}
        {pendingTasks.length > 0 && (
          <div className="mb-4">
            <div className="text-[10px] font-bold tracking-[2px] uppercase text-dim mb-2">
              Selected ({pendingTasks.length})
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {pendingTasks.map(task => (
                <div
                  key={task.id}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[rgba(255,255,255,0.04)]"
                >
                  <span className={`badge text-[10px] shrink-0 ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
                    {task.type === 'task1' ? 'Task 1' : 'Task 2'}
                  </span>
                  <span className="text-sm text-text flex-1 truncate">
                    {task.prompt.length > 60 ? task.prompt.slice(0, 60) + '…' : task.prompt}
                  </span>
                  <button
                    onClick={() => setPendingTasks(prev => prev.filter(t => t.id !== task.id))}
                    className="text-dim hover:text-[#e76a6a] transition-colors p-1 shrink-0"
                    title="Remove"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-3 justify-end">
          <button onClick={closeTaskModal} className="btn-ghost text-sm py-2 px-5">
            Cancel
          </button>
          <button
            onClick={handleAssignPendingTasks}
            disabled={pendingTasks.length === 0 || assigningTasks}
            className="btn-primary text-sm py-2 px-6"
          >
            {assigningTasks
              ? 'Adding…'
              : pendingTasks.length > 0
                ? `OK (${pendingTasks.length})`
                : 'OK'}
          </button>
        </div>
      </Modal>
    </div>
  )
}
