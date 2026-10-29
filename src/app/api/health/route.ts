import { NextResponse } from 'next/server'
import { inflightCount } from '@/lib/ai-feedback/worker'

// Lightweight liveness endpoint. Point an external uptime monitor
// (UptimeRobot, cron-job.org, ...) at this path every 5-10 minutes to
// keep the Render free-tier Web Service from spinning down between
// real user traffic. Returns 200 with the in-flight AI job count so
// the monitor's response-time graph doubles as a "is the worker busy?"
// signal.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({
    ok: true,
    inflight: inflightCount(),
    uptime_s: Math.round(process.uptime()),
  })
}
