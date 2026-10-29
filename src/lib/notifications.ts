// What the app says about a notification, in one place: the sentence, the
// line of context under it and where opening it goes. Rows come from the
// notifications table (migration 063); `data` is the snapshot taken when
// the event happened, so an item still reads right after the workspace or
// task it mentions is renamed or edited.

export type NotificationKind = 'announcement' | 'workspace_invite' | 'update_request' | 'request_reviewed'

export interface NotificationActor {
  id: string
  display_name: string
  avatar_url: string | null
}

export interface AppNotification {
  id: string
  kind: NotificationKind
  actor_id: string | null
  announcement_id: string | null
  project_id: string | null
  task_id: string | null
  contribution_id: string | null
  data: {
    title?: string
    excerpt?: string
    workspace_title?: string
    task_short_id?: string
    task_type?: 'task1' | 'task2'
    outcome?: 'accepted' | 'declined'
  }
  read_at: string | null
  created_at: string
  actor: NotificationActor | null
}

export const NOTIFICATION_COLUMNS =
  'id, kind, actor_id, announcement_id, project_id, task_id, contribution_id, data, read_at, created_at, actor:profiles!actor_id(id, display_name, avatar_url)'

// Announcements come from Admin, not from the admin who wrote them
// (migration 064): this name and the app's icon stand in for the sender.
export const ADMIN_SENDER = { name: 'Admin', avatarUrl: '/favicon.svg' }

// The bell's dropdown; the full list lives on /notifications.
export const RECENT_LIMIT = 5

// The unread count on a badge.
export function unreadBadge(count: number): string {
  return count > 99 ? '99+' : String(count)
}

function taskLabel(data: AppNotification['data']): string {
  const type = data.task_type === 'task1' ? 'Task 1' : data.task_type === 'task2' ? 'Task 2' : 'Task'
  return data.task_short_id ? `${type} · ${data.task_short_id}` : type
}

export function describeNotification(n: AppNotification): {
  title: string
  preview: string
  href: string
} {
  const who = n.actor?.display_name || 'Someone'
  const { data } = n
  switch (n.kind) {
    case 'announcement':
      return {
        title: data.title || 'Announcement',
        preview: data.excerpt || '',
        href: `/announcements/${n.announcement_id}`,
      }
    case 'workspace_invite':
      return {
        title: `${who} added you to a workspace`,
        preview: [data.workspace_title || taskLabel(data), data.excerpt].filter(Boolean).join(' — '),
        href: `/write/${n.project_id}`,
      }
    case 'update_request':
      return {
        title: `${who} proposed an update to your task`,
        preview: [taskLabel(data), data.excerpt].filter(Boolean).join(' — '),
        href: `/task/${n.task_id}?request=${n.contribution_id}`,
      }
    case 'request_reviewed':
      return {
        title: `${who} ${data.outcome === 'accepted' ? 'accepted' : 'declined'} your update request`,
        preview: [taskLabel(data), data.excerpt].filter(Boolean).join(' — '),
        href: `/task/${n.task_id}?request=${n.contribution_id}`,
      }
  }
}

// A line of plain text from Markdown, as notification_excerpt() makes it in
// the database, for previewing an announcement before it's sent.
export function plainExcerpt(text: string, length = 200): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_>`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length)
}
