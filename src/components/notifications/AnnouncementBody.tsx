'use client'

import { useMemo } from 'react'
import { renderMarkdown } from '@/lib/markdown'

// An announcement's Markdown, as recipients read it and as the admin
// previews it while writing.
export default function AnnouncementBody({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  return (
    <div
      className="prose prose-stone max-w-none text-[15px] leading-relaxed text-dark-gray prose-headings:font-extrabold prose-headings:text-black prose-strong:text-black prose-a:text-teal prose-a:font-bold prose-a:underline-offset-2 prose-li:my-0.5 prose-blockquote:border-l-black prose-blockquote:not-italic [&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
