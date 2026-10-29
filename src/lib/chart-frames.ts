'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import assets from './chart-frame-assets.json'

// Task charts are user-authored HTML, so each preview runs in an iframe
// sandboxed without allow-same-origin. Two things made pages with many of
// them slow, and this module handles both.

// ── Libraries ─────────────────────────────────────────────────────────────
// A sandboxed frame has an opaque origin, and browsers don't cache what an
// opaque origin downloads: every preview fetched Chart.js (170 KB) and its
// fonts again. The page fetches our copy of each one once, cached as usual,
// and writes it into the frame's HTML. URLs missing from
// chart-frame-assets.json still load from their CDN.

const SCRIPTS: Record<string, string> = assets.scripts
const FONTS: Record<string, string> = assets.fonts

const SCRIPT_TAG = /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi
const LINK_TAG = /<link\b[^>]*\bhref="([^"]+)"[^>]*>/gi

// Each local copy, ready to drop into a frame as a <script> or <style>
// element (null if it couldn't be fetched).
const inlineElements = new Map<string, Promise<string | null>>()

function inlineElement(path: string, tag: 'script' | 'style'): Promise<string | null> {
  let element = inlineElements.get(path)
  if (!element) {
    element = fetch(path)
      .then((res) => (res.ok ? res.text() : null))
      // Inline text must not close its own element early.
      .then((text) => text == null ? null : `<${tag}>${
        text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1').replace(/<!--/g, '<\\!--')
      }</${tag}>`)
      .catch(() => null)
    inlineElements.set(path, element)
  }
  return element
}

function localPathFor(url: string, table: Record<string, string>): string | undefined {
  return table[url.replace(/&amp;/g, '&')]
}

function requestAssets(html: string): Map<string, Promise<string | null>> {
  const requested = new Map<string, Promise<string | null>>()
  const collect = (table: Record<string, string>, tag: 'script' | 'style') => (match: string, url: string) => {
    const path = localPathFor(url, table)
    if (path && !requested.has(path)) requested.set(path, inlineElement(path, tag))
    return match
  }
  html.replace(SCRIPT_TAG, collect(SCRIPTS, 'script'))
  html.replace(LINK_TAG, collect(FONTS, 'style'))
  return requested
}

// Starts fetching what a frame will need while it waits for its turn.
export function preloadFrameAssets(html: string): void {
  requestAssets(html)
}

export async function inlineFrameAssets(html: string): Promise<string> {
  const requested = requestAssets(html)
  if (requested.size === 0) return html
  const elements = new Map<string, string | null>()
  await Promise.all(Array.from(requested, async ([path, element]) => {
    elements.set(path, await element)
  }))

  // A copy that failed to load leaves its tag as it was, on the CDN.
  const swap = (table: Record<string, string>) => (match: string, url: string) =>
    elements.get(localPathFor(url, table) ?? '') ?? match
  return html.replace(SCRIPT_TAG, swap(SCRIPTS)).replace(LINK_TAG, swap(FONTS))
}

// ── Start order ───────────────────────────────────────────────────────────
// Starting a frame costs the page a burst of work, and the frame's own work
// (parsing Chart.js, laying out, drawing) competes with the page for the
// CPU; browsers that keep sandboxed frames in the page's process run it on
// the page's thread outright. Eighteen starting together froze the page, and
// one starting mid-scroll makes the scroll stutter. So frames start a couple
// at a time: those on screen first, then the rest within two screen-heights,
// nearest first, so they're ready before anyone scrolls to them. A frame's
// turn ends when its document has loaded, or after a timeout if it never does.

const MAX_STARTING = 2
const START_TIMEOUT_MS = 4000
const LOOKAHEAD = '200% 0px'

type Waiter = { distance: number; start: (finish: () => void) => void }
const waiting: Waiter[] = [] // nearest first
let starting = 0
let drainScheduled = false

function begin(waiter: Waiter) {
  starting++
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    starting--
    drain()
  }
  const timer = setTimeout(finish, START_TIMEOUT_MS)
  waiter.start(finish)
}

function drain() {
  while (starting < MAX_STARTING && waiting.length > 0) begin(waiting.shift()!)
}

// Joins the queue; the returned function leaves it (a no-op once started).
// Draining waits a tick so every frame that comes into range together is
// queued, and ordered, before the first ones start.
function queueStart(waiter: Waiter): () => void {
  const at = waiting.findIndex((w) => w.distance > waiter.distance)
  waiting.splice(at < 0 ? waiting.length : at, 0, waiter)
  if (!drainScheduled) {
    drainScheduled = true
    setTimeout(() => { drainScheduled = false; drain() }, 0)
  }
  return () => {
    const i = waiting.indexOf(waiter)
    if (i >= 0) waiting.splice(i, 1)
  }
}

export type FrameStart<T extends Element = Element> = {
  ref: (el: T | null) => void
  started: boolean
  done: () => void
}

// The nearest ancestor that scrolls its own content (the workspace's right
// pane, say), or null when that's the page. The lookahead only stretches the
// observer's root, so a frame in a scrolling pane must measure against the
// pane, or one below the pane's fold would wait until scrolled to.
function scrollingAncestor(el: Element): Element | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

// Attach `ref` to the element that holds the frame, render the frame once
// `started` is true, and call `done` from the iframe's onLoad. A frame that
// is hidden (display: none) waits until it's shown.
export function useFrameStart<T extends Element>(): FrameStart<T> {
  const [el, setEl] = useState<T | null>(null)
  const [started, setStarted] = useState(false)
  const finishRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!el || started) return
    let leaveQueue: (() => void) | null = null
    const root = scrollingAncestor(el)
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      const { top, bottom } = entry.boundingClientRect
      const view = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
      leaveQueue = queueStart({
        distance: Math.max(0, top - view.bottom, view.top - bottom),
        start: (finish) => {
          finishRef.current = finish
          setStarted(true)
        },
      })
    }, { root, rootMargin: LOOKAHEAD })
    observer.observe(el)
    return () => {
      observer.disconnect()
      leaveQueue?.()
    }
  }, [el, started])

  // A frame removed before it loads hands its turn on.
  useEffect(() => () => finishRef.current?.(), [])

  const done = useCallback(() => finishRef.current?.(), [])

  return { ref: setEl, started, done }
}

// ── Laid out before loaded ────────────────────────────────────────────────
// Firefox runs a sandboxed frame's document even if the page hasn't laid the
// frame out yet, and until it has, the document has no size and no styles: a
// chart that reads its colour variables straight away gets empty strings and
// draws in black. (While frames downloaded their libraries first, the layout
// always came first.) So the frame goes into the page without a document and
// is pointed at `src` once the page has painted it. Attach `ref` to the
// iframe and use the returned `src` as its src.
export function useLaidOutSrc(src: string | null): {
  ref: (el: HTMLIFrameElement | null) => void
  src: string | undefined
} {
  const [painted, setPainted] = useState(false)
  const waitingRef = useRef(false)
  const ref = useCallback((el: HTMLIFrameElement | null) => {
    if (!el || waitingRef.current) return
    waitingRef.current = true
    requestAnimationFrame(() => requestAnimationFrame(() => setPainted(true)))
  }, [])
  return { ref, src: painted && src ? src : undefined }
}
