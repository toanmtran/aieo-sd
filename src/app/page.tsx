'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/components/auth/AuthProvider'
import SignInButton from '@/components/auth/SignInButton'
import Sidebar from '@/components/layout/Sidebar'
import SearchBar from '@/components/home/SearchBar'
import TaskControls from '@/components/home/TaskControls'
import TypingTagline from '@/components/home/TypingTagline'
import { TaskCollection } from '@/components/home/TaskCards'
import Loading from '@/components/ui/Loading'
import Pager from '@/components/ui/Pager'
import type { Task } from '@/types/database'
import { HARDCODED_FEATURED, featuredHasTags, fetchFeatured, readKeptFeatured, type FeaturedEntry } from '@/lib/featured-tasks'
import {
  PAGE_SIZE_OPTIONS, cachedUserTasks, fetchTaggedTasks, fetchTaskStacks, freshUserTaskPage, userTaskQuery,
  type PageSize, type StackData, type TypeFilter, type UserTaskPage, type ViewMode,
} from '@/lib/home-tasks'
import { readAhead, whenIdle } from '@/lib/my-data'
import { knownSubscribed } from '@/lib/use-subscription'

// The homepage: the featured system tasks and the public user tasks, by
// type, as cards or a list. With tags chosen it shows every public task
// that has them instead.
export default function HomePage() {
  const { user, loading: authLoading } = useAuth()

  // Featured tasks (shown initially / when no filters active)
  const [featuredEntries, setFeaturedEntries] = useState<FeaturedEntry[]>(HARDCODED_FEATURED)

  // Filter / view state
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [tagFilters, setTagFilters] = useState<string[]>([])
  const [pageSize, setPageSize] = useState<PageSize>(6)

  // Tasks with the chosen tags
  const [tasks, setTasks] = useState<Task[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(0)
  const [tasksLoading, setTasksLoading] = useState(false)
  // User tasks beside the featured ones (no tags chosen)
  const [userTasksPage, setUserTasksPage] = useState(0)
  const [userTasksTotalCount, setUserTasksTotalCount] = useState(0)
  const [userTasks, setUserTasks] = useState<Task[]>([])
  const [userTasksLoading, setUserTasksLoading] = useState(false)
  // Contributor stack data keyed by task ID
  const [stackMap, setStackMap] = useState<Record<string, StackData>>({})

  // Only tags trigger full DB fetch mode; size/type changes stay in featured+user mode
  const isFiltered = tagFilters.length > 0

  // System tasks matching the active tag filters (client-side, no DB needed)
  const filteredFeaturedEntries = isFiltered ? featuredEntries.filter(f => featuredHasTags(f, tagFilters)) : []

  // Nothing done here changes the dashboard or AI usage, so once the page is
  // idle, read them ahead: opening either from here shows it at once.
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    return whenIdle(() => readAhead(userId, knownSubscribed(userId) ? ['dashboard', 'usage'] : ['dashboard']))
  }, [userId])

  // ── Featured tasks ─────────────────────────────────────
  // The cards render straight away from the kept list (or the built-in
  // one on a first visit) and refresh in the background, so a slow request
  // never holds the page on a spinner.
  useEffect(() => {
    const kept = readKeptFeatured()
    if (kept) setFeaturedEntries(kept)
    fetchFeatured().then(entries => { if (entries) setFeaturedEntries(entries) })
  }, [])

  // ── Fetch filtered tasks ───────────────────────────────
  const fetchFilteredTasks = useCallback(async (pg: number) => {
    setTasksLoading(true)
    try {
      const from = pg * pageSize
      const found = await fetchTaggedTasks(typeFilter, tagFilters, from, from + pageSize - 1)
      if (found) {
        setTasks(found.tasks)
        setTotalCount(found.total)
        // Show the tasks now; contributor avatars fill in when they arrive.
        setTasksLoading(false)
        const stacks = await fetchTaskStacks(found)
        setStackMap(prev => ({ ...prev, ...stacks }))
      }
    } catch {}
    setTasksLoading(false)
  }, [typeFilter, tagFilters, pageSize])

  // Reset page & re-fetch when filters or page size change
  useEffect(() => {
    if (isFiltered) {
      setPage(0)
      fetchFilteredTasks(0)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, tagFilters, isFiltered, pageSize])

  // Re-fetch when page changes (only in filtered mode)
  useEffect(() => {
    if (isFiltered && page > 0) fetchFilteredTasks(page)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])

  // User tasks beside the featured cards (tag filters use fetchFilteredTasks
  // instead). Keyed on the query, which depends on the featured count rather
  // than the list: the background refresh of the featured list replaces it
  // with an equal one, which used to refetch these.
  const pinnedFor = (type: TypeFilter) => type === 'all' ? 0 : featuredEntries.filter(f => f.type === type).length
  const pinnedFeatCount = pinnedFor(typeFilter)
  const userQuery = isFiltered ? null : userTaskQuery(typeFilter, pageSize, userTasksPage, pinnedFeatCount)
  const userQueryKey = userQuery ? JSON.stringify(userQuery) : null
  useEffect(() => {
    if (!userQuery) { setUserTasks([]); setUserTasksTotalCount(0); setUserTasksLoading(false); return }
    let current = true // a slower answer for a view already left must not overwrite this one
    const show = (page: UserTaskPage) => {
      setUserTasks(page.tasks)
      setUserTasksTotalCount(page.total)
      setStackMap(prev => ({ ...prev, ...page.stacks }))
      setUserTasksLoading(false)
    }
    const ready = freshUserTaskPage(userQueryKey!)?.value
    if (ready) { show(ready); return }
    setUserTasksLoading(true)
    cachedUserTasks(userQuery).then(page => {
      if (!current) return
      if (page) show(page)
      else setUserTasksLoading(false)
    })
    return () => { current = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userQueryKey])

  // Start loading the page a filter or pager button leads to while the
  // pointer rests on it (or it has keyboard focus), so the click usually
  // finds it already here.
  const prefetchUserTasks = (type: TypeFilter, size: PageSize, page: number) => {
    if (isFiltered) return
    const q = userTaskQuery(type, size, page, pinnedFor(type))
    if (q) cachedUserTasks(q)
  }

  // Once the page is idle, also fetch every view one filter click away (a
  // few KB to a few tens of KB each), so the occasional slow database answer
  // is usually paid before the click rather than after it.
  useEffect(() => {
    if (isFiltered) return
    return whenIdle(() => {
      for (const t of ['all', 'task1', 'task2'] as TypeFilter[]) prefetchUserTasks(t, pageSize, 0)
      for (const n of PAGE_SIZE_OPTIONS) prefetchUserTasks(typeFilter, n, 0)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, pageSize, isFiltered, featuredEntries])

  const totalPages = Math.ceil(totalCount / pageSize)

  const userPage0Limit = Math.max(pageSize - pinnedFeatCount, 1)
  const userTasksTotalPages = userTasksTotalCount <= userPage0Limit
    ? (userTasksTotalCount > 0 ? 1 : 0)
    : 1 + Math.ceil((userTasksTotalCount - userPage0Limit) / pageSize)

  // The cards in one type's section. With tags: the featured tasks that
  // have them, then every other task found. Without: the featured tasks (on
  // the first page), then a page of user tasks.
  const filteredFeatTaskIds = new Set(filteredFeaturedEntries.map(f => f.taskId))
  function cardsFor(type: 'task1' | 'task2') {
    if (isFiltered) {
      const featured = filteredFeaturedEntries.filter(f => f.type === type)
      const rest = tasks.filter(t => t.type === type && !filteredFeatTaskIds.has(t.id))
      if (featured.length === 0 && rest.length === 0) {
        return <p className="text-sm font-semibold text-dim py-4">No {type === 'task1' ? 'Task 1' : 'Task 2'} tasks match the current filters.</p>
      }
      return <TaskCollection view={viewMode} featured={featured} tasks={rest} stacks={stackMap} />
    }
    return (
      <TaskCollection
        view={viewMode}
        featured={userTasksPage === 0 ? featuredEntries.filter(f => f.type === type) : []}
        tasks={userTasks.filter(t => t.type === type)}
        stacks={stackMap}
      />
    )
  }

  const controls = (
    <TaskControls
      tags={tagFilters}
      onAddTag={name => { if (!tagFilters.includes(name)) setTagFilters(prev => [...prev, name]) }}
      onRemoveTag={name => setTagFilters(prev => prev.filter(t => t !== name))}
      type={typeFilter}
      onType={t => { setTypeFilter(t); setPage(0); setUserTasksPage(0) }}
      pageSize={pageSize}
      onPageSize={n => { setPageSize(n); setPage(0); setUserTasksPage(0) }}
      view={viewMode}
      onView={setViewMode}
      onPrefetch={(t, n) => prefetchUserTasks(t, n, 0)}
    />
  )

  return (
    <div className="flex">
      {user && <Sidebar />}
      <div className={`flex-1 ${user ? 'lg:ml-64' : ''}`}>
        {/* Hero */}
        <section className="relative z-10">
          <div className="page-container pt-8 pb-4">
            <div className="max-w-2xl mx-auto text-center mb-4" style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) both' }}>
              <h1
                className="font-bricolage font-extrabold whitespace-nowrap leading-[1.1] text-black mb-3"
                style={{ fontSize: 'clamp(1.15rem, 6vw, 2.8rem)' }}
              >
                <TypingTagline />
              </h1>
              <p className="text-xl sm:text-2xl font-medium text-dark-gray leading-snug mb-8">
                Prep smarter with expert AI feedback.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                {!authLoading && !user && <SignInButton />}
                {user && (
                  <Link href="/task/create" className="btn-primary !bg-lavender">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                    Create a Task
                  </Link>
                )}
              </div>
            </div>
            <div className="max-w-xl mx-auto mb-12 sm:hidden" style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) 0.1s both' }}>
              <SearchBar compact />
            </div>
          </div>
        </section>

        {/* Tasks section */}
        <section className="page-container pb-20">
          <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) 0.15s both' }}>

            {/* ── Task 1 section ── */}
            {(typeFilter === 'all' || typeFilter === 'task1') && (
              <div className="mb-16">
                {/* Controls bar sits above section header on mobile, beside it on desktop */}
                <div className="flex flex-col-reverse sm:flex-row sm:items-end sm:justify-between mb-5 gap-2">
                  <div className="section-hdr !mb-0">
                    <span className="badge badge-teal mr-2">Task 1</span>
                    Report Tasks
                  </div>
                  <div>
                    {controls}
                  </div>
                </div>

                {tasksLoading && isFiltered ? <Loading text="Filtering tasks" /> : cardsFor('task1')}
                {!isFiltered && userTasksLoading && <Loading text="Loading tasks" />}
              </div>
            )}

            {/* ── Task 2 section ── */}
            {(typeFilter === 'all' || typeFilter === 'task2') && (
              <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) 0.25s both' }}>
                {/* Controls bar only shown here when task1 section is hidden */}
                {typeFilter === 'task2' ? (
                  <div className="flex flex-col-reverse sm:flex-row sm:items-end sm:justify-between mb-4 gap-2">
                    <div className="section-hdr !mb-0">
                      <span className="badge badge-amber mr-2">Task 2</span>
                      Essay Tasks
                    </div>
                    <div className="shrink-0">
                      {controls}
                    </div>
                  </div>
                ) : (
                  <div className="section-hdr">
                    <span className="badge badge-amber mr-2">Task 2</span>
                    Essay Tasks
                  </div>
                )}

                {tasksLoading && isFiltered
                  ? (typeFilter === 'task2' ? <Loading text="Filtering tasks" /> : null)
                  : cardsFor('task2')}
                {!isFiltered && userTasksLoading && typeFilter === 'task2' && <Loading text="Loading tasks" />}
              </div>
            )}

            {/* Pagination */}
            {isFiltered && !tasksLoading && totalPages > 1 && (
              <Pager className="flex items-center justify-center gap-4 mt-10" page={page + 1} pageCount={totalPages} onPage={p => setPage(p - 1)} />
            )}
            {!isFiltered && !userTasksLoading && userTasksTotalPages > 1 && (
              <Pager
                className="flex items-center justify-center gap-4 mt-10"
                page={userTasksPage + 1}
                pageCount={userTasksTotalPages}
                onPage={p => setUserTasksPage(p - 1)}
                onPrefetch={p => prefetchUserTasks(typeFilter, pageSize, p - 1)}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
