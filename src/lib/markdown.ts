import { marked } from 'marked'
import DOMPurify from 'dompurify'

// Markdown (GitHub flavour, single line breaks kept) to sanitised HTML, for
// chat replies, remarks and announcements. Sanitising needs a DOM, so on the
// server this returns the raw HTML; callers render it in the browser.
export function renderMarkdown(text: string): string {
  if (!text) return ''
  const html = marked.parse(text, { breaks: true, gfm: true }) as string
  return typeof window !== 'undefined' ? DOMPurify.sanitize(html) : html
}
