'use client'

import { useEffect, useMemo, useState } from 'react'

export interface TimeseriesPoint {
  bucket: string         // ISO timestamp from PG date_trunc
  requests: number
  input_tokens: number
  output_tokens: number
}

type Series = 'requests' | 'input_tokens' | 'output_tokens'

const SERIES_META: Record<Series, { label: string; color: string }> = {
  requests:      { label: 'Requests',      color: 'var(--color-teal)' },
  input_tokens:  { label: 'Input tokens',  color: 'var(--color-red)' },
  output_tokens: { label: 'Output tokens', color: 'var(--color-light-blue)' },
}

// Hover info surfaced to the parent so it can render the date/values
// outside the chart (e.g. next to the section title) without the chart
// growing vertically and shoving downstream content around.
export interface TimeseriesHoverInfo {
  bucketLabel: string
  entries: { key: Series; label: string; value: number; color: string }[]
}

// Pure-SVG line chart. Zero deps, Tailwind-styled. Renders one line per
// active series — admins toggle series on/off via the legend.
//
// Design notes:
//   - X axis = chart-relative time index. We DO NOT label every bucket;
//     instead we draw 4-6 evenly-spaced ticks with formatted labels.
//   - Y axis is shared across active series (raw counts and token counts
//     can differ by 4-5 orders of magnitude — toggle off "input tokens"
//     when watching request rate).
//   - Hover crosshair shows the bucket's value across all visible series.
export default function TimeseriesChart({
  points,
  bucket,
  height = 240,
  onHoverChange,
}: {
  points: TimeseriesPoint[]
  bucket: 'hour' | 'day'
  height?: number
  onHoverChange?: (info: TimeseriesHoverInfo | null) => void
}) {
  const [active, setActive] = useState<Record<Series, boolean>>({
    requests: true,
    input_tokens: false,
    output_tokens: false,
  })
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const chart = useMemo(() => {
    const padL = 48, padR = 16, padT = 12, padB = 28
    const w = 800
    const h = height
    const innerW = w - padL - padR
    const innerH = h - padT - padB

    const visible = (Object.keys(active) as Series[]).filter((s) => active[s])
    let yMax = 0
    for (const p of points) {
      for (const s of visible) {
        if (p[s] > yMax) yMax = p[s]
      }
    }
    if (yMax === 0) yMax = 1

    const n = points.length
    const xFor = (i: number) =>
      padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)
    const yFor = (v: number) => padT + innerH - (v / yMax) * innerH

    const pathFor = (s: Series) =>
      points
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(2)} ${yFor(p[s]).toFixed(2)}`)
        .join(' ')

    // Y-axis ticks (4 evenly spaced). Round to a humane number based on
    // magnitude — at small numbers we want integers, at large numbers we
    // want round thousands.
    const yTicks: { v: number; y: number; label: string }[] = []
    for (let i = 0; i <= 4; i++) {
      const v = (yMax * i) / 4
      yTicks.push({ v, y: yFor(v), label: formatNum(v) })
    }

    // X-axis ticks (~5 evenly spaced).
    const xTickCount = Math.min(5, n)
    const xTicks: { x: number; label: string }[] = []
    for (let i = 0; i < xTickCount; i++) {
      const idx = Math.round((i / Math.max(1, xTickCount - 1)) * (n - 1))
      const p = points[idx]
      if (!p) continue
      xTicks.push({ x: xFor(idx), label: formatBucket(p.bucket, bucket) })
    }

    return { padL, padR, padT, padB, w, h, innerW, innerH, visible, yMax, xFor, yFor, pathFor, yTicks, xTicks }
  }, [points, active, height, bucket])

  // Push the hovered bucket's values up to the parent so the date/value
  // readout can live next to the chart title instead of pushing the rest
  // of the page down whenever the cursor enters the chart.
  useEffect(() => {
    if (!onHoverChange) return
    if (hoverIdx === null || !points[hoverIdx]) {
      onHoverChange(null)
      return
    }
    const p = points[hoverIdx]
    onHoverChange({
      bucketLabel: formatBucketFull(p.bucket, bucket),
      entries: chart.visible.map((s) => ({
        key: s,
        label: SERIES_META[s].label,
        value: p[s],
        color: SERIES_META[s].color,
      })),
    })
  }, [hoverIdx, points, bucket, chart.visible, onHoverChange])

  if (points.length === 0) {
    return (
      <div className="flex items-center justify-center text-black font-bold text-sm" style={{ height }}>
        No activity in this range
      </div>
    )
  }

  function onMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
    const xRatio = (e.clientX - rect.left) / rect.width
    const xPx = xRatio * chart.w
    if (xPx < chart.padL || xPx > chart.w - chart.padR) {
      setHoverIdx(null)
      return
    }
    const idx = Math.round(((xPx - chart.padL) / chart.innerW) * (points.length - 1))
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)))
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(SERIES_META) as Series[]).map((s) => (
          <button
            key={s}
            onClick={() => setActive((a) => ({ ...a, [s]: !a[s] }))}
            className={`flex items-center gap-1.5 text-xs font-extrabold px-2.5 py-1 rounded-md border-2 border-black transition-colors ${
              active[s]
                ? 'bg-bright-yellow text-black'
                : 'bg-white text-black hover:bg-off-white'
            }`}
          >
            <span
              className="w-3 h-3 rounded-sm border-2 border-black"
              style={{ backgroundColor: active[s] ? SERIES_META[s].color : 'var(--color-white)' }}
            />
            {SERIES_META[s].label}
          </button>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${chart.w} ${chart.h}`}
        className="w-full"
        style={{ height: chart.h }}
        onMouseMove={onMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Y grid + labels */}
        {chart.yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={chart.padL} x2={chart.w - chart.padR}
              y1={t.y} y2={t.y}
              stroke="rgba(0,0,0,0.1)" strokeWidth={1}
            />
            <text
              x={chart.padL - 6} y={t.y}
              fontSize="11" fontWeight="800" fill="var(--color-black)"
              textAnchor="end" dominantBaseline="middle"
            >
              {t.label}
            </text>
          </g>
        ))}

        {/* Axes */}
        <line
          x1={chart.padL} x2={chart.padL}
          y1={chart.padT} y2={chart.h - chart.padB}
          stroke="var(--color-black)" strokeWidth={2}
        />
        <line
          x1={chart.padL} x2={chart.w - chart.padR}
          y1={chart.h - chart.padB} y2={chart.h - chart.padB}
          stroke="var(--color-black)" strokeWidth={2}
        />

        {/* X labels */}
        {chart.xTicks.map((t, i) => (
          <text
            key={i}
            x={t.x} y={chart.h - 8}
            fontSize="11" fontWeight="800" fill="var(--color-black)"
            textAnchor="middle"
          >
            {t.label}
          </text>
        ))}

        {/* Lines */}
        {chart.visible.map((s) => (
          <path
            key={s}
            d={chart.pathFor(s)}
            fill="none"
            stroke={SERIES_META[s].color}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* Hover crosshair */}
        {hoverIdx !== null && (() => {
          const p = points[hoverIdx]
          if (!p) return null
          const x = chart.xFor(hoverIdx)
          return (
            <g>
              <line
                x1={x} x2={x}
                y1={chart.padT} y2={chart.h - chart.padB}
                stroke="var(--color-black)" strokeWidth={1.5}
                strokeDasharray="3 3"
              />
              {chart.visible.map((s) => (
                <circle
                  key={s}
                  cx={x}
                  cy={chart.yFor(p[s])}
                  r={5}
                  fill={SERIES_META[s].color}
                  stroke="var(--color-black)"
                  strokeWidth={2}
                />
              ))}
            </g>
          )
        })()}
      </svg>
    </div>
  )
}

export function formatTimeseriesValue(v: number): string {
  return formatNum(v)
}

function formatNum(v: number): string {
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1) + 'M'
  if (v >= 1_000) return (v / 1_000).toFixed(v >= 10_000 ? 0 : 1) + 'k'
  return Math.round(v).toString()
}

function formatBucket(iso: string, bucket: 'hour' | 'day'): string {
  const d = new Date(iso)
  if (bucket === 'hour') {
    return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, '0')}:00`
  }
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function formatBucketFull(iso: string, bucket: 'hour' | 'day'): string {
  const d = new Date(iso)
  if (bucket === 'hour') {
    return d.toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    })
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
