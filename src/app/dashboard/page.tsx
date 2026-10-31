'use client'

import { useEffect, useRef, useState } from 'react'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/components/auth/AuthProvider'
import Sidebar from '@/components/layout/Sidebar'
import Loading from '@/components/ui/Loading'
import { SignInRequired } from '@/components/ui/AccessDenied'
import Modal, { ConfirmModal } from '@/components/ui/Modal'
import ContributorModal from '@/components/workspace/ContributorModal'
import WritingTab, { type SubTab } from '@/components/dashboard/WritingTab'
import QuestionsTab from '@/components/dashboard/QuestionsTab'
import VocabTab, { INITIAL_VOCAB_VIEW, type VocabView } from '@/components/dashboard/VocabTab'
import { useSortBy } from '@/components/dashboard/sort'
import type { Task, Project, TaskContribution, MiniProfile } from '@/types/database'
import {
  dashboardWriting, dashboardQuestions, dashboardVocab, REREAD_AFTER_MS, readAheadInOrder,
  type DashboardVocab, type KeptPerUser,
} from '@/lib/my-data'
import { countWorkspaceVocab, deleteVocabItem, setVocabEnabled } from '@/lib/vocab'
import { deleteWorkspace } from '@/lib/workspace/project-mutations'
import { deleteTask } from '@/lib/tasks'

type MainTab = 'writing' | 'questions' | 'vocabulary'

const DASHBOARD_LISTS = { writing: dashboardWriting, questions: dashboardQuestions, vocabulary: dashboardVocab }

const MAIN_TABS: { key: MainTab; label: string }[] = [
  { key: 'writing', label: 'My Writing' },
  { key: 'questions', label: 'My Questions' },
  { key: 'vocabulary', label: 'Vocabulary' },
]

// The signed-in user's own things: workspaces, tasks and update requests,
// and saved vocabulary, each tab shown as soon as its own data is here.
export default function DashboardPage() {
  const { user, profile, loading: authLoading } = useAuth()
  const { toast } = useToast()
  const saveFailed = () => toast('Could not save this change. Please try again.', 'error')

  const [mainTab, setMainTab] = useState<MainTab>('writing')
  const [writingSubTab, setWritingSubTab] = useState<SubTab>('owner')
  const [questionsSubTab, setQuestionsSubTab] = useState<SubTab>('owner')
  const [sortBy, changeSort] = useSortBy()

  // Data: whatever was read ahead or last shown this session (my-data.ts),
  // then re-read quietly.
  const userId = user?.id
  const keptWriting = userId ? dashboardWriting.peek(userId) : undefined
  const keptQuestions = userId ? dashboardQuestions.peek(userId) : undefined
  const keptVocab = userId ? dashboardVocab.peek(userId) : undefined
  const [myTasks, setMyTasks] = useState<Task[]>(() => keptQuestions?.tasks ?? [])
  const [myWriting, setMyWriting] = useState<Project[]>(() => keptWriting?.mine ?? [])
  const [contributingWriting, setContributingWriting] = useState<Project[]>(() => keptWriting?.contributing ?? [])
  const [myContributions, setMyContributions] = useState<TaskContribution[]>(() => keptQuestions?.requests ?? [])
  // Task IDs with at least one pending contribution
  const [tasksWithPending, setTasksWithPending] = useState<Set<string>>(() => keptQuestions?.withPending ?? new Set())
  // Accepted contributors per task
  const [taskContributorsMap, setTaskContributorsMap] = useState<Record<string, MiniProfile[]>>(() => keptQuestions?.contributors ?? {})

  // Each tab renders as soon as its own data is here.
  const [loaded, setLoaded] = useState<Record<MainTab, boolean>>(() => ({
    writing: !!keptWriting, questions: !!keptQuestions, vocabulary: !!keptVocab,
  }))
  const [loadErrors, setLoadErrors] = useState<Partial<Record<MainTab, boolean>>>({})
  const [retryVersion, setRetryVersion] = useState(0)
  const retryTab = useRef<MainTab | null>(null)
  const [manageContribProject, setManageContribProject] = useState<Project | null>(null)
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<Task | null>(null)
  const [deleteConfirmProject, setDeleteConfirmProject] = useState<Project | null>(null)
  const [deleteProjectWithVocab, setDeleteProjectWithVocab] = useState<{ project: Project; vocabCount: number } | null>(null)
  const [allVocab, setAllVocab] = useState<DashboardVocab[]>(() => keptVocab ?? [])
  const [vocabView, setVocabView] = useState<VocabView>(INITIAL_VOCAB_VIEW)
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean; title: string; message?: string
    confirmText?: string; danger?: boolean; onConfirm: () => void
  }>({ open: false, title: '', onConfirm: () => {} })
  const showConfirm = (opts: Omit<typeof confirmModal, 'open'>) => setConfirmModal({ open: true, ...opts })
  const closeConfirm = () => setConfirmModal(p => ({ ...p, open: false }))

  // Record acknowledged edits immediately, before a pending refresh can
  // publish an older answer. Effects also keep ordinary loaded state in sync.
  function changeVocab(update: (items: DashboardVocab[]) => DashboardVocab[]) {
    if (userId) {
      const current = dashboardVocab.peek(userId)
      if (current) dashboardVocab.keep(userId, update(current))
    }
    setAllVocab(update)
  }

  async function removeTask(id: string) {
    if (!await deleteTask(id)) { saveFailed(); return }
    if (userId) {
      const current = dashboardQuestions.peek(userId)
      if (current) dashboardQuestions.keep(userId, { ...current, tasks: current.tasks.filter(t => t.id !== id) })
    }
    setMyTasks(p => p.filter(t => t.id !== id))
    setDeleteConfirmTask(null)
  }

  async function deleteProject(id: string, alsoDeleteVocab: boolean) {
    if (!await deleteWorkspace(id, alsoDeleteVocab)) { saveFailed(); return }
    if (alsoDeleteVocab) {
      changeVocab(prev => prev.filter(v => v.projectId !== id))
    } else {
      changeVocab(prev => prev.map(v => v.projectId === id ? { ...v, projectId: undefined, projectTitle: 'Workspace' } : v))
    }
    if (userId) {
      const current = dashboardWriting.peek(userId)
      if (current) dashboardWriting.keep(userId, { ...current, mine: current.mine.filter(p => p.id !== id) })
    }
    setMyWriting(p => p.filter(p => p.id !== id))
    setDeleteConfirmProject(null)
    setDeleteProjectWithVocab(null)
  }

  async function startDeleteProject(p: Project) {
    const count = await countWorkspaceVocab(p.id, user!.id)
    if (count === null) { saveFailed(); return }
    if (count > 0) {
      setDeleteProjectWithVocab({ project: p, vocabCount: count })
    } else {
      setDeleteConfirmProject(p)
    }
  }

  // What's kept follows deletes and edits made here, so a return visit never
  // flashes something already removed.
  useEffect(() => {
    if (userId && loaded.writing) dashboardWriting.keep(userId, { mine: myWriting, contributing: contributingWriting })
  }, [userId, loaded.writing, myWriting, contributingWriting])
  useEffect(() => {
    if (userId && loaded.questions) {
      dashboardQuestions.keep(userId, { tasks: myTasks, requests: myContributions, withPending: tasksWithPending, contributors: taskContributorsMap })
    }
  }, [userId, loaded.questions, myTasks, myContributions, tasksWithPending, taskContributorsMap])
  useEffect(() => {
    if (userId && loaded.vocabulary) dashboardVocab.keep(userId, allVocab)
  }, [userId, loaded.vocabulary, allVocab])

  // Load the visible tab first, then warm the other tabs one at a time.
  // A failed read is never an empty answer.
  useEffect(() => {
    if (!userId) return
    let current = true
    let cancelReadAhead = () => {}
    const warmOtherTabs = () => {
      cancelReadAhead = readAheadInOrder(userId, MAIN_TABS
        .filter(tab => tab.key !== mainTab).map(tab => DASHBOARD_LISTS[tab.key]))
    }
    const force = retryTab.current === mainTab
    retryTab.current = null
    setLoadErrors(prev => ({ ...prev, [mainTab]: false }))
    const markLoaded = (tab: MainTab) => setLoaded(prev => (prev[tab] ? prev : { ...prev, [tab]: true }))
    const showWriting = (v: NonNullable<typeof keptWriting>) => {
      setMyWriting(v.mine)
      setContributingWriting(v.contributing)
      markLoaded('writing')
    }
    const showQuestions = (v: NonNullable<typeof keptQuestions>) => {
      setMyTasks(v.tasks)
      setMyContributions(v.requests)
      setTasksWithPending(v.withPending)
      setTaskContributorsMap(v.contributors)
      markLoaded('questions')
    }
    const showVocab = (v: NonNullable<typeof keptVocab>) => {
      setAllVocab(v)
      markLoaded('vocabulary')
    }
    const sync = <T,>(list: KeptPerUser<T>, show: (v: T) => void) => {
      const kept = list.peek(userId)
      if (kept !== undefined) show(kept)
      if (!force && list.age(userId) <= REREAD_AFTER_MS) { warmOtherTabs(); return }
      list.load(userId).then(v => {
        if (!current) return
        if (v !== null) { show(v); warmOtherTabs() }
        else setLoadErrors(prev => ({ ...prev, [mainTab]: true }))
      })
    }
    if (mainTab === 'writing') sync(dashboardWriting, showWriting)
    else if (mainTab === 'questions') sync(dashboardQuestions, showQuestions)
    else sync(dashboardVocab, showVocab)
    return () => { current = false; cancelReadAhead() }
  }, [userId, mainTab, retryVersion])

  function prefetchTab(tab: MainTab) {
    if (!userId || tab === mainTab) return
    const list = tab === 'writing' ? dashboardWriting : tab === 'questions' ? dashboardQuestions : dashboardVocab
    if (list.age(userId) > REREAD_AFTER_MS) void list.load(userId)
  }

  async function toggleVocabItem(item: DashboardVocab) {
    const enabled = item.enabled === false
    if (!await setVocabEnabled(item.id, enabled)) { saveFailed(); return }
    changeVocab(prev => prev.map(v => v.id === item.id ? { ...v, enabled } : v))
  }

  function removeVocabItem(item: DashboardVocab) {
    showConfirm({
      title: `Remove "${item.phrase}"?`, message: 'This will permanently delete this vocab entry.', confirmText: 'Remove', danger: true,
      onConfirm: async () => {
        if (!await deleteVocabItem(item.id)) { saveFailed(); return }
        changeVocab(prev => prev.filter(v => v.id !== item.id))
      },
    })
  }

  if (authLoading) return <div className="min-h-screen flex items-center justify-center"><Loading /></div>
  if (!user) return <SignInRequired />

  const me: MiniProfile = { id: user.id, display_name: profile?.display_name || user.email || '', avatar_url: profile?.avatar_url || null }

  return (
    <>
      {deleteConfirmTask && (
        <ConfirmModal open title="Delete this task?" message="This will permanently delete the task and all associated writing projects. This cannot be undone." danger
          onConfirm={() => removeTask(deleteConfirmTask.id)} onClose={() => setDeleteConfirmTask(null)} />
      )}
      {deleteConfirmProject && (
        <ConfirmModal open title="Delete this writing?" message="This will permanently delete this writing project. This cannot be undone." danger
          onConfirm={() => deleteProject(deleteConfirmProject.id, false)} onClose={() => setDeleteConfirmProject(null)} />
      )}
      {deleteProjectWithVocab && (
        <Modal open onClose={() => setDeleteProjectWithVocab(null)}>
          <h3 className="text-lg font-semibold text-text mb-2">Delete this writing?</h3>
          <p className="text-sm text-dim mb-4 leading-relaxed">
            You have <strong className="text-text">{deleteProjectWithVocab.vocabCount}</strong> vocabulary {deleteProjectWithVocab.vocabCount === 1 ? 'entry' : 'entries'} saved from this workspace. Would you like to remove them as well?
          </p>
          <p className="text-xs text-dim mb-6 leading-relaxed">
            Choosing <strong className="text-text">Keep vocabulary</strong> will delete the workspace but preserve your vocabulary entries (they will no longer be linked to any workspace). This cannot be undone.
          </p>
          <div className="flex gap-3 justify-end flex-wrap">
            <button onClick={() => setDeleteProjectWithVocab(null)} className="btn-ghost text-sm py-2 px-5">
              Cancel
            </button>
            <button
              onClick={() => deleteProject(deleteProjectWithVocab.project.id, false)}
              className="btn-primary text-sm py-2 px-5"
            >
              Keep vocabulary
            </button>
            <button
              onClick={() => deleteProject(deleteProjectWithVocab.project.id, true)}
              className="btn-danger text-sm py-2 px-5"
            >
              Delete vocabulary too
            </button>
          </div>
        </Modal>
      )}
      {manageContribProject && (
        <ContributorModal projectId={manageContribProject.id} isOwner onClose={() => setManageContribProject(null)} />
      )}

      <div className="flex">
        <Sidebar />
        <div className="flex-1 lg:ml-64">
          <div className="page-container pt-8 pb-20">
            <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25, 1, 0.5, 1) both' }}>
              <h1 className="text-3xl font-extrabold text-black mb-8">Dashboard</h1>

              {/* ── Main tabs ── */}
              <div className="flex gap-2 mb-6 flex-wrap">
                {MAIN_TABS.map(t => (
                  <button
                    key={t.key}
                    onClick={() => setMainTab(t.key)}
                    onPointerEnter={() => prefetchTab(t.key)}
                    onFocus={() => prefetchTab(t.key)}
                    className={`px-4 py-2 text-sm font-extrabold rounded-lg border-2 border-black transition-all ${
                      mainTab === t.key
                        ? 'bg-pink text-black shadow-nb-sm'
                        : 'bg-white text-black hover:bg-bright-yellow'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {loadErrors[mainTab] && (
                <div role="alert" className="mb-6 rounded-lg border-2 border-black bg-bright-yellow p-4">
                  <p className="text-sm font-semibold mb-3">
                    {loaded[mainTab]
                      ? 'We couldn’t refresh this list. Showing the last successfully loaded version.'
                      : 'We couldn’t load this list. Please try again.'}
                  </p>
                  <button className="btn-primary text-sm" onClick={() => {
                    retryTab.current = mainTab
                    setRetryVersion(v => v + 1)
                  }}>Try again</button>
                </div>
              )}
              {!loaded[mainTab] ? (loadErrors[mainTab] ? null : <Loading />) : (
                <>
                  {mainTab === 'writing' && (
                    <WritingTab
                      mine={myWriting}
                      contributing={contributingWriting}
                      subTab={writingSubTab}
                      onSubTab={setWritingSubTab}
                      sortBy={sortBy}
                      onSort={changeSort}
                      onManage={setManageContribProject}
                      onDelete={startDeleteProject}
                    />
                  )}
                  {mainTab === 'questions' && (
                    <QuestionsTab
                      tasks={myTasks}
                      requests={myContributions}
                      withPending={tasksWithPending}
                      contributors={taskContributorsMap}
                      me={me}
                      subTab={questionsSubTab}
                      onSubTab={setQuestionsSubTab}
                      sortBy={sortBy}
                      onSort={changeSort}
                      onDelete={setDeleteConfirmTask}
                    />
                  )}
                  {mainTab === 'vocabulary' && (
                    <VocabTab
                      items={allVocab}
                      view={vocabView}
                      onView={setVocabView}
                      sortBy={sortBy}
                      onSort={changeSort}
                      onToggle={toggleVocabItem}
                      onRemove={removeVocabItem}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <ConfirmModal
        open={confirmModal.open}
        onClose={closeConfirm}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText}
        danger={confirmModal.danger}
      />
    </>
  )
}
