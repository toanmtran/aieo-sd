import { createServerSupabaseClient, createServiceRoleClient } from '@/lib/supabase/server'
import { getAiFeedbackWordLimit } from '@/lib/utils'
import { runProcessJob } from '@/lib/ai-feedback/worker'
import { MIN_CREDITS_BY_TASK } from '@/lib/ai-feedback/credits'
import { NextResponse } from 'next/server'
import { countWords } from '@/lib/word-count'
import type { AiProvider } from '@/lib/ai-feedback/providers'
import { isFeedbackConfigured } from '@/lib/ai-config'

// This route validates the request, inserts a pending ai_feedback_jobs
// row, and then kicks off the long-running AI worker in-process via
// runProcessJob(). The route returns 202 immediately; the worker
// continues running in the Node.js server for up to ~10 minutes (see
// TOTAL_JOB_BUDGET_MS in src/lib/ai-feedback/worker.ts).
//
// This relies on running on Render (or any Node host that keeps the
// process alive between requests). It will NOT work on Vercel
// serverless functions because they freeze after the response.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Rate limits for AI feedback (subscriber-only route — see the subscription
// gate below). One `ai_feedback_usage` row is recorded per POST, so these
// windows count AI calls (each "Get AI feedback" request), 1:1 with jobs.
const RATE_LIMITS = {
  perMinute: 10,
  perHour: 50,
  perDay: 80,
}

const MAX_INPUT_CHARS = 30_000

export async function POST(request: Request) {
  const supabase = createServerSupabaseClient()

  // 1) Auth
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2) Parse body
  let body: {
    writing_box_id?: unknown
    accepted_text?: unknown
    high_thinking?: unknown
    include_prompt?: unknown
    ai_provider?: unknown
  }
  try { body = await request.json() } catch { body = {} }
  const writing_box_id = typeof body.writing_box_id === 'string' ? body.writing_box_id : ''
  const accepted_text = typeof body.accepted_text === 'string' ? body.accepted_text : ''
  const high_thinking = body.high_thinking === true
  const requestedProvider: AiProvider =
    body.ai_provider === 'openrouter' ? 'openrouter' : 'venice'
  // include_prompt is opt-OUT: defaults to true (historical behaviour), and
  // is only false when the client explicitly sends `false`. Any other value
  // (missing, undefined, null, garbage) is treated as the default.
  const include_prompt = body.include_prompt !== false
  if (!writing_box_id || !accepted_text) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }
  if (accepted_text.length > MAX_INPUT_CHARS) {
    return NextResponse.json({ error: 'Text exceeds maximum length' }, { status: 400 })
  }
  if (!accepted_text.trim()) {
    return NextResponse.json({ error: 'Text is empty' }, { status: 400 })
  }
  const wordCount = countWords(accepted_text)

  // 3) Subscription check
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('user_id, expires_at')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!sub) {
    return NextResponse.json({ error: 'Subscription required' }, { status: 403 })
  }
  if (sub.expires_at && new Date(sub.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: 'Subscription expired' }, { status: 403 })
  }

  // Venice is the default provider for subscribed users (direct API,
  // configured for the primary feedback path). OpenRouter is
  // retained as an admin testing path that bypasses Venice entirely.
  // Non-admin users are always forced onto Venice — which itself falls
  // back to OpenRouter inside the worker if Venice errors.
  let ai_provider: AiProvider = 'venice'
  if (requestedProvider === 'openrouter') {
    const { data: isAdmin } = await supabase.rpc('is_app_admin')
    if (isAdmin !== true) {
      return NextResponse.json({ error: 'OpenRouter AI feedback is admin-only' }, { status: 403 })
    }
    ai_provider = 'openrouter'
  }

  // 4) Verify writing box, project membership, and that the source task
  //    is one we support for AI feedback (task1 OR task2). RLS via the
  //    authenticated client — non-members get null.
  const { data: wb } = await supabase
    .from('writing_boxes')
    .select('id, project_id')
    .eq('id', writing_box_id)
    .maybeSingle()
  if (!wb) {
    return NextResponse.json({ error: 'Writing box not found or access denied' }, { status: 404 })
  }

  const { data: proj } = await supabase
    .from('projects')
    .select('id, source_task_id, question_snapshot')
    .eq('id', wb.project_id)
    .maybeSingle()
  if (!proj) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  const snapshotType = (proj.question_snapshot as { type?: unknown } | null)?.type
  let taskType = snapshotType === 'task1' || snapshotType === 'task2' ? snapshotType : null

  if (!taskType && proj.source_task_id) {
    const { data: task } = await supabase
      .from('tasks')
      .select('type')
      .eq('id', proj.source_task_id)
      .maybeSingle()
    taskType = task?.type === 'task1' || task?.type === 'task2' ? task.type : null
  }

  if (taskType !== 'task1' && taskType !== 'task2') {
    return NextResponse.json({ error: 'AI feedback is only available for Task 1 and Task 2 workspaces' }, { status: 403 })
  }

  // Task-specific word caps. The client gates on this same helper before
  // opening the confirmation modal, but this is the authoritative check -
  // clients can be bypassed.
  const maxInputWords = getAiFeedbackWordLimit(taskType)
  if (wordCount > maxInputWords) {
    return NextResponse.json(
      { error: `AI feedback requires the writing box to contain no more than ${maxInputWords} words (yours has ${wordCount}).` },
      { status: 400 },
    )
  }

  // 5) Rate limit (rolling windows over the last 24h, evaluated server-side
  //    against ai_feedback_usage).
  const service = createServiceRoleClient()
  const now = Date.now()
  const since = new Date(now - 24 * 3600 * 1000).toISOString()
  const { data: recent, error: usageErr } = await service
    .from('ai_feedback_usage')
    .select('created_at')
    .eq('user_id', user.id)
    .gte('created_at', since)
  if (usageErr) {
    return NextResponse.json({ error: 'Rate-limit check failed' }, { status: 500 })
  }
  const ts = (recent ?? []).map(r => new Date(r.created_at).getTime())
  const minuteCount = ts.filter(t => t > now - 60_000).length
  const hourCount = ts.filter(t => t > now - 3_600_000).length
  const dayCount = ts.length
  if (minuteCount >= RATE_LIMITS.perMinute) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perMinute} AI calls per minute` }, { status: 429 })
  }
  if (hourCount >= RATE_LIMITS.perHour) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perHour} AI calls per hour` }, { status: 429 })
  }
  if (dayCount >= RATE_LIMITS.perDay) {
    return NextResponse.json({ error: `Rate limit: max ${RATE_LIMITS.perDay} AI calls per 24 hours` }, { status: 429 })
  }

  // 5.5) Recent-failure cool-down. If the user racked up 5 or more
  // failed jobs in the last 30 minutes, block further attempts until
  // some of those failures roll out of the window. The block is
  // implicit: as failures age past 30 min, the count drops below 5 and
  // the user can try again — no fixed cooldown duration to manage.
  const FAILURE_WINDOW_MS = 30 * 60 * 1000
  const FAILURE_THRESHOLD = 5
  const failureWindowStart = new Date(now - FAILURE_WINDOW_MS).toISOString()
  const { data: recentFailedJobs } = await service
    .from('ai_feedback_jobs')
    .select('id', { count: 'exact', head: false })
    .eq('user_id', user.id)
    .in('status', ['error', 'timeout', 'mixed', 'killed'])
    .gte('created_at', failureWindowStart)
    .limit(FAILURE_THRESHOLD)

  if (recentFailedJobs && recentFailedJobs.length >= FAILURE_THRESHOLD) {
    return NextResponse.json(
      {
        error:
          'AI feedback has failed several times in the last 30 minutes. To protect system stability, please wait a bit and try again — access will reopen automatically as those failures age out.',
      },
      { status: 429 },
    )
  }

  // 6) Verify the database, model and pricing configuration
  //    before we record usage — no point counting a request we can't
  //    actually run.
  const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'AI feedback is not configured' }, { status: 500 })
  }
  if (!isFeedbackConfigured(ai_provider)) {
    return NextResponse.json({ error: 'AI feedback is not configured' }, { status: 500 })
  }

  // 6.5) Credit pre-flight. Every job — Venice or admin-testing OpenRouter
  //      — pays credits. The minimum is per task type and is set generously
  //      enough that a typical high-thinking run finishes inside the
  //      allowance — see MIN_CREDITS_BY_TASK in lib/ai-feedback/credits.ts.
  //      The worker still deducts the *actual* credits at the end; a job
  //      that exceeds the pre-flight allowance is allowed to push the
  //      balance slightly negative (rare in practice).
  {
    const { data: prof, error: profErr } = await service
      .from('profiles')
      .select('credits')
      .eq('id', user.id)
      .maybeSingle()
    if (profErr) {
      return NextResponse.json({ error: 'Credit check failed' }, { status: 500 })
    }
    const balance = Number(prof?.credits ?? 0)
    const required = MIN_CREDITS_BY_TASK[taskType]
    if (balance < required) {
      return NextResponse.json(
        {
          error: 'Insufficient credits',
          credits: balance,
          required,
          task_type: taskType,
        },
        { status: 402 },
      )
    }
  }

  // 7) Record usage BEFORE the kick-off so a failed/aborted call still
  //    counts against the user's quota.
  await service.from('ai_feedback_usage').insert({ user_id: user.id })

  // 8) Create the job row.
  const { data: job, error: jobInsErr } = await service
    .from('ai_feedback_jobs')
    .insert({
      user_id: user.id,
      writing_box_id,
      accepted_text,
      status: 'pending',
      high_thinking,
      include_prompt,
      ai_provider,
    })
    .select('id')
    .single()
  if (jobInsErr || !job) {
    console.error('[ai-feedback] job insert error', jobInsErr)
    return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
  }

  // 9) Fire the long-running worker in-process. We do NOT await — the
  //    work continues in the same Node.js process after this handler
  //    returns. Client subscribes to ai_feedback_jobs via Supabase
  //    Realtime for status updates.
  try {
    runProcessJob(job.id)
  } catch (e: any) {
    console.error('[ai-feedback] runProcessJob threw synchronously', e?.message || e)
    await service
      .from('ai_feedback_jobs')
      .update({
        status: 'error',
        error_message: 'Failed to start AI processing — please try again',
        completed_at: new Date().toISOString(),
      })
      .eq('id', job.id)
    return NextResponse.json(
      { error: 'Failed to start AI processing — please try again' },
      { status: 503 },
    )
  }

  return NextResponse.json({
    ok: true,
    job_id: job.id,
    usage: {
      minute: minuteCount + 1,
      hour: hourCount + 1,
      day: dayCount + 1,
      limits: RATE_LIMITS,
    },
  })
}
