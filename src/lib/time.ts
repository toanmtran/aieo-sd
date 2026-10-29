// How long ago, or on what day, something happened, for lists and
// notifications.

// "Oct 3", with the year only when it isn't this one.
export function shortDate(iso: string, now = Date.now()): string {
  const then = new Date(iso)
  const sameYear = then.getFullYear() === new Date(now).getFullYear()
  return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

// "just now", "5m ago", "3h ago", "2d ago", then a date.
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return shortDate(iso, now)
}

// Making a date formatter is slow (around a twentieth of a millisecond
// each, ~90 times the cost of formatting with one), and toLocaleString with
// options makes a new one on every call. Code that formats many dates, like
// a workspace's tracked changes and comments, shares one per locale and
// options instead; the text is the same.
const formatters = new Map<string, Intl.DateTimeFormat>()
export function dateFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options)
    formatters.set(key, formatter)
  }
  return formatter
}

// "Oct 3, 2:05 PM": when a comment or tracked change was made.
export function clockStamp(d: Date): string {
  let h = d.getHours()
  const m = d.getMinutes().toString().padStart(2, '0')
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12
  return `${dateFormat('default', { month: 'short' }).format(d)} ${d.getDate()}, ${h}:${m} ${ap}`
}
