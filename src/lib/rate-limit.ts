// Simple in-memory rate limiter for API routes.
// Counts live in this process and reset on restart, so limits only hold
// while the app runs as a single instance (one Render web service).
// Scaling out would need a shared store such as Postgres or Redis.
const rateMap = new Map<string, { count: number; resetAt: number }>()

export function rateLimit(
  key: string,
  limit: number = 30,
  windowMs: number = 60_000
): { success: boolean; remaining: number } {
  const now = Date.now()
  const entry = rateMap.get(key)

  if (!entry || now > entry.resetAt) {
    rateMap.set(key, { count: 1, resetAt: now + windowMs })
    return { success: true, remaining: limit - 1 }
  }

  if (entry.count >= limit) {
    return { success: false, remaining: 0 }
  }

  entry.count++
  return { success: true, remaining: limit - entry.count }
}

// Cleanup old entries periodically
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    const now = Date.now()
    rateMap.forEach((entry, key) => {
      if (now > entry.resetAt) rateMap.delete(key)
    })
  }, 60_000)
}
