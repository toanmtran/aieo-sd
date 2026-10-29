'use client'

import type { Task } from '@/types/database'
import { DiagramRenderer, SystemChartFrame } from '@/components/task/TaskPreview'
import { SYSTEM_CHARTS } from '@/lib/system-charts'

// The workspace's Task tab: the question the workspace was started from,
// its chart for Task 1, and a note when the task has a newer version.
// Hidden rather than unmounted on other tabs, so the chart isn't rebuilt
// (blank, then resized, then faded in) on every switch back.
export default function TaskPanel({ task, visible, sourceTaskId, hasNewerVersion, onUpdateQuestion }: {
  task: Task
  visible: boolean
  sourceTaskId: string | null
  hasNewerVersion: boolean
  onUpdateQuestion: () => void
}) {
  const systemChart = SYSTEM_CHARTS[task.id]
  return (
    <div style={{ display: visible ? 'block' : 'none', padding: '16px 20px 60px', animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) both' }}>
      {hasNewerVersion && sourceTaskId && (
        <div style={{ marginBottom: 14, padding: '10px 14px', background: 'var(--color-teal)', border: '2px solid var(--color-black)', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--color-white)', lineHeight: 1.6 }}>
          See an updated version of this question{' '}
          <a
            href={`/task/${sourceTaskId}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--color-white)', textDecoration: 'underline', fontWeight: 800, cursor: 'pointer' }}
          >here</a>
          , or{' '}
          <button
            onClick={onUpdateQuestion}
            style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontSize: 13, color: 'var(--color-white)', textDecoration: 'underline', fontWeight: 800, cursor: 'pointer' }}
          >update</button>
          {' '}your workspace&apos;s question to that version.
        </div>
      )}

      <div className="prompt-block" style={{ marginBottom: 16, fontSize: 18 }}>
        <span className="prompt-label">{task.type === 'task1' ? 'Task 1' : 'Task 2'}</span>
        {task.prompt}
      </div>

      {task.type === 'task1' && systemChart && (
        <div className="ws-chart-wrap">
          <SystemChartFrame src={systemChart.src} height={systemChart.height} />
        </div>
      )}
      {task.type === 'task1' && !systemChart && task.diagram_image_url && (
        <div className="ws-chart-wrap">
          <img src={task.diagram_image_url} alt="Diagram" style={{ width: '100%', objectFit: 'contain' }} />
        </div>
      )}
      {task.type === 'task1' && !systemChart && !task.diagram_image_url && task.diagram_code && (
        <div style={{ paddingBottom: 8 }}>
          <DiagramRenderer code={task.diagram_code} />
        </div>
      )}
    </div>
  )
}
