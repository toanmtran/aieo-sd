'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// The workspace's two panes and the divider between them; the left pane's
// width is a percentage of the window, kept between 30 and 70.
//
// While dragging, the width goes straight onto the left pane (once per
// frame) and into state on release: setting state on every mouse move
// re-rendered the whole workspace each time. Meanwhile frames ignore the
// pointer (the ws-resizing class), or crossing a chart swallowed the mouse
// moves and even the release.
export function useSplitPane(initialPercent = 55) {
  const [leftWidth, setLeftWidth] = useState(initialPercent)
  const [dragging, setDragging] = useState(false)
  const leftPaneRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!dragging) return
    let width = leftWidth
    let frame = 0
    const move = (e: MouseEvent) => {
      width = Math.max(30, Math.min(70, (e.clientX / window.innerWidth) * 100))
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (leftPaneRef.current) leftPaneRef.current.style.width = `${width}%`
      })
    }
    const release = () => { setLeftWidth(width); setDragging(false) }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', release)
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.body.classList.add('ws-resizing')
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', release)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      document.body.classList.remove('ws-resizing')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging])

  const startDrag = useCallback(() => setDragging(true), [])

  return { leftWidth, dragging, startDrag, leftPaneRef }
}
