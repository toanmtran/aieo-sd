// Text out of a writing-box editor, whose tracked changes are sg-add /
// sg-del spans: what the writing says with every suggestion accepted
// (what AI feedback reviews), and what a copy or a preview should hold.

import { BLOCK_TAGS, countWords } from '@/lib/word-count'

// "All suggestions accepted" plain text. Tree-walks the editor exactly the
// way wc() does so the count split on \s+ equals what the user sees in the
// word-count bar. Using innerText on a detached <div> drops the artificial
// space countBoxWords() inserts between adjacent text nodes (e.g. <span>Hello</span>
// <span>World</span> with no literal whitespace), so the two counts drift —
// the editor would show 568 while the gate computed 557. Both client gate
// and server gate measure THIS string, so they cannot disagree.
export function extractAcceptedText(ed: HTMLElement): string {
  let out = ''
  function walk(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = (node as Text).parentElement
      if (parent && parent.closest('.sg-del')) return
      out += (node as Text).nodeValue + ' '
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    if (el.classList.contains('sg-del')) return
    if (el.tagName === 'BR') { out += '\n'; return }
    for (let c = el.firstChild; c; c = c.nextSibling) walk(c)
    if (BLOCK_TAGS.test(el.tagName)) out += '\n'
  }
  walk(ed)
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function normalizeCopiedEditorText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function extractPreviewText(root: Node, mode: 'accepted' | 'rejected'): string {
  const skipClass = mode === 'rejected' ? 'sg-add' : 'sg-del'
  let out = ''

  function walk(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node as Text).nodeValue ?? ''
      return
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element
      if (el.classList.contains(skipClass)) return
      if (el.tagName === 'BR') {
        out += '\n'
        return
      }
      for (let c = el.firstChild; c; c = c.nextSibling) walk(c)
      if (BLOCK_TAGS.test(el.tagName)) out += '\n'
      return
    }

    for (let c = node.firstChild; c; c = c.nextSibling) walk(c)
  }

  walk(root)
  return normalizeCopiedEditorText(out)
}

export function selectedPreviewText(ed: HTMLElement, mode: 'accepted' | 'rejected'): string | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null

  const parts: string[] = []
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i)
    if (range.collapsed) continue
    try {
      if (!range.intersectsNode(ed)) continue
    } catch {
      continue
    }

    const copyRange = range.cloneRange()
    if (!ed.contains(copyRange.startContainer)) copyRange.setStart(ed, 0)
    if (!ed.contains(copyRange.endContainer)) copyRange.setEnd(ed, ed.childNodes.length)
    const text = extractPreviewText(copyRange.cloneContents(), mode)
    if (text) parts.push(text)
  }

  const text = normalizeCopiedEditorText(parts.join('\n\n'))
  return text || null
}

export function acceptedWordCount(ed: HTMLElement): number {
  return countWords(extractAcceptedText(ed))
}
