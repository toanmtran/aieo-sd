'use client'

import { useEffect, useState, useRef, useId, useMemo, useCallback, memo } from 'react'
import { getTagKind, tagKindChipClass } from '@/lib/tag-kinds'
import { inlineFrameAssets, preloadFrameAssets, useFrameStart, useLaidOutSrc } from '@/lib/chart-frames'

const DIAGRAM_NATURAL_WIDTH = 700
// Until a chart reports its height, and for charts not seen before.
const DEFAULT_DIAGRAM_HEIGHT = 260
// While someone types into a diagram code field, the frame rebuilds once
// they pause rather than on every keystroke.
const CODE_SETTLE_MS = 400
// When an illustration declares an aspect-ratio, the drawings use fixed pixel
// offsets calibrated for a larger canvas (~800-wide chart-wrap in the template).
// Render the iframe at this DOM width so drawings keep their natural margins,
// then scale visually to the display width (700) to match Task 1 charts.
const ILLUSTRATION_NATURAL_WIDTH = 750

// Parse an `aspect-ratio: W / H` declaration from the `.chart-wrap` rule of a
// CSS/HTML string. Scoped to `.chart-wrap` so an aspect-ratio declared on an
// inner element (e.g. a pie chart's `.canvas-holder`) is not mistaken for the
// card's ratio. Returns [W, H] or null if none.
function detectAspectRatio(code: string): [number, number] | null {
  const rule = code.match(/\.chart-wrap\s*(?:,[^{]*)?\{([^}]*)\}/i)
  const scope = rule ? rule[1] : code
  const m = scope.match(/aspect-ratio\s*:\s*([\d.]+)\s*\/\s*([\d.]+)/i)
  if (!m) return null
  const w = parseFloat(m[1])
  const h = parseFloat(m[2])
  if (!(w > 0) || !(h > 0)) return null
  return [w, h]
}

// A "viewport-fill" chart template sizes html/body with height:100% so the card
// fills the window. Percentage heights collapse to ~0 when the resize script
// sets height:auto to measure, so these cannot self-measure — they must be
// rendered at a fixed ratio instead.
function isViewportFillChart(code: string): boolean {
  return /html\s*,\s*body\s*\{[^}]*height\s*:\s*100%/i.test(code)
}

interface TaskPreviewProps {
  type: 'task1' | 'task2'
  prompt: string
  diagramCode?: string
  diagramImageUrl?: string
  tags?: string[]
  hidePrompt?: boolean
}

// The scale that fits something `naturalWidth` wide into the element the
// returned ref is attached to (never above 1). Charts are laid out at their
// natural width and scaled with a transform, so resizing the container never
// makes the chart lay itself out or redraw.
function useFitScale(naturalWidth: number) {
  const [scale, setScale] = useState(1)
  const roRef = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    roRef.current?.disconnect()
    roRef.current = null
    if (!el) return
    const measure = (w: number) => { if (w > 0) setScale(Math.min(1, w / naturalWidth)) }
    measure(el.getBoundingClientRect().width)
    const ro = new ResizeObserver(entries => measure(entries[0].contentRect.width))
    ro.observe(el)
    roRef.current = ro
  }, [naturalWidth])
  return { scale, ref }
}

// Reported heights by chart code, so a chart shown again (the workspace after
// its task page, say) starts at its real height instead of growing into it.
const reportedHeights = new Map<string, number>()

// A featured system task's chart (see SYSTEM_CHARTS): one of our own files.
export const SystemChartFrame = memo(function SystemChartFrame({ src, height: fixedHeight }: {
  src: string
  height: number
}) {
  const { scale, ref } = useFitScale(DIAGRAM_NATURAL_WIDTH)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [reportedHeight, setReportedHeight] = useState(() => reportedHeights.get(src) ?? 0)

  useEffect(() => {
    if (fixedHeight) return
    const handler = (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return
      if (e.data?.type === 'chart-resize' && e.data.height > 0) {
        reportedHeights.set(src, e.data.height)
        setReportedHeight(e.data.height)
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [src, fixedHeight])

  const height = fixedHeight || reportedHeight || 520
  return (
    <div ref={ref} style={{ overflow: 'hidden', height: height * scale, transition: 'height .3s ease' }}>
      <div style={{ width: DIAGRAM_NATURAL_WIDTH, height, transformOrigin: 'top left', transform: `scale(${scale})` }}>
        <iframe
          ref={iframeRef}
          src={src}
          sandbox="allow-scripts allow-same-origin"
          style={{ width: '100%', height: '100%', border: 'none', display: 'block', background: 'transparent' }}
          title="Chart"
        />
      </div>
    </div>
  )
})

// Memoised: the workspace re-renders on every keystroke and timer tick, and
// the chart only needs to when its code changes.
export const DiagramRenderer = memo(function DiagramRenderer({ code: latestCode }: { code: string }) {
  const [code, setCode] = useState(latestCode)
  useEffect(() => {
    if (latestCode === code) return
    const timer = setTimeout(() => setCode(latestCode), CODE_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [latestCode, code])
  const isHtml = code.trimStart().startsWith('<')
  // Decide how to size the iframe:
  // - fillMode: the HTML declares an aspect-ratio on its `.chart-wrap` card
  //   (newer illustration/report templates). Derive the iframe size from it and
  //   route through the fill overrides so the card fills the iframe. Use the
  //   wider ILLUSTRATION_NATURAL_WIDTH so drawings calibrated for the template's
  //   ~800-wide chart-wrap keep their intended margins, then scale to fit.
  // - viewport-fill: older chart templates size html/body with height:100% and
  //   cannot self-measure. Render at the fixed 4:3 ratio (700×525) the task page
  //   uses for the same files — no fill overrides.
  // - otherwise: fall back to postMessage measurement at DIAGRAM_NATURAL_WIDTH.
  const { naturalWidth, fixedHeight, fillMode } = useMemo(() => {
    if (!isHtml) return { naturalWidth: DIAGRAM_NATURAL_WIDTH, fixedHeight: null, fillMode: false }
    const ar = detectAspectRatio(code)
    if (ar) {
      const w = ILLUSTRATION_NATURAL_WIDTH
      return { naturalWidth: w, fixedHeight: Math.round(w * (ar[1] / ar[0])), fillMode: true }
    }
    if (isViewportFillChart(code)) {
      return { naturalWidth: DIAGRAM_NATURAL_WIDTH, fixedHeight: Math.round(DIAGRAM_NATURAL_WIDTH * 3 / 4), fillMode: false }
    }
    return { naturalWidth: DIAGRAM_NATURAL_WIDTH, fixedHeight: null, fillMode: false }
  }, [code, isHtml])
  const [measuredHeight, setMeasuredHeight] = useState(() => reportedHeights.get(latestCode) ?? DEFAULT_DIAGRAM_HEIGHT)
  const iframeHeight = fixedHeight ?? measuredHeight
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const instanceId = useId()
  const iframeReadyRef = useRef(false)
  const visibleRef = useRef(false)
  const frame = useFrameStart<HTMLDivElement>()
  const setFrameHolder = frame.ref
  const { scale, ref: setScaleTarget } = useFitScale(naturalWidth)
  const laidOut = useLaidOutSrc(blobUrl)
  const frameSrc = laidOut.src
  const setLaidOutFrame = laidOut.ref
  const setFrame = useCallback((el: HTMLIFrameElement | null) => {
    iframeRef.current = el
    setLaidOutFrame(el)
  }, [setLaidOutFrame])

  const containerRefCallback = useCallback((el: HTMLDivElement | null) => {
    setFrameHolder(el)
    setScaleTarget(el)
  }, [setFrameHolder, setScaleTarget])

  const triggerAnimate = () => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'aieo-animate', id: instanceId },
      '*'
    )
  }

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (!e.data || e.data.id !== instanceId) return

      if (e.data.type === 'aieo-resize' && typeof e.data.height === 'number' && fixedHeight === null) {
        // Upper bound is generous: stacked combination charts (pie + bar) and
        // long tables run ~900-1400px. A tighter cap clips the card's bottom.
        const height = Math.min(Math.max(e.data.height + 8, 120), 2400)
        reportedHeights.set(code, height)
        setMeasuredHeight(height)
      }

      // Iframe signals its chart has finished rendering
      if (e.data.type === 'aieo-ready') {
        iframeReadyRef.current = true
        if (visibleRef.current) triggerAnimate()
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [instanceId, fixedHeight, code])

  // Fire animation only when the iframe is actually visible in the viewport
  useEffect(() => {
    const el = iframeRef.current
    if (!el || !frameSrc) return
    iframeReadyRef.current = false
    visibleRef.current = false
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        visibleRef.current = true
        if (iframeReadyRef.current) triggerAnimate()
        observer.disconnect()
      }
    }, { threshold: 0.1 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [frameSrc])

  const html = useMemo(() => {
    if (isHtml) {
      // .chart-wrap starts invisible. Parent sends aieo-animate only when the iframe
      // is both content-ready (aieo-ready signal) AND visible (IntersectionObserver).
      // In fillMode (card declares its own aspect-ratio), force the card to fill
      // the iframe so the iframe's aspect ratio == the chart-wrap's intended
      // aspect ratio (no body padding gutter, no min/max-height constraints, no
      // aspect-ratio resolution creating overflow). Also zero chart-wrap padding
      // and hide the title so the canvas (where rough.js draws) matches the
      // parsed aspect ratio — otherwise the title + padding eat vertical space
      // and the canvas ends up stretched.
      // Viewport-fill charts use a fixed iframe height but NOT these overrides:
      // their `.chart-wrap{height:100%}` already fills the iframe, and zeroing
      // padding / hiding the title would distort the Chart.js render.
      const fillOverride = fillMode
        ? `html,body{height:100%!important;overflow:hidden!important;margin:0!important;padding:0!important}body{display:block!important}.chart-wrap{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;min-height:0!important;aspect-ratio:auto!important;margin:0!important;padding:0!important}.chart-title{display:none!important}.canvas-holder{width:100%!important;height:100%!important}`
        : `.chart-wrap{max-height:none!important}`
      // Card background: in fillMode the card fills the iframe edge-to-edge, so
      // a transparent card avoids a coloured gutter behind it. For standard
      // Task 1 charts, KEEP the card's own white neubrutalism background —
      // forcing it transparent makes the card render see-through (no white
      // fill behind the chart/table), which is wrong.
      const cardBg = fillMode ? 'background:transparent!important;' : ''
      const styleOverride = `<style>html,body{background:transparent!important}@keyframes fUp{from{opacity:0;transform:translateY(30px)}to{opacity:1;transform:translateY(0)}}.chart-wrap{${cardBg}box-shadow:none!important;opacity:0}${fillOverride}</style>`
      const id = JSON.stringify(instanceId)
      const resizeScript = `<script>(function(){var _id=${id};var _prev=0;function measure(){var h=document.documentElement;var b=document.body;var hh=h.style.height;var bh=b?b.style.height:'';h.style.height='auto';if(b)b.style.height='auto';var sh=h.scrollHeight;var bo=b?b.offsetHeight:0;var fc=b&&b.firstElementChild;var fh=fc?Math.round(fc.getBoundingClientRect().height):0;h.style.height=hh;if(b)b.style.height=bh;return Math.max(sh,bo,fh)||0;}function send(){var h=measure();if(h>0&&h!==_prev){_prev=h;window.parent.postMessage({type:'aieo-resize',id:_id,height:h},'*');}}window.addEventListener('load',function(){send();setTimeout(send,300);requestAnimationFrame(function(){window.parent.postMessage({type:'aieo-ready',id:_id},'*');});});if(typeof ResizeObserver!=='undefined'){new ResizeObserver(send).observe(document.documentElement);}window.addEventListener('message',function(e){if(e.data&&e.data.type==='aieo-animate'&&e.data.id===_id){var cw=document.querySelector('.chart-wrap');if(cw)cw.style.animation='fUp .8s cubic-bezier(0.25,1,0.5,1) both';}});})();<\/script>`
      let doc = code
      doc = doc.includes('</head>') ? doc.replace('</head>', styleOverride + '</head>') : styleOverride + doc
      doc = doc.includes('</body>') ? doc.replace('</body>', resizeScript + '</body>') : doc + resizeScript
      return doc
    }

    return `<!DOCTYPE html>
<html>
<head>
<meta name="color-scheme" content="light dark">
<style>
  html, body { margin: 0; padding: 0; background: transparent !important; height: 100%; }
  body { display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 8px; }
  canvas { max-width: 100%; background: transparent; }
</style>
</head>
<body>
<canvas id="c"></canvas>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js"></script>
<script>
(function() {
  function init() {
    try {
      var config = (function(){ return (${code}); })();
      new Chart(document.getElementById('c'), config);
    } catch(e) {
      document.body.innerHTML = '<div style="color:#DC341E;font-family:sans-serif;font-size:13px;padding:16px;line-height:1.5">Unable to render chart.<br><small style=\\"opacity:0.6\\">' + e.message + '</small></div>';
    }
  }
  if (typeof Chart !== 'undefined') {
    init();
  } else {
    document.querySelector('script[src]').addEventListener('load', init);
    document.querySelector('script[src]').addEventListener('error', function() {
      document.body.innerHTML = '<div style="color:#DC341E;font-family:sans-serif;font-size:13px;padding:16px">Unable to load Chart.js.</div>';
    });
  }
})();
</script>
</body>
</html>`
  }, [code, isHtml, instanceId, fillMode])

  useEffect(() => { preloadFrameAssets(html) }, [html])

  useEffect(() => {
    if (!frame.started) return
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
  }, [html, frame.started])

  return (
    <div ref={containerRefCallback} style={{ overflow: 'hidden', height: iframeHeight * scale }}>
      <div style={{ width: naturalWidth, height: iframeHeight, transformOrigin: 'top left', transform: `scale(${scale})` }}>
        {frame.started && (
          <iframe
            ref={setFrame}
            src={frameSrc}
            sandbox="allow-scripts"
            allowTransparency={true}
            onLoad={frameSrc ? frame.done : undefined}
            style={{ width: '100%', height: '100%', border: 'none', display: 'block', background: 'transparent' }}
            title="Diagram preview"
          />
        )}
      </div>
    </div>
  )
})

function ImageRenderer({ url }: { url: string }) {
  const [error, setError] = useState(false)

  if (error) {
    return (
      <div className="flex items-center justify-center h-24 rounded-lg border-2 border-black bg-red text-white text-base font-bold">
        Unable to render chart.
      </div>
    )
  }

  return (
    <img
      src={url}
      alt="Diagram"
      className="w-full rounded-lg"
      loading="lazy"
      onError={() => setError(true)}
    />
  )
}

export default function TaskPreview({ type, prompt, diagramCode, diagramImageUrl, tags, hidePrompt = false }: TaskPreviewProps) {
  // Task 2 illustrations are not shown for now (logic kept for future use).
  const hasCode = type === 'task1' && !!diagramCode && !!diagramCode.trim()
  const hasImage = type === 'task1' && diagramImageUrl && diagramImageUrl.trim()

  return (
    <div className="space-y-4">
      {/* Prompt block */}
      {!hidePrompt && (
        <div className="prompt-block" style={{ fontSize: '16px', padding: '18px 22px', lineHeight: '1.75' }}>
          <span className="prompt-label">{type === 'task1' ? 'Task 1' : 'Task 2'}</span>
          {prompt}
        </div>
      )}

      {/* Diagram */}
      {hasImage && !hasCode && (
        <div
          style={{
            maxWidth: 700,
            margin: '8px auto 0',
            padding: 12,
            background: 'var(--color-white)',
            border: '2px solid var(--color-black)',
            borderRadius: 12,
          }}
        >
          <ImageRenderer url={diagramImageUrl!} />
        </div>
      )}
      {hasCode && (
        // No outer card here — the generated chart HTML carries its own white
        // neubrutalism `.chart-wrap` card, so wrapping it in another white
        // bordered box would double-frame it.
        <div style={{ maxWidth: 700, margin: '8px auto 0' }}>
          <DiagramRenderer code={diagramCode!} />
        </div>
      )}

      {/* Tags */}
      {tags && tags.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {tags.map(tag => (
            <span
              key={tag}
              className={`inline-flex items-center px-2.5 py-1 rounded-md border-2 text-sm font-bold ${tagKindChipClass(getTagKind(tag))}`}
            >
              {tag}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
