import { marked } from 'marked'
import DOMPurify from 'isomorphic-dompurify'

// Sanitize on both server render and client updates.
export function renderMarkdown(text: string): string {
  if (!text) return ''
  const html = marked.parse(text, { breaks: true, gfm: true }) as string
  return DOMPurify.sanitize(html)
}
