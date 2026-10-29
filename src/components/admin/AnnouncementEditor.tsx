'use client'

import { useState } from 'react'
import { plainExcerpt, type AppNotification } from '@/lib/notifications'
import AnnouncementBody from '@/components/notifications/AnnouncementBody'
import NotificationItem from '@/components/notifications/NotificationItem'

// An announcement's title and Markdown message, with a preview of how it
// looks in the bell and on its page. Used for new announcements and for
// special messages.

export const TITLE_MAX = 120
export const BODY_MAX = 10000

export default function AnnouncementEditor({ id, title, body, onTitle, onBody, disabled, titlePlaceholder, bodyPlaceholder }: {
  id: string
  title: string
  body: string
  onTitle: (title: string) => void
  onBody: (body: string) => void
  disabled?: boolean
  titlePlaceholder?: string
  bodyPlaceholder?: string
}) {
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  const titleText = title.trim()
  const bodyText = body.trim()

  const sample: AppNotification = {
    id: 'preview',
    kind: 'announcement',
    actor_id: null,
    announcement_id: null,
    project_id: null,
    task_id: null,
    contribution_id: null,
    data: { title: titleText || 'Your title', excerpt: plainExcerpt(bodyText) || 'Your message' },
    read_at: null,
    created_at: new Date().toISOString(),
    actor: null,
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-baseline justify-between mb-2">
          <label htmlFor={`${id}-title`} className="text-xs font-extrabold uppercase tracking-[1.5px] text-black">Title</label>
          <span className={`text-xs font-bold tabular-nums ${title.length >= TITLE_MAX ? 'text-red' : 'text-dim'}`}>{title.length}/{TITLE_MAX}</span>
        </div>
        <input
          id={`${id}-title`}
          value={title}
          onChange={e => onTitle(e.target.value)}
          maxLength={TITLE_MAX}
          disabled={disabled}
          placeholder={titlePlaceholder}
          className="w-full px-4 py-3 bg-white border-2 border-black rounded-lg text-base font-bold text-black placeholder:font-medium placeholder:text-dim focus:outline-none focus:shadow-nb-sm transition-shadow"
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1" role="tablist" aria-label="Message">
            {(['write', 'preview'] as const).map(t => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`px-3 py-1 rounded-md text-xs font-extrabold uppercase tracking-[1.5px] transition-colors ${
                  tab === t ? 'bg-black text-white' : 'text-black hover:bg-bright-yellow'
                }`}
              >
                {t === 'write' ? 'Message' : 'Preview'}
              </button>
            ))}
          </div>
          <span className={`text-xs font-bold tabular-nums ${body.length >= BODY_MAX ? 'text-red' : 'text-dim'}`}>
            {body.length.toLocaleString()}/{BODY_MAX.toLocaleString()}
          </span>
        </div>

        {tab === 'write' ? (
          <>
            <textarea
              value={body}
              onChange={e => onBody(e.target.value)}
              maxLength={BODY_MAX}
              disabled={disabled}
              rows={10}
              aria-label="Message"
              placeholder={bodyPlaceholder}
              className="w-full px-4 py-3 bg-white border-2 border-black rounded-lg text-[15px] leading-relaxed font-medium text-black placeholder:text-dim resize-y min-h-[200px] focus:outline-none focus:shadow-nb-sm transition-shadow"
            />
            <p className="mt-1.5 text-xs text-dim">
              Markdown works: <code className="font-bold text-dark-gray">**bold**</code>, <code className="font-bold text-dark-gray">_italic_</code>,{' '}
              <code className="font-bold text-dark-gray">[link](https://…)</code>, <code className="font-bold text-dark-gray">- lists</code>, <code className="font-bold text-dark-gray">## headings</code>.
            </p>
          </>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-bold text-dim mb-1.5">In the notification bell</p>
              <div className="border-2 border-black rounded-xl overflow-hidden max-w-sm pointer-events-none" aria-hidden="true">
                <NotificationItem n={sample} variant="menu" onOpen={() => {}} />
              </div>
            </div>
            <div>
              <p className="text-xs font-bold text-dim mb-1.5">On its page</p>
              <div className="border-2 border-black rounded-xl p-5 sm:p-6 bg-white min-h-[200px]">
                <h2 className="text-2xl font-extrabold text-black leading-tight break-words">{titleText || <span className="text-dim">Your title</span>}</h2>
                <div className="mt-4 pt-4 border-t-2 border-black/10">
                  {bodyText ? <AnnouncementBody text={bodyText} /> : <p className="text-sm text-dim">Nothing to preview yet.</p>}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
