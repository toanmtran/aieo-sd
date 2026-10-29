// Date windows for the admin pages' range controls.
//
// A preset range ('7d' | '14d' | '30d' | 'lifetime') ends now; 'lifetime'
// starts at the unix epoch so every row is included. A custom range runs
// from the start of its first day to the end of its last, in local time, so
// picking "today" includes today's calls. The usage chart uses hourly
// buckets for spans of two weeks or less, so short ranges don't collapse to
// one bar.

export type StatsRange = 'lifetime' | '30d' | '14d' | '7d' | 'custom'
export type StatsWindow = { start: Date; end: Date; bucket: 'hour' | 'day' }

const DAY_MS = 24 * 3600 * 1000

export function selectedWindow(range: StatsRange, customStart: string, customEnd: string): StatsWindow {
  if (range === 'custom' && customStart && customEnd) {
    const start = new Date(customStart + 'T00:00:00')
    const end = new Date(customEnd + 'T23:59:59.999')
    if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && end > start) {
      return { start, end, bucket: (end.getTime() - start.getTime()) / DAY_MS > 14 ? 'day' : 'hour' }
    }
    // An incomplete or reversed custom range falls back to the default.
  }
  const preset = range === 'custom' ? '30d' : range
  const days = { '7d': 7, '14d': 14, '30d': 30, lifetime: null }[preset]
  return {
    start: days ? new Date(Date.now() - days * DAY_MS) : new Date(0),
    end: new Date(),
    bucket: preset === '7d' || preset === '14d' ? 'hour' : 'day',
  }
}
