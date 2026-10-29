'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Task } from '@/types/database'
import ContributorStack from '@/components/task/ContributorStack'
import { inlineFrameAssets, preloadFrameAssets, useFrameStart, useLaidOutSrc, type FrameStart } from '@/lib/chart-frames'
import { SYSTEM_CHARTS } from '@/lib/system-charts'
import { featuredAsTask, type FeaturedEntry } from '@/lib/featured-tasks'
import { SYSTEM_STACK, type StackData, type ViewMode } from '@/lib/home-tasks'

// The homepage's task cards: a grid card (a chart or essay-prompt preview
// over the task's details) and a one-line list row.

// Rotating block colors for Task 2 prompt boxes.
const TASK2_BOX_COLORS = ['var(--color-lavender)', 'var(--color-light-blue)', 'var(--color-pink)', 'var(--color-bright-yellow)']

function CountStat({ kind, value }: { kind: 'workspace' | 'like'; value: number }) {
  if (value <= 0) return null
  return (
    <span className="flex items-center gap-1 text-[11px] font-extrabold text-dim">
      {kind === 'workspace' ? (
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
      ) : (
        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" className="text-red"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
      )}
      {value}
    </span>
  )
}

// The 4:3 box every card preview sits in. Its iframe renders at twice the
// size and is scaled down, so the chart lays out as it would on a wide page.
// Our own chart files (public/charts) are in the page's first HTML, so they
// load alongside it; user charts pass `frame` and start in turn once the page
// is running (see chart-frames.ts).
function CardFrame({ frame, src, title, sandbox, frameRef }: {
  frame?: FrameStart<HTMLDivElement>
  src: string | null
  title: string
  sandbox: string
  frameRef?: React.MutableRefObject<HTMLIFrameElement | null>
}) {
  // Queued (user) charts are laid out before they load; see useLaidOutSrc.
  const laidOut = useLaidOutSrc(src)
  const setLaidOutFrame = laidOut.ref
  const queued = !!frame
  const setFrame = useCallback((el: HTMLIFrameElement | null) => {
    if (frameRef) frameRef.current = el
    if (queued) setLaidOutFrame(el)
  }, [frameRef, queued, setLaidOutFrame])
  const frameSrc = frame ? laidOut.src : src ?? undefined
  return (
    <div ref={frame?.ref} className="relative w-full overflow-hidden bg-white border-b-2 border-black" style={{ paddingBottom: '75%' }}>
      {(frame ? frame.started : !!src) && (
        <iframe
          ref={setFrame}
          src={frameSrc}
          sandbox={sandbox}
          onLoad={frame && frameSrc ? frame.done : undefined}
          loading={frame ? undefined : 'lazy'}
          className="absolute top-0 left-0 border-0 pointer-events-none"
          style={{ width: '200%', height: '200%', transform: 'scale(0.5)', transformOrigin: 'top left' }}
          title={title}
        />
      )}
    </div>
  )
}

// Task 1 chart preview for a system task: one of our own files in public/charts.
function ChartIframe({ src, title }: { src: string; title: string }) {
  return <CardFrame src={src} title={title} sandbox="allow-scripts allow-same-origin" />
}

// Task 2 preview — same 75% box as a Task 1 chart, holding the essay prompt.
function Task2PromptBox({ prompt, index }: { prompt: string; index: number }) {
  const bg = TASK2_BOX_COLORS[index % TASK2_BOX_COLORS.length]
  return (
    <div className="relative w-full overflow-hidden border-b-2 border-black" style={{ paddingBottom: '75%' }}>
      <div className="absolute inset-0 flex flex-col p-4 sm:p-5" style={{ background: bg }}>
        <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[1.5px] text-black mb-3">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
          Essay Prompt
        </span>
        <p className="font-bold text-black text-[15px] sm:text-base leading-snug overflow-hidden">
          {prompt}
        </p>
      </div>
    </div>
  )
}

function CardFooter({
  type, shortId, prompt, likeCount, workspaceCount, stack,
}: {
  type: 'task1' | 'task2'
  shortId: string
  prompt: string
  likeCount: number
  workspaceCount: number
  stack?: StackData
}) {
  return (
    <div className="flex flex-col gap-2.5 p-4 flex-1">
      <div className="flex items-center gap-2">
        <span className={`badge ${type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
          {type === 'task1' ? 'Task 1' : 'Task 2'}
        </span>
        <span className="text-[11px] font-extrabold font-mono text-dim">{shortId}</span>
        <div className="ml-auto flex items-center gap-2.5">
          {stack && <ContributorStack creator={stack.creator} isSystem={stack.isSystem} contributors={stack.contributors} />}
          <CountStat kind="workspace" value={workspaceCount} />
          <CountStat kind="like" value={likeCount} />
        </div>
      </div>
      <p className="text-sm font-medium text-dark-gray leading-relaxed line-clamp-2">
        {prompt.length > 120 ? prompt.slice(0, 120) + '…' : prompt}
      </p>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// TASK LIST ITEM (for list view)
// ═══════════════════════════════════════════════════════════
export function TaskListItem({ task, stack }: { task: Task; stack?: StackData }) {
  return (
    <Link href={`/task/${task.id}`} className="block group">
      <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-3 rounded-xl border-2 border-black bg-white shadow-nb-sm transition-all group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 group-hover:shadow-nb">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`badge ${task.type === 'task1' ? 'badge-teal' : 'badge-amber'}`}>
            {task.type === 'task1' ? 'Task 1' : 'Task 2'}
          </span>
          <span className="text-[11px] font-extrabold text-dim font-mono hidden sm:inline">{task.short_id}</span>
        </div>
        <p className="flex-1 text-sm font-medium text-dark-gray leading-relaxed line-clamp-1 min-w-0">
          {task.prompt}
        </p>
        {stack && (
          <div className="shrink-0 hidden sm:block">
            <ContributorStack creator={stack.creator} isSystem={stack.isSystem} contributors={stack.contributors} />
          </div>
        )}
        <div className="shrink-0 flex items-center gap-2.5">
          <CountStat kind="workspace" value={task.workspace_count || 0} />
          <CountStat kind="like" value={task.like_count || 0} />
        </div>
      </div>
    </Link>
  )
}

// ═══════════════════════════════════════════════════════════
// FEATURED CARD (grid view)
// ═══════════════════════════════════════════════════════════
export function FeaturedCard({ entry, index }: { entry: FeaturedEntry; index: number }) {
  const isTask2 = entry.type === 'task2'
  return (
    <Link
      href={`/task/${entry.taskId}`}
      className="block group"
      style={{ animation: `fadeUp 0.6s cubic-bezier(0.25,1,0.5,1) ${0.15 + 0.06 * index}s both` }}
    >
      <div className="nb-card nb-card-hover overflow-hidden h-full flex flex-col">
        {isTask2
          ? <Task2PromptBox prompt={entry.prompt} index={index} />
          : <ChartIframe src={entry.previewFile} title={entry.title} />}
        <CardFooter
          type={entry.type}
          shortId={entry.shortId}
          prompt={entry.prompt}
          likeCount={entry.likeCount}
          workspaceCount={entry.workspaceCount}
          stack={SYSTEM_STACK}
        />
      </div>
    </Link>
  )
}

// ═══════════════════════════════════════════════════════════
// CHART PREVIEW FOR USER TASK 1 (blob URL iframe)
// ═══════════════════════════════════════════════════════════
const CARD_ILLUSTRATION_TASK1 = '/charts/report_task.html'

function StaticIframePreview({ src }: { src: string }) {
  return <CardFrame src={src} title="Illustration" sandbox="allow-scripts allow-same-origin" />
}

function ChartBlobPreview({ code, fallback }: { code: string; fallback?: string }) {
  const frame = useFrameStart<HTMLDivElement>()
  const frameEl = useRef<HTMLIFrameElement | null>(null)
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const isHtml = code.trimStart().startsWith('<')
  const frameDone = frame.done

  useEffect(() => {
    if (!fallback) return
    const handler = (e: MessageEvent) => {
      // Every card hears every frame's messages; only this card's own frame counts.
      if (e.data?.type !== 'aieo-chart-error' || e.source !== frameEl.current?.contentWindow) return
      setHasFailed(true)
      frameDone() // the frame is replaced, so it never reports its load
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [fallback, frameDone])

  useEffect(() => { preloadFrameAssets(code) }, [code])

  useEffect(() => {
    if (!frame.started) return
    setHasFailed(false)
    const errPost = fallback ? `window.parent.postMessage({type:'aieo-chart-error'},'*');` : ''
    let html: string
    if (isHtml) {
      const errScript = fallback
        ? `<script>window.addEventListener('error',function(){${errPost}});window.addEventListener('unhandledrejection',function(){${errPost}});<\/script>`
        : ''
      html = `<!DOCTYPE html><html><head><style>html,body{margin:0;padding:0;background:transparent;}</style></head><body>${errScript}${code}</body></html>`
    } else {
      html = `<!DOCTYPE html><html><head><style>html,body{margin:0;padding:0;background:transparent;height:100%;}body{display:flex;align-items:center;justify-content:center;padding:8px;box-sizing:border-box;}canvas{max-width:100%;}</style></head><body><canvas id="c"></canvas><script src="https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js"><\/script><script>(function(){function postErr(){${errPost}}function init(){try{var config=(function(){return(${code});})();new Chart(document.getElementById('c'),config);}catch(e){postErr();}}if(typeof Chart!=='undefined'){init();}else{var s=document.querySelector('script[src]');s.addEventListener('load',init);s.addEventListener('error',postErr);}})()</script></body></html>`
    }
    let cancelled = false
    let url: string | null = null
    inlineFrameAssets(html).then((doc) => {
      if (cancelled) return
      url = URL.createObjectURL(new Blob([doc], { type: 'text/html' }))
      setBlobUrl(url)
    })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [code, isHtml, fallback, frame.started])

  if (hasFailed && fallback) return <StaticIframePreview src={fallback} />
  return <CardFrame frame={frame} src={blobUrl} title="Chart preview" sandbox="allow-scripts" frameRef={frameEl} />
}

// Task 1 preview for DB-fetched (user-created) tasks.
function DiagramCardPreview({ task }: { task: Task }) {
  const [imgFailed, setImgFailed] = useState(false)
  const hasCode = task.diagram_code?.trim()
  const hasImage = !hasCode && task.diagram_image_url?.trim()

  if (!hasCode && !hasImage) return null
  if (hasImage) {
    if (imgFailed) return <StaticIframePreview src={CARD_ILLUSTRATION_TASK1} />
    return (
      <div className="relative w-full overflow-hidden bg-white border-b-2 border-black" style={{ paddingBottom: '75%' }}>
        <img
          src={task.diagram_image_url!}
          alt="Diagram"
          className="absolute top-0 left-0 w-full h-full object-contain"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      </div>
    )
  }
  return <ChartBlobPreview code={task.diagram_code!} fallback={CARD_ILLUSTRATION_TASK1} />
}

// Generic task grid card (for DB-fetched tasks)
export function TaskGridCard({ task, index, stack }: { task: Task; index: number; stack?: StackData }) {
  const isTask2 = task.type === 'task2'
  const previewFile = SYSTEM_CHARTS[task.id]?.src
  return (
    <Link
      href={`/task/${task.id}`}
      className="block group"
      style={{ animation: `fadeUp 0.6s cubic-bezier(0.25,1,0.5,1) ${0.15 + 0.05 * (index % 30)}s both` }}
    >
      <div className="nb-card nb-card-hover overflow-hidden h-full flex flex-col">
        {isTask2 ? (
          <Task2PromptBox prompt={task.prompt} index={index} />
        ) : previewFile ? (
          <ChartIframe src={previewFile} title={task.short_id} />
        ) : (
          <DiagramCardPreview task={task} />
        )}
        <CardFooter
          type={task.type}
          shortId={task.short_id}
          prompt={task.prompt}
          likeCount={task.like_count || 0}
          workspaceCount={task.workspace_count || 0}
          stack={stack}
        />
      </div>
    </Link>
  )
}

// One task type's cards, the featured ones first, as a grid or a list.
export function TaskCollection({ view, featured, tasks, stacks }: {
  view: ViewMode
  featured: FeaturedEntry[]
  tasks: Task[]
  stacks: Record<string, StackData>
}) {
  return view === 'grid' ? (
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
      {featured.map((f, i) => <FeaturedCard key={f.taskId} entry={f} index={i} />)}
      {tasks.map((task, i) => <TaskGridCard key={task.id} task={task} index={featured.length + i} stack={stacks[task.id]} />)}
    </div>
  ) : (
    <div className="space-y-2">
      {featured.map(f => <TaskListItem key={f.taskId} task={featuredAsTask(f)} stack={SYSTEM_STACK} />)}
      {tasks.map(task => <TaskListItem key={task.id} task={task} stack={stacks[task.id]} />)}
    </div>
  )
}
