'use client'

import Link from 'next/link'
import type { Task } from '@/types/database'
import { truncate } from '@/lib/utils'

export default function TaskCard({ task }: { task: Task }) {
  return (
    <Link href={`/task/${task.id}`} className="block">
      <div className="glass-card-flat p-5 h-full group cursor-pointer">
        <div className="flex items-center gap-2 mb-3">
          <span className={`badge text-[10px] ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
            {task.type === 'task1' ? 'Task 1' : 'Task 2'}
          </span>
          <span className="text-[10px] text-dim font-mono">{task.short_id}</span>
          {task.visibility === 'private' && (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-dim ml-auto">
              <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          )}
        </div>
        <p className="text-sm text-text/80 leading-relaxed line-clamp-3 group-hover:text-text transition-colors">
          {truncate(task.prompt, 180)}
        </p>
        {task.type === 'task1' && (task.diagram_image_url || task.diagram_code) && (
          <div className="mt-3 flex items-center gap-1 text-[11px] text-dim">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>
            </svg>
            Includes diagram
          </div>
        )}
        <div className="mt-3 text-[10px] text-dim/50">
          {new Date(task.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
        </div>
      </div>
    </Link>
  )
}
