/** OAuth return destinations are local paths; malformed cookies are harmless. */
export function authReturnPath(cookie: string | undefined, fallback: string | null): string {
  let path = fallback ?? '/'
  if (cookie) {
    try { path = decodeURIComponent(cookie) } catch { return '/' }
  }
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\r\n]/.test(path)) return '/'
  return path
}
