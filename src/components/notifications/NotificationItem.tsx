'use client'

import Link from 'next/link'
import { ADMIN_SENDER, describeNotification, type AppNotification } from '@/lib/notifications'
import { timeAgo } from '@/lib/time'

// One notification, in the bell's dropdown ('menu'), on /notifications
// ('page') or as a toast. Unread items are bold with a dot; read ones are
// greyed. A small badge on the avatar says what kind it is, with an icon as
// well as a colour (accepted and declined differ by more than colour).
// Announcements show Admin and the app's icon, never the admin's own.

function KindBadge({ n }: { n: AppNotification }) {
  const declined = n.kind === 'request_reviewed' && n.data.outcome === 'declined'
  const accepted = n.kind === 'request_reviewed' && !declined
  const bg =
    n.kind === 'announcement' ? 'bg-golden-yellow text-black'
    : n.kind === 'workspace_invite' ? 'bg-lavender text-black'
    : n.kind === 'update_request' ? 'bg-bright-yellow text-black'
    : accepted ? 'bg-teal text-white'
    : 'bg-red text-white'
  return (
    <span className={`absolute -bottom-1 -right-1 w-[18px] h-[18px] rounded-full border-2 border-black flex items-center justify-center ${bg}`} aria-hidden="true">
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        {n.kind === 'announcement' && <><path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a3 3 0 0 1 0 6"/></>}
        {n.kind === 'workspace_invite' && <><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="16" y1="11" x2="22" y2="11"/></>}
        {n.kind === 'update_request' && <><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></>}
        {accepted && <polyline points="20 6 9 17 4 12"/>}
        {declined && <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>}
      </svg>
    </span>
  )
}

export function NotificationAvatar({ n, size }: { n: AppNotification; size: number }) {
  const name = n.actor?.display_name || ''
  return (
    <span className="relative block shrink-0" style={{ width: size, height: size }}>
      {n.kind === 'announcement' ? (
        <img src={ADMIN_SENDER.avatarUrl} alt="" className="block w-full h-full" />
      ) : n.actor?.avatar_url ? (
        <img
          src={n.actor.avatar_url}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full rounded-full object-cover border-2 border-black"
        />
      ) : (
        <span className="w-full h-full rounded-full bg-pink border-2 border-black flex items-center justify-center text-sm font-extrabold text-black">
          {name.charAt(0).toUpperCase() || 'A'}
        </span>
      )}
      <KindBadge n={n} />
    </span>
  )
}

export default function NotificationItem({ n, variant, onOpen }: {
  n: AppNotification
  variant: 'menu' | 'page' | 'toast'
  onOpen: (n: AppNotification) => void
}) {
  const { title, preview, href } = describeNotification(n)
  const unread = !n.read_at
  const fromAdmin = n.kind === 'announcement'
  const avatarSize = variant === 'page' ? 40 : 36

  return (
    <Link
      href={href}
      onClick={() => onOpen(n)}
      className={`group flex items-start gap-3 text-left transition-colors focus-visible:outline-none focus-visible:bg-bright-yellow ${
        variant === 'toast' ? 'py-3.5 pl-4 pr-11' : variant === 'page' ? 'px-5 py-4' : 'px-4 py-3'
      } ${variant === 'toast' ? 'bg-white hover:bg-off-white' : unread ? 'bg-white hover:bg-bright-yellow' : 'bg-off-white hover:bg-bright-yellow'}`}
    >
      <span className={`block shrink-0 ${unread || variant === 'toast' ? '' : 'opacity-60'}`}>
        <NotificationAvatar n={n} size={avatarSize} />
      </span>
      <span className="flex-1 min-w-0">
        <span className={`text-sm leading-snug ${unread || variant === 'toast' ? 'font-extrabold text-black' : 'font-semibold text-dark-gray'} ${variant === 'page' ? 'block' : 'line-clamp-2'}`}>
          {title}
        </span>
        {preview && (
          <span className={`line-clamp-2 text-sm leading-snug mt-0.5 ${unread || variant === 'toast' ? 'text-dark-gray' : 'text-dim'}`}>
            {preview}
          </span>
        )}
        <span className="flex items-center gap-1.5 mt-1 text-xs font-bold text-dim">
          {fromAdmin && (
            <>
              <span className="px-1.5 py-px rounded border border-black bg-golden-yellow text-black text-[10px] font-extrabold uppercase tracking-wide">{ADMIN_SENDER.name}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <time dateTime={n.created_at} title={new Date(n.created_at).toLocaleString()}>{timeAgo(n.created_at)}</time>
        </span>
      </span>
      {unread && variant !== 'toast' && (
        <span className="mt-1.5 w-2.5 h-2.5 rounded-full bg-teal border-2 border-black shrink-0" aria-label="Unread" />
      )}
    </Link>
  )
}
