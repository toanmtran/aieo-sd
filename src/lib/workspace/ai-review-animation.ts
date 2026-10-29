/**
 * AI Review Animation
 *
 * Plays back an AI-marked editor as if a human reviewer were typing the
 * changes in real time. The editor is expected to already contain the
 * fully-rendered AI HTML (with `.sg-add`, `.sg-del`, and `.cm-hl` spans)
 * BEFORE this is called — we use that final DOM state for layout, then
 * temporarily switch every annotation span into a "pre-edit" state and
 * progressively reveal each change in document order.
 *
 * Animations:
 *   - sg-add  : text is typed character-by-character into the (initially
 *               empty) span. A blinking caret is shown while typing.
 *   - sg-del  : the span's text is initially shown as plain text. Each
 *               character is then progressively wrapped in a child span
 *               that carries the strikethrough+red styling, mimicking a
 *               reviewer striking through with a pen.
 *   - cm-hl   : the highlight is initially transparent. Removing the
 *               pending class triggers the existing CSS transition on
 *               `.cm-hl` so the highlight fades in.
 *
 * Safety:
 *   - The animation never injects raw HTML — only `textContent`,
 *     `createTextNode`, and `createElement` are used to mutate the DOM.
 *     All AI-supplied text is inserted as plain text.
 *   - On abort, `finalizeAll` is called synchronously to restore every
 *     span to its final visual state, so the editor never ends in a
 *     partial / mid-animation state.
 *   - The function is idempotent on repeat calls and tolerates a span
 *     being detached mid-animation (e.g., if the editor is unmounted).
 */

const PENDING_ADD = 'ws-ai-anim-add-pending'
const ACTIVE_ADD = 'ws-ai-anim-add-active'
const PENDING_DEL = 'ws-ai-anim-del-pending'
const PENDING_CM = 'ws-ai-anim-cm-pending'
const CHAR_WRAPPER = 'ws-ai-anim-char'
const CHAR_APPLIED = 'ws-ai-anim-char-applied'
const STASH_ATTR = 'aiAnimText' // dataset key (data-ai-anim-text)

class AnimationAbortError extends Error {
  constructor() {
    super('AI review animation aborted')
    this.name = 'AbortError'
  }
}

export interface AiAnimationOptions {
  signal?: AbortSignal
  /**
   * If true, `animateAiReview` assumes the caller has ALREADY put the
   * editor into its pre-edit state via `preparePreEditState` and skips
   * doing it again. Used by the admin replay, which calls
   * `preparePreEditState` up front so the "AI thinking" wait and the
   * animation share one continuous DOM state (no transition flash).
   */
  skipPrepare?: boolean
  /** Per-character delay (ms) when typing inserted text. Default 18. */
  insertCharDelay?: number
  /** Per-character delay (ms) when striking deleted text. Default 12. */
  deleteCharDelay?: number
  /** Hold (ms) after a comment highlight fades in. Default 220. */
  commentRevealDelay?: number
  /** Pause (ms) between consecutive change spans. Default 70. */
  changeGapDelay?: number
  /**
   * If true, scroll each animated span into view (smooth, only when not
   * already visible). Default true.
   */
  autoScroll?: boolean
}

const DEFAULTS: Required<Omit<AiAnimationOptions, 'signal' | 'skipPrepare'>> = {
  insertCharDelay: 28,
  // Delete is intentionally a touch slower than insert so the right→left
  // backspace direction is perceivable — at <25ms/char the eye fuses
  // the per-char strikethrough into an all-at-once effect and the
  // direction becomes invisible.
  deleteCharDelay: 32,
  commentRevealDelay: 300,
  changeGapDelay: 110,
  autoScroll: true,
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AnimationAbortError())
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timer = null
      cleanup()
      resolve()
    }, Math.max(0, ms))
    const onAbort = () => {
      if (timer != null) {
        clearTimeout(timer)
        timer = null
      }
      cleanup()
      reject(new AnimationAbortError())
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AnimationAbortError()
}

/**
 * Adapt the per-char delay so very long chunks don't stall the animation.
 * Short chunks animate at full speed; long chunks accelerate progressively.
 */
function adaptiveDelay(base: number, len: number): number {
  if (len <= 25) return base
  if (len <= 60) return Math.max(8, Math.round(base * 0.7))
  if (len <= 120) return Math.max(6, Math.round(base * 0.5))
  return Math.max(4, Math.round(base * 0.35))
}

function ensureVisible(el: HTMLElement): void {
  try {
    const rect = el.getBoundingClientRect()
    const vh = window.innerHeight || document.documentElement.clientHeight
    if (rect.top < 80 || rect.bottom > vh - 80) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  } catch {
    /* DOM may be detached — ignore */
  }
}

/**
 * Replace every direct text descendant of `root` with per-character
 * wrapper spans, all carrying the supplied class names. Existing
 * non-text descendants are left in place. Returns the new wrappers in
 * document order.
 *
 * IMPORTANT: this does NOT touch text that lives inside any nested span
 * (e.g., a sg-add inside a cm-hl) so that nested annotations animate
 * independently in DOM order.
 */
function wrapDirectText(root: HTMLElement, ...classNames: string[]): HTMLElement[] {
  const out: HTMLElement[] = []
  // Snapshot child nodes first (we mutate during iteration).
  const children = Array.from(root.childNodes)
  for (const node of children) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? ''
      if (!text.length) continue
      const frag = document.createDocumentFragment()
      for (const ch of text) {
        const w = document.createElement('span')
        for (const cls of classNames) w.classList.add(cls)
        w.appendChild(document.createTextNode(ch))
        frag.appendChild(w)
        out.push(w)
      }
      root.replaceChild(frag, node)
    }
  }
  return out
}

/** Stash the FINAL plain text of an element into its dataset. */
function stashFinalText(el: HTMLElement): string {
  const text = el.textContent ?? ''
  el.dataset[STASH_ATTR] = text
  return text
}

/** Restore an element to a clean text-node form. Idempotent. */
function unstashToPlain(el: HTMLElement): void {
  if (el.dataset[STASH_ATTR] !== undefined) {
    el.textContent = el.dataset[STASH_ATTR] ?? ''
    delete el.dataset[STASH_ATTR]
  }
}

/** Restore every annotation span in `ed` to its final visible state. */
export function finalizeAll(ed: HTMLElement): void {
  if (!ed) return
  ed.querySelectorAll<HTMLElement>('.sg-add').forEach(span => {
    unstashToPlain(span)
    span.classList.remove(PENDING_ADD, ACTIVE_ADD)
  })
  ed.querySelectorAll<HTMLElement>('.sg-del').forEach(span => {
    unstashToPlain(span)
    span.classList.remove(PENDING_DEL)
  })
  ed.querySelectorAll<HTMLElement>('.cm-hl').forEach(span => {
    span.classList.remove(PENDING_CM)
  })
  // Drop any leftover char wrappers (defensive — finalizeAll might be called
  // mid-animation on abort while wrappers are still present).
  ed.querySelectorAll<HTMLElement>('.' + CHAR_WRAPPER).forEach(w => {
    const parent = w.parentNode
    if (!parent) return
    while (w.firstChild) parent.insertBefore(w.firstChild, w)
    parent.removeChild(w)
  })
  // Normalize adjacent text nodes for clean DOM.
  try { ed.normalize() } catch { /* no-op */ }
}

/**
 * Switch every annotation span in `ed` into its pre-edit visual state:
 * sg-add emptied, sg-del shown as plain text, cm-hl highlight hidden — so
 * the editor visually shows the writing as it was BEFORE the AI review.
 *
 * Normally called internally by `animateAiReview`. Exported so a caller
 * can apply it ahead of time (e.g. the admin replay shows this state for
 * its simulated "AI thinking" wait, then calls `animateAiReview` with
 * `skipPrepare: true` so the wait flows seamlessly into the playback).
 *
 * Calling it twice on the same editor is NOT safe — the second pass would
 * stash the already-cleared text. Pair it with `skipPrepare`.
 */
export function preparePreEditState(ed: HTMLElement): void {
  // sg-add: stash final text, clear contents, mark pending (no underline,
  //         no width).
  ed.querySelectorAll<HTMLElement>('.sg-add').forEach(span => {
    stashFinalText(span)
    span.textContent = ''
    span.classList.add(PENDING_ADD)
  })
  // sg-del: stash final text. Wrap each char of the DIRECT text content in
  //         a CHAR_WRAPPER (so we can flip styling per-char). Mark the
  //         parent as PENDING_DEL — CSS overrides parent strikethrough/
  //         color so the span looks like normal text.
  ed.querySelectorAll<HTMLElement>('.sg-del').forEach(span => {
    stashFinalText(span)
    span.classList.add(PENDING_DEL)
    wrapDirectText(span, CHAR_WRAPPER)
  })
  // cm-hl: just toggle the pending class — CSS handles the rest.
  ed.querySelectorAll<HTMLElement>('.cm-hl').forEach(span => {
    span.classList.add(PENDING_CM)
  })
}

async function animateInsert(
  span: HTMLElement,
  opts: Required<Omit<AiAnimationOptions, 'signal' | 'skipPrepare'>>,
  signal?: AbortSignal,
): Promise<void> {
  const text = span.dataset[STASH_ATTR] ?? ''
  span.classList.remove(PENDING_ADD)
  span.classList.add(ACTIVE_ADD)
  const charMs = adaptiveDelay(opts.insertCharDelay, text.length)
  for (let i = 0; i < text.length; i++) {
    checkAbort(signal)
    const ch = text[i]
    span.appendChild(document.createTextNode(ch))
    let extra = 0
    if (ch === '\n') extra = 40
    else if ('.!?'.includes(ch) && i < text.length - 1) extra = 25
    await delay(charMs + extra, signal)
  }
  span.classList.remove(ACTIVE_ADD)
  // Collapse to a single text node (drops document fragments, etc.)
  span.textContent = text
  delete span.dataset[STASH_ATTR]
}

async function animateDelete(
  span: HTMLElement,
  opts: Required<Omit<AiAnimationOptions, 'signal' | 'skipPrepare'>>,
  signal?: AbortSignal,
): Promise<void> {
  // Char wrappers were created in preparePreEditState. Flip them one at
  // a time to the "applied" state to reveal strikethrough+red styling.
  //
  // Iterate END → START so the deletion looks like a human editor
  // backspacing through the span (last char struck first, working
  // leftward), in contrast to insertions which flow START → END.
  const wrappers = Array.from(
    span.querySelectorAll<HTMLElement>(':scope > .' + CHAR_WRAPPER),
  )
  const charMs = adaptiveDelay(opts.deleteCharDelay, wrappers.length)
  for (let i = wrappers.length - 1; i >= 0; i--) {
    checkAbort(signal)
    wrappers[i].classList.add(CHAR_APPLIED)
    await delay(charMs, signal)
  }
  // All chars revealed — collapse to plain text on the parent and let the
  // standard `.sg-del` rule paint the bounded strikethrough.
  span.classList.remove(PENDING_DEL)
  unstashToPlain(span)
}

async function animateComment(
  span: HTMLElement,
  opts: Required<Omit<AiAnimationOptions, 'signal' | 'skipPrepare'>>,
  signal?: AbortSignal,
): Promise<void> {
  span.classList.remove(PENDING_CM)
  await delay(opts.commentRevealDelay, signal)
}

/**
 * Play the AI review animation. The editor element MUST already contain
 * the final AI-rendered HTML (with sg-add/sg-del/cm-hl spans) — call
 * `editor.innerHTML = result.html` first.
 *
 * Resolves when the animation completes successfully. Rejects with an
 * AbortError if `options.signal` fires. In both cases, the editor is
 * guaranteed to be in its final visual state when the promise settles
 * (success: end of natural playback; abort: synchronous finalize before
 * rethrow).
 */
export async function animateAiReview(
  ed: HTMLElement,
  options: AiAnimationOptions = {},
): Promise<void> {
  const opts: Required<Omit<AiAnimationOptions, 'signal' | 'skipPrepare'>> = {
    insertCharDelay: options.insertCharDelay ?? DEFAULTS.insertCharDelay,
    deleteCharDelay: options.deleteCharDelay ?? DEFAULTS.deleteCharDelay,
    commentRevealDelay: options.commentRevealDelay ?? DEFAULTS.commentRevealDelay,
    changeGapDelay: options.changeGapDelay ?? DEFAULTS.changeGapDelay,
    autoScroll: options.autoScroll ?? DEFAULTS.autoScroll,
  }
  const { signal } = options

  if (signal?.aborted) {
    finalizeAll(ed)
    throw new AnimationAbortError()
  }

  // Normally we flip the editor into its pre-edit state here. When the
  // caller has already done so (admin replay — see `skipPrepare`), skip
  // it: a second pass would stash the already-cleared sg-add text.
  if (!options.skipPrepare) preparePreEditState(ed)

  // Document-order traversal of every annotation span. Comments appear
  // before their nested sg-add/sg-del children (querySelectorAll is
  // pre-order), which is the natural reading order: highlight a region,
  // then animate the edits inside it.
  const all = Array.from(
    ed.querySelectorAll<HTMLElement>('.sg-add, .sg-del, .cm-hl'),
  )

  try {
    for (let i = 0; i < all.length; i++) {
      checkAbort(signal)
      const span = all[i]
      // Bail if the span has been detached (editor unmounted, etc.)
      if (!ed.contains(span)) continue

      if (opts.autoScroll) ensureVisible(span)

      if (span.classList.contains('cm-hl')) {
        await animateComment(span, opts, signal)
      } else if (span.classList.contains('sg-del')) {
        await animateDelete(span, opts, signal)
      } else if (span.classList.contains('sg-add')) {
        await animateInsert(span, opts, signal)
      }

      if (i < all.length - 1) {
        checkAbort(signal)
        await delay(opts.changeGapDelay, signal)
      }
    }
  } catch (err) {
    // Finalize synchronously so the editor is left in a consistent,
    // clean DOM state regardless of where in the animation we aborted.
    finalizeAll(ed)
    throw err
  }

  finalizeAll(ed)
}
