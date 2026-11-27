'use client'

import { useEffect, useRef, useState, useCallback, type MutableRefObject } from 'react'
import { groupRemarks, readBoxExtras, readBoxes, toLocalComments, withPlanBox } from './content'
import type { OpenedContent } from './types'

export async function loadWorkspaceContent(projectId: string, opened: OpenedContent | null, canEdit: boolean) {
  const [boxes, extras] = opened
    ? [opened.boxes, { comments: toLocalComments(opened.comments), plans: opened.plans, remarks: groupRemarks(opened.remarks) }]
    : await Promise.all([readBoxes(projectId), readBoxExtras(projectId)])
  return {
    boxes, comments: extras.comments, remarks: extras.remarks ?? {},
    plans: canEdit ? await withPlanBox(projectId, extras.plans) : extras.plans,
    aiJobBoxes: opened ? new Set(opened.ai_job_boxes) : null,
  }
}
export type WorkspaceContent = Awaited<ReturnType<typeof loadWorkspaceContent>>

/** Required reads succeed as a group. Failed reads are retryable, never empty documents. */
export function useWorkspaceContent(projectId: string | null, enabled: boolean, observer: boolean,
  opened: MutableRefObject<{ projectId: string; content: OpenedContent } | null>,
  onLoaded: (content: WorkspaceContent) => void) {
  const callback = useRef(onLoaded)
  callback.current = onLoaded
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ projectId: string | null; ready: boolean; error: string | null }>({ projectId: null, ready: false, error: null })
  useEffect(() => {
    if (!projectId || !enabled) {
      setState({ projectId, ready: false, error: null })
      return
    }
    let cancelled = false
    setState({ projectId, ready: false, error: null })
    const snapshot = opened.current?.projectId === projectId ? opened.current.content : null
    loadWorkspaceContent(projectId, snapshot, !observer).then(content => {
      if (cancelled) return
      opened.current = null
      callback.current(content)
      setState({ projectId, ready: true, error: null })
    }).catch(() => {
      if (!cancelled) setState({ projectId, ready: false, error: 'Could not load your workspace. Your saved work is unchanged.' })
    })
    return () => { cancelled = true }
  }, [projectId, enabled, observer, attempt, opened])
  return { ready: enabled && state.projectId === projectId && state.ready,
    error: state.projectId === projectId ? state.error : null,
    retry: useCallback(() => setAttempt(value => value + 1), []) }
}
