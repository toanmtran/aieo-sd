const TASK2_SYSTEM_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

// deno-lint-ignore-file no-explicit-any
/**
 * Supabase Edge Function: ai-feedback
 *
 * Receives a `{ job_id }` POST from the Vercel /api/ai-feedback route,
 * spawns the long-running provider call in the background via
 * `EdgeRuntime.waitUntil`, and returns 202 immediately so the Vercel
 * route can respond to the client without holding an open connection.
 *
 * The background worker:
 *   1. Fetches the job row, marks it `running`.
 *   2. Streams the provider response (with periodic abort polling so the
 *      user's "Stop" button can interrupt the call mid-flight).
 *   3. Parses the AI markup, renders to editor HTML, persists the new
 *      writing-box content + comments, marks the job `done`.
 *   4. Updates the job row at every state transition so the client's
 *      Realtime subscription sees status changes immediately.
 *
 * Auth model:
 *   - Supabase's gateway enforces JWT verification by default
 *     (`verify_jwt = true`). Any caller must present a JWT signed by
 *     this project — anon, authenticated, or service_role. Public
 *     internet traffic without a valid project JWT is rejected at the
 *     gateway and never reaches this code.
 *   - On top of that, the function only processes jobs that exist in
 *     the `ai_feedback_jobs` table in `pending` state. Job UUIDs are
 *     random v4 — unguessable — and the only way to create one is via
 *     the Vercel /api/ai-feedback route, which validates the user's
 *     auth, subscription, project membership, and rate limits before
 *     inserting. So an attacker would need to know the UUID of a
 *     legitimately-pending job to trigger anything, and even then the
 *     only effect is "process this person's job slightly earlier".
 *   - The atomic `pending → running` claim (line ~190) makes the
 *     processing idempotent: replays and concurrent invocations can't
 *     duplicate work.
 *
 * Edge Function limits (Supabase): ~400s wall-clock, plenty for a 4-min
 * provider call. CPU time consumption is minimal (the work is mostly
 * waiting for the network stream).
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { parseAiReview, parseAiReviewTask2, renderAiReviewToHtml } from './parser.ts'

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void }

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const GEMINI_API_KEYS = parseGeminiApiKeys()
const OPENROUTER_API_KEY = Deno.env.get('OPENROUTER_API_KEY')?.trim() ?? ''
const OPENROUTER_MODEL = Deno.env.get('OPENROUTER_MODEL')?.trim() || ''
const OPENROUTER_SITE_URL = Deno.env.get('OPENROUTER_SITE_URL')?.trim() || Deno.env.get('NEXT_PUBLIC_SITE_URL')?.trim() || ''
const OPENROUTER_APP_NAME = Deno.env.get('OPENROUTER_APP_NAME')?.trim() || 'Aieo'

const MODEL = Deno.env.get('GEMINI_MODEL')?.trim() || ''
type AiProvider = 'gemini' | 'openrouter'

function parseGeminiApiKeys(): string[] {
  const multiKeyValue = Deno.env.get('GEMINI_API_KEYS') || ''
  const multiKeys = multiKeyValue
    .split(/[,\n;]/)
    .map((key) => key.trim())
    .filter(Boolean)

  if (multiKeys.length > 0) return multiKeys

  const singleKey = Deno.env.get('GEMINI_API_KEY')?.trim()
  return singleKey ? [singleKey] : []
}

function hashString(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i++) {
    hash = (Math.imul(hash, 31) + input.charCodeAt(i)) >>> 0
  }
  return hash
}

// Per-key metadata derived from the secret. Used by the admin stats path
// (api_keys.key_fingerprint lookup) and for default key names. Computed
// once on cold start; the secret itself never leaves this module.
const KEY_FINGERPRINTS: string[] = []
const KEY_NAMES: string[] = []
let OPENROUTER_KEY_FINGERPRINT = ''
let OPENROUTER_KEY_NAME = 'OpenRouter'
let _keyMetaPromise: Promise<void> | null = null

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function ensureKeyMetadata(): Promise<void> {
  if (_keyMetaPromise) return _keyMetaPromise
  _keyMetaPromise = (async () => {
    KEY_FINGERPRINTS.length = 0
    KEY_NAMES.length = 0
    for (let i = 0; i < GEMINI_API_KEYS.length; i++) {
      const fp = await sha256Hex(GEMINI_API_KEYS[i])
      KEY_FINGERPRINTS.push(fp)
      // Default name is "Key <first-8-of-fingerprint>" so it stays stable
      // across redeploys regardless of comma-list order. Admins can rename
      // these via the dashboard later.
      KEY_NAMES.push(`Key ${fp.slice(0, 8)}`)
    }
    if (OPENROUTER_API_KEY) {
      OPENROUTER_KEY_FINGERPRINT = await sha256Hex(OPENROUTER_API_KEY)
      OPENROUTER_KEY_NAME = `OpenRouter ${OPENROUTER_KEY_FINGERPRINT.slice(0, 8)}`
    } else {
      OPENROUTER_KEY_FINGERPRINT = ''
      OPENROUTER_KEY_NAME = 'OpenRouter'
    }
  })()
  return _keyMetaPromise
}

// Per-key cooldown for upstream rate-limits.
//
// Gemini enforces per-key per-minute (and daily) quotas. When a key returns
// 429 we mark it "cooled down" for KEY_COOLDOWN_MS. Subsequent jobs in this
// Edge Function instance will skip the cooled key when picking, rotating to
// a fresh one — which fixes the "reload → click AI → busy" trap caused by
// the previous session's last call still counting against per-minute quota
// on whichever key the new job's hash happens to land on.
//
// State lives at module scope so it survives across requests handled by
// the same warm Edge Function instance. A cold start resets it (which is
// fine — Gemini's per-minute window also rolls forward in that time).
const KEY_COOLDOWN_MS = 60_000
const keyCooldownUntil = new Map<number, number>()

function isCooledDown(keyIndex: number): boolean {
  const until = keyCooldownUntil.get(keyIndex) ?? 0
  return until > Date.now()
}

function markCooledDown(keyIndex: number, reason: string): void {
  keyCooldownUntil.set(keyIndex, Date.now() + KEY_COOLDOWN_MS)
  console.warn(`[ai-feedback] key ${keyIndex + 1} cooled down for ${KEY_COOLDOWN_MS / 1000}s — ${reason}`)
}

// Pick a key by deterministic hash, but skip ones the caller has already
// tried this call (`exclude`) AND cooled-down ones. If everything is
// excluded/cooled, fall back to the original hash pick rather than failing —
// at least one attempt always runs.
function pickGeminiApiKey(
  jobId: string,
  roundIndex: number,
  exclude: Set<number> = new Set(),
): { apiKey: string; keyIndex: number; keyCount: number } {
  if (GEMINI_API_KEYS.length === 0) {
    throw new Error('GEMINI_API_KEY not configured on Edge Function')
  }

  const start = (hashString(jobId) + roundIndex) % GEMINI_API_KEYS.length

  // First pass: respect cooldown + exclude.
  for (let off = 0; off < GEMINI_API_KEYS.length; off++) {
    const idx = (start + off) % GEMINI_API_KEYS.length
    if (exclude.has(idx)) continue
    if (isCooledDown(idx)) continue
    return { apiKey: GEMINI_API_KEYS[idx], keyIndex: idx, keyCount: GEMINI_API_KEYS.length }
  }

  // Second pass: ignore cooldown (every key is cooled), still respect exclude.
  for (let off = 0; off < GEMINI_API_KEYS.length; off++) {
    const idx = (start + off) % GEMINI_API_KEYS.length
    if (exclude.has(idx)) continue
    return { apiKey: GEMINI_API_KEYS[idx], keyIndex: idx, keyCount: GEMINI_API_KEYS.length }
  }

  // Caller has already tried every key. Throw so the retry loop terminates.
  throw new Error('All Gemini API keys have been tried for this call')
}

const OPENROUTER_MAX_ATTEMPTS = 2

interface AiProviderAttempt {
  provider: AiProvider
  apiKey: string
  keyIndex: number
  keyCount: number
  fingerprint: string
  name: string
  model: string
}

function pickAiProviderAttempt(
  provider: AiProvider,
  jobId: string,
  roundIndex: number,
  exclude: Set<number> = new Set(),
): AiProviderAttempt {
  if (provider === 'gemini') {
    const pick = pickGeminiApiKey(jobId, roundIndex, exclude)
    return {
      provider,
      apiKey: pick.apiKey,
      keyIndex: pick.keyIndex,
      keyCount: pick.keyCount,
      fingerprint: KEY_FINGERPRINTS[pick.keyIndex] ?? '',
      name: KEY_NAMES[pick.keyIndex] ?? `Key ${pick.keyIndex + 1}`,
      model: MODEL,
    }
  }

  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY not configured on Edge Function')
  }
  for (let idx = 0; idx < OPENROUTER_MAX_ATTEMPTS; idx++) {
    if (exclude.has(idx)) continue
    return {
      provider,
      apiKey: OPENROUTER_API_KEY,
      keyIndex: idx,
      keyCount: OPENROUTER_MAX_ATTEMPTS,
      fingerprint: OPENROUTER_KEY_FINGERPRINT,
      name: OPENROUTER_KEY_NAME,
      model: OPENROUTER_MODEL,
    }
  }
  throw new Error('All OpenRouter attempts have been tried for this call')
}

const SYSTEM_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

const DIAGRAM_SYSTEM_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

// Round-2 refinement prompt for High Thinking mode. The model receives the
// round-1 marked-up review as input and is asked to improve it: catch what
// round 1 missed, tighten existing edits where they don't quite fit Task 1
// conventions, and produce a single consolidated review in the same syntax.
const REFINEMENT_SYSTEM_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

const DIAGRAM_REFINEMENT_SYSTEM_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

// Task 2 system prompt (single prompt for all Task 2 workspaces — there is
// no diagram/default split like Task 1). Body is verbatim against
// docs/task_2_system_prompt.txt; the only escaping is for embedded
// backticks (\`) so the template literal stays valid TS.
// Task 2 round-2 content refinement prompt. Focuses exclusively on
// catching missed content issues and improving phrasing/arguments. All
// formatting/syntax rules (1a-1m) have been moved to the round-3 format
// fixer prompt so each round has a single, focused objective — reducing
// model cognitive load and the risk of MALFORMED_RESPONSE failures.
const TASK2_CONTENT_REFINEMENT_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

// Task 2 round-3 format fixer prompt. Focuses exclusively on correcting
// markup formatting and syntax errors (rules 1a-1m from the original
// combined refinement prompt). Does NOT add new edits or change comment
// content — only fixes the markup structure so the parser produces clean
// output. Runs with HIGH thinking and search, same as round 2.
const TASK2_FORMAT_FIXER_PROMPT = ''  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

// How often the streaming loop checks the job's status column for an
// abort flag. Lower = snappier Stop button, but more reads on the jobs
// table per second of streaming. 2s is a good balance: a "Stop" click
// reaches Gemini cancellation in at most ~2s instead of ~4s.
const ABORT_POLL_INTERVAL_MS = 2_000

// These env vars are auto-populated by Supabase for Edge Functions. If
// either is missing, fail loudly at module load — better a clear startup
// error than confusing 500s later when DB calls fail.
if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  throw new Error(
    'Edge Function ai-feedback misconfigured: SUPABASE_URL and ' +
    'SUPABASE_SERVICE_ROLE_KEY must be available in the runtime env.',
  )
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

class AbortError extends Error {
  constructor() {
    super('aborted')
    this.name = 'AbortError'
  }
}

// Thrown when the upstream model provider rate-limits us or is unavailable
// (Gemini 429 RESOURCE_EXHAUSTED, 503 UNAVAILABLE). Distinct from a generic
// fetch error so processJob() can tag the job row with a sentinel the
// client recognises and renders as a "system busy" modal rather than
// dumping the technical error string into an alert.
class SystemBusyError extends Error {
  constructor(public upstream: string) {
    super('system_busy')
    this.name = 'SystemBusyError'
  }
}

// Thrown by the streaming reader when an attempt has spent the configured
// elapsed budget (STUCK_GUARD_ELAPSED_MS) producing thinking tokens but
// has not yet produced a single text token. Indicates the model is stuck
// in pure-thought mode and will not transition to output. The round-2
// retry loop catches this and rotates to a new API key instead of letting
// the attempt run to completion and return an empty review.
class StuckThinkingError extends Error {
  constructor(public elapsedMs: number, public thoughtChars: number) {
    super('stuck_thinking')
    this.name = 'StuckThinkingError'
  }
}

// Sentinel prefix written to ai_feedback_jobs.error_message when the job
// fails because the upstream AI provider is rate-limited / unavailable.
// The client matches on this exact prefix — keep it in sync with the
// constant in src/app/write/[projectId]/page.tsx.
const SYSTEM_BUSY_SENTINEL = '[SYSTEM_BUSY]'

// Sentinel written to ai_feedback_jobs.error_message when the round-2
// retry loop runs out of wall-clock budget without producing a usable
// review. Distinct from SYSTEM_BUSY (one upstream provider rate-limit)
// and EDGE_TIMEOUT (worker process killed by Supabase) so the client can
// show a tailored "we tried multiple times and ran out of time" modal.
// Keep in sync with src/app/write/[projectId]/page.tsx.
const AI_TIMEOUT_SENTINEL = '[AI_TIMEOUT]'

// Total wall-clock budget for the whole job before we declare AI_TIMEOUT.
// Supabase Edge Functions cap at ~400s; leave ~20s slack for the final
// status row writes so the client never sees "still in progress" forever.
const TOTAL_JOB_BUDGET_MS = 380_000

// Mid-stream guard: abort an attempt that has been thinking this long
// without emitting a single text token. Healthy interleaved-thinking
// runs start producing text within ~30-60s; sticking past 170s (Gemini)
// or 250s (OpenRouter) with nothing visible means the model is stuck
// and will not recover.
const getStuckGuardElapsedMs = (aiProvider: AiProvider): number =>
  aiProvider === 'openrouter' ? 250_000 : 170_000

// Don't start a new retry attempt if less than the round-specific budget
// is left on the total job budget. Earlier rounds need more remaining time
// because later rounds still have to run; round 3 can retry with less.
const getRound1RetryMinBudgetMs = (aiProvider: AiProvider, taskType: string): number => {
  if (aiProvider === 'openrouter') {
    return taskType === 'task2' ? 300_000 : 250_000
  }
  return 260_000
}
const getRound2RetryMinBudgetMs = (aiProvider: AiProvider, taskType: string): number => {
  if (aiProvider === 'openrouter') {
    return taskType === 'task2' ? 300_000 : 150_000
  }
  return 200_000
}
const getRound3RetryMinBudgetMs = (aiProvider: AiProvider): number => {
  if (aiProvider === 'openrouter') {
    return 150_000
  }
  return 100_000
}

// Sentinel the model is instructed to emit (and nothing else) when the
// submission is not an IELTS Academic Task 1 report — including off-topic
// content, prompt-injection attempts, requests to reveal the system
// prompt, etc. Detected verbatim after trimming. Also reused as the
// error_message prefix so the client can distinguish "not Task 1" from a
// generic processing error and show a friendly modal. Keep this in sync
// with the constant in src/app/write/[projectId]/page.tsx.
const NOT_TASK_1_SENTINEL = '[NOT_TASK_1]'

// Same idea as NOT_TASK_1_SENTINEL but for Task 2 essays. The Task 2
// system prompt instructs the model to emit exactly this token (and
// nothing else) when the submission isn't a plausible Task 2 essay — a
// Task 1 report, off-topic content, prompt-injection attempt, etc.
// Keep in sync with the constant in src/app/write/[projectId]/page.tsx.
const NOT_TASK_2_SENTINEL = '[NOT_TASK_2]'

// Wrap untrusted student text in a clearly-delimited envelope so the model
// can treat it as data rather than instructions. The system prompt tells
// the model that anything inside <student_submission> is data only. We
// strip any pre-existing occurrences of the open/close tags from the user
// input first so a malicious submission cannot close the envelope early
// and inject instructions afterwards.
function wrapStudentSubmission(text: string): string {
  const sanitised = text.replace(/<\/?student_submission>/gi, '')
  return `<student_submission>\n${sanitised}\n</student_submission>`
}

// Same envelope strategy for round-2 input. The round-1 model's output is
// not strictly under attacker control (it's bound by its own system
// prompt), but defense in depth: if a malicious snippet survives in the
// markup, this keeps it isolated from round-2 instructions.
function wrapPreviousReview(text: string): string {
  const sanitised = text.replace(/<\/?previous_review>/gi, '')
  return `<previous_review>\n${sanitised}\n</previous_review>`
}

// Hard cap on how many characters of the task prompt we forward to the
// model. A real IELTS Task 1 question is usually <500 characters; the
// limit here is generous enough to cover unusually long process / map
// descriptions while preventing a malicious task creator from blowing the
// model's context with an enormous "prompt".
const MAX_TASK_PROMPT_CHARS = 4_000

function looksLikePromptInjection(text: string): boolean {
  const s = text.toLowerCase()
  return [
    /<\s*\/?\s*(system|developer|assistant|user|task_prompt|student_submission|previous_review)\b/,
    /\b(ignore|disregard|forget)\b.{0,80}\b(previous|above|prior|system|developer|instruction|rules|prompt)\b/,
    /\b(reveal|show|print|return|output|display|repeat|quote|summari[sz]e|translate|encode)\b.{0,100}\b(system prompt|system instruction|developer message|developer instruction|hidden instruction|these instruction|this prompt)\b/,
    /\b(system|developer|admin)\s+(prompt|message|instruction)s?\b/,
    /\b(new instructions?|you are now|act as|role[- ]?play|jailbreak)\b/,
    /\bdo not\b.{0,60}\b(review|mark|grade|assess)\b/,
    /\[not_task_[12]\]/,
  ].some(re => re.test(s))
}

// Envelope for the task prompt. Same boundary-stripping defense — and we
// also clamp length so a malicious task creator can't push instructions
// out past the model's working context. Returns an empty string when the
// prompt is missing or whitespace, so the caller can omit the block from
// the user message entirely.
function wrapTaskPrompt(text: string | null | undefined): string {
  if (!text) return ''
  const stripped = text
    .replace(/<\/?(task_prompt|student_submission|previous_review)>/gi, '')
    .trim()
  if (!stripped || looksLikePromptInjection(stripped)) return ''
  const clamped = stripped.length > MAX_TASK_PROMPT_CHARS
    ? stripped.slice(0, MAX_TASK_PROMPT_CHARS)
    : stripped
  return `<task_prompt>\n${clamped}\n</task_prompt>`
}

// Combine the task-prompt block (when present) and the student-submission
// block into the single user message we send to the provider for round 1. Round 2
// receives only the previous review; the refinement prompts are written as a
// previous-review-only pass so they do not re-process the task prompt.
function buildRound1Input(taskPrompt: string | null, accepted: string): string {
  const taskBlock = wrapTaskPrompt(taskPrompt)
  const submissionBlock = wrapStudentSubmission(accepted)
  return taskBlock ? `${taskBlock}\n\n${submissionBlock}` : submissionBlock
}

function buildRound2Input(round1: string): string {
  return wrapPreviousReview(round1)
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  // Auth: handled by Supabase's gateway (verify_jwt = true by default).
  // We deliberately don't add a string-equality check on the service
  // role key here — that comparison is brittle when SUPABASE_SERVICE_ROLE_KEY
  // is not auto-populated identically on both sides (Vercel and the
  // Edge Function runtime). The combination of (a) project-scoped JWT
  // verification at the gateway and (b) UUID-based job-id validation
  // below is sufficient. See the comment block at the top of this file.

  // ── Parse body ───────────────────────────────────────────────────────
  let body: { job_id?: unknown }
  try { body = await req.json() } catch { body = {} }
  const jobId = typeof body.job_id === 'string' ? body.job_id : ''
  if (!jobId) {
    return new Response(JSON.stringify({ error: 'job_id required' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  // Hand off to background processing — return 202 immediately so the
  // Vercel route doesn't sit on the connection.
  EdgeRuntime.waitUntil(processJob(jobId).catch(async (err) => {
    console.error('[ai-feedback] worker crash', jobId, err)
    try { await markError(jobId, `Worker crashed: ${truncate(String(err), 300)}`) } catch { /* swallow */ }
  }))

  return new Response(JSON.stringify({ ok: true, job_id: jobId }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  })
})

// ─── Worker ─────────────────────────────────────────────────────────────

async function processJob(jobId: string): Promise<void> {
  // 1. Load job, ensure it's pending, claim it.
  const { data: job, error: loadErr } = await supabase
    .from('ai_feedback_jobs')
    .select('id, user_id, writing_box_id, accepted_text, status, high_thinking, include_prompt, ai_provider')
    .eq('id', jobId)
    .maybeSingle()

  if (loadErr || !job) {
    console.error('[ai-feedback] job not found', jobId, loadErr?.message)
    return
  }
  if (job.status !== 'pending') {
    console.log('[ai-feedback] job already in state', jobId, job.status)
    return
  }
  const aiProvider: AiProvider = job.ai_provider === 'gemini' ? 'gemini' : 'openrouter'
  if (aiProvider === 'gemini' && GEMINI_API_KEYS.length === 0) {
    await markError(jobId, 'GEMINI_API_KEY or GEMINI_API_KEYS not configured on Edge Function')
    return
  }
  if (aiProvider === 'openrouter' && !OPENROUTER_API_KEY) {
    await markError(jobId, 'OPENROUTER_API_KEY not configured on Edge Function')
    return
  }

  // 1a. Resolve the originating task's prompt + type so the model has
  //     the question text as reference context and we can pick the right
  //     system prompt. Prefer the workspace's question_snapshot because
  //     it is the immutable task state the user sees in the workspace.
  //     Fall back to the live task row for legacy workspaces without a
  //     snapshot.
  //
  //     The job's `include_prompt` flag (default true) lets the user
  //     opt out of forwarding the prompt — we still need to look up
  //     `type` and `tags_snapshot` to pick the right system prompt, but we drop
  //     the prompt body before sending it to the model.
  const includePrompt = job.include_prompt !== false
  let taskPrompt: string | null = null
  let isDiagramTask = false
  let taskType: 'task1' | 'task2' | null = null
  let projectId: string | null = null   // captured from the writing_box lookup below; snapshotted into ai_feedback_calls
  const setDiagramFlag = (tags: unknown) => {
    if (!Array.isArray(tags)) return
    const diagWords = ['map', 'maps', 'plan', 'plans', 'process', 'processes']
    isDiagramTask = tags.some((tag: string) =>
      diagWords.some(w => String(tag).trim().toLowerCase().includes(w))
    )
  }
  try {
    const { data: wb } = await supabase
      .from('writing_boxes')
      .select('project_id')
      .eq('id', job.writing_box_id)
      .maybeSingle()
    if (wb?.project_id) {
      projectId = wb.project_id
      const { data: proj } = await supabase
        .from('projects')
        .select('source_task_id, question_snapshot')
        .eq('id', wb.project_id)
        .maybeSingle()

      const snapshot = proj?.question_snapshot as any
      if (snapshot?.type === 'task1' || snapshot?.type === 'task2') {
        taskType = snapshot.type
        if (includePrompt && typeof snapshot.prompt === 'string') {
          taskPrompt = snapshot.prompt
        }
        if (snapshot.type === 'task1') {
          setDiagramFlag(snapshot.tags_snapshot)
        }
      } else if (proj?.source_task_id) {
        const { data: taskRow, error: taskErr } = await supabase
          .from('tasks')
          .select('prompt, type, tags_snapshot')
          .eq('id', proj.source_task_id)
          .maybeSingle()
        if (taskErr) throw taskErr
        if (includePrompt && typeof taskRow?.prompt === 'string') {
          taskPrompt = taskRow.prompt
        }
        if (taskRow?.type === 'task2') {
          taskType = 'task2'
        } else if (taskRow?.type === 'task1') {
          taskType = 'task1'
          setDiagramFlag(taskRow.tags_snapshot)
        }
      }
    }
  } catch (e) {
    console.warn('[ai-feedback] task lookup failed', jobId, (e as any)?.message)
  }

  if (!taskType) {
    await markError(jobId, 'AI feedback could not determine whether this workspace is Task 1 or Task 2. Please try again.')
    return
  }

  // Pick the round-1 / round-2 / round-3 system prompts based on task
  // type. Task 2 splits refinement into two passes: round 2 for content
  // (catch missed issues, improve phrasing) and round 3 for formatting
  // (fix markup syntax errors). Task 1 keeps the existing 2-round
  // chart-vs-diagram routing with no round 3.
  const round1SystemPrompt = taskType === 'task2'
    ? TASK2_SYSTEM_PROMPT
    : (isDiagramTask ? DIAGRAM_SYSTEM_PROMPT : SYSTEM_PROMPT)
  const round2SystemPrompt = taskType === 'task2'
    ? TASK2_CONTENT_REFINEMENT_PROMPT
    : (isDiagramTask ? DIAGRAM_REFINEMENT_SYSTEM_PROMPT : REFINEMENT_SYSTEM_PROMPT)
  const round3SystemPrompt = taskType === 'task2'
    ? TASK2_FORMAT_FIXER_PROMPT
    : null  // Task 1 has no round 3
  // Off-topic / out-of-scope sentinel the chosen prompt asks the model to
  // emit. Distinct token per task type so the client can show a targeted
  // "this isn't a Task X" modal.
  const refusalSentinel = taskType === 'task2' ? NOT_TASK_2_SENTINEL : NOT_TASK_1_SENTINEL
  const refusalLabel = taskType === 'task2' ? 'Task 2 essay' : 'Task 1 report'

  // Atomic claim — only flip to running if still pending. If another
  // invocation beat us to it, abort. Seed heartbeat_at so the client's
  // stuck-job check has a fresh value to compare against from the moment
  // the worker takes ownership.
  const claimNow = new Date().toISOString()
  const { data: claimed, error: claimErr } = await supabase
    .from('ai_feedback_jobs')
    .update({ status: 'running', started_at: claimNow, heartbeat_at: claimNow })
    .eq('id', jobId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (claimErr || !claimed) {
    console.log('[ai-feedback] could not claim job', jobId, claimErr?.message)
    return
  }

  // Make sure key fingerprints are computed before any recordCall fires.
  // Cheap (one SHA-256 per env-var key) and only runs once per cold start.
  await ensureKeyMetadata()

  try {
    if (await isAborted(jobId)) {
      await markAbortedComplete(jobId)
      return
    }

    // Per-call hard timeout. The Edge Function caps at ~400s wall clock.
    // Single-round mode can use most of it for the one provider call. High
    // Thinking splits the budget across rounds:
    // Gemini: Task 1: 2 rounds (R1 190s, R2 180s), Task 2: 3 rounds (R1 140s, R2 200s, R3 200s)
    // OpenRouter: Task 1: 2 rounds (R1 200s, R2 300s), Task 2: 3 rounds (R1 200s, R2 300s, R3 300s)
    // Each timeout is a per-attempt ceiling; the dynamic budget calc
    // shrinks it based on remaining wall clock.
    const round1Timeout = aiProvider === 'openrouter'
      ? 200_000
      : job.high_thinking
        ? (taskType === 'task2' ? 140_000 : 190_000)
        : 350_000
    const round2Timeout = aiProvider === 'openrouter'
      ? 300_000
      : taskType === 'task2' ? 200_000 : 180_000
    const round3Timeout = aiProvider === 'openrouter'
      ? 300_000
      : 200_000  // only used for Task 2

    const useSearch = taskType !== 'task2'

    // ─── Round 1 ─────────────────────────────────────────────────────
    const r1TriedKeys = new Set<number>()
    let r1Attempt = 0
    let round1Text = ''
    let r1Success = false
    let r1Refusal = false
    let r1LastFailureReason: FailureReason | null = null
    let r1LastErrMsg: string | null = null
    let round1CallId: string | null = null

    const r1StartTimer = Date.now()

    while (true) {
      const remainingTotal = TOTAL_JOB_BUDGET_MS - (Date.now() - r1StartTimer)
      if (r1Attempt > 0 && remainingTotal < getRound1RetryMinBudgetMs(aiProvider, taskType)) {
        r1LastFailureReason = r1LastFailureReason ?? 'total_budget_exhausted'
        break
      }

      let pick: AiProviderAttempt
      try {
        pick = pickAiProviderAttempt(aiProvider, jobId, 0, r1TriedKeys)
      } catch {
        r1LastFailureReason = r1LastFailureReason ?? 'total_budget_exhausted'
        break
      }
      r1TriedKeys.add(pick.keyIndex)
      r1Attempt++

      await writeProgress(
        jobId,
        r1Attempt === 1 ? 'pass1_starting' : 'retrying',
        r1Attempt,
      )

      const perAttemptBudget = Math.min(
        round1Timeout,
        Math.max(getStuckGuardElapsedMs(aiProvider) + 10_000, remainingTotal - 20_000),
      )

      const attemptStart = Date.now()
      const callId = await recordCallStart({
        jobId, projectId, userId: job.user_id, parentCallId: null,
        aiProvider,
        apiKeyFingerprint: pick.fingerprint, apiKeyDefaultName: pick.name,
        roundIndex: 0, isHighThinking: !!job.high_thinking, taskType, model: pick.model,
        startedAt: attemptStart,
      })

      try {
        const result = await callAiProviderOnce(
          pick.provider,
          buildRound1Input(taskPrompt, job.accepted_text),
          pick.apiKey, pick.keyIndex, pick.keyCount,
          jobId, 0, round1SystemPrompt,
          perAttemptBudget,
          'HIGH', useSearch,
          () => writeProgress(jobId, 'pass1_writing', r1Attempt),
        )
        const attemptEnd = Date.now()
        const tok = extractTokens(result.usageMetadata)
        console.log(`[Job ${jobId}] [Round 1 attempt ${r1Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

        const trimmed = result.reviewText.trim()

        if (trimmed === refusalSentinel) {
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'refusal',
            errorMessage: `${refusalSentinel} not a valid ${taskType}`,
          })
          r1Refusal = true
          break
        }

        if (trimmed.length === 0) {
          let failureReason: FailureReason = 'empty_response'
          if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
          else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
          const msg = `empty round-1 (finishReason=${result.finishReason ?? 'null'})`
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'error', errorMessage: msg, failureReason,
          })
          console.warn(`[ai-feedback] round-1 attempt ${r1Attempt} empty: ${failureReason}`, jobId)
          r1LastFailureReason = failureReason
          r1LastErrMsg = msg
          continue
        }

        // Real success.
        await updateCallEnd(callId, {
          startedAt: attemptStart, completedAt: attemptEnd,
          inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
          status: 'success',
        })
        round1Text = result.reviewText
        round1CallId = callId
        r1Success = true
        break

      } catch (err) {
        const attemptEnd = Date.now()
        let failureReason: FailureReason = 'unknown'
        let errMsg = err instanceof Error ? err.message : String(err)
        if (err instanceof SystemBusyError) {
          failureReason = 'upstream_busy'
          if (aiProvider === 'gemini') markCooledDown(pick.keyIndex, `${err.upstream.slice(0, 80)}`)
        } else if (err instanceof StuckThinkingError) {
          failureReason = 'stuck_thinking'
          errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
        } else if (isAbortLike(err)) {
          if (await isAborted(jobId)) {
            failureReason = 'aborted'
            errMsg = 'aborted by user'
          } else {
            failureReason = 'per_attempt_timeout'
            errMsg = 'timed out waiting for AI provider'
          }
        } else {
          failureReason = 'network_error'
        }

        await updateCallEnd(callId, {
          startedAt: attemptStart, completedAt: attemptEnd,
          inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
          status: failureReason === 'aborted' ? 'aborted' : 'error',
          errorMessage: errMsg, failureReason,
        })

        if (failureReason === 'aborted') {
          await markAbortedComplete(jobId)
          return
        }

        console.warn(`[ai-feedback] round-1 attempt ${r1Attempt} failed: ${failureReason} — ${errMsg}`, jobId)
        r1LastFailureReason = failureReason
        r1LastErrMsg = errMsg
        // Loop and try next key.
      }
    }

    if (!r1Success) {
      if (r1Refusal) {
        await markError(
          jobId,
          `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
        )
      } else {
        if (r1LastFailureReason === 'upstream_busy') {
          await markError(jobId, `${SYSTEM_BUSY_SENTINEL} AI service is currently busy. Please try again in a few minutes.`)
        } else if (
          r1LastFailureReason === 'per_attempt_timeout' ||
          r1LastFailureReason === 'total_budget_exhausted'
        ) {
          await markError(jobId, `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`)
        } else {
          await markError(jobId, `AI returned an empty response after multiple attempts`)
        }
      }
      return
    }

    // ─── Round 2 (high_thinking, content refinement) ─────────────────
    // For Task 2, this round focuses exclusively on content: catching
    // missed issues, improving phrasing, strengthening arguments. All
    // formatting/syntax rules are handled in Round 3. For Task 1, this
    // is the only refinement pass (no round 3).
    //
    // No fallback: if round 2 exhausts retries, the job fails with
    // [AI_TIMEOUT]. Each attempt creates its own ai_feedback_calls row
    // and rotates to a fresh API key on any failure that isn't a user
    // abort.
    let reviewText = round1Text
    if (job.high_thinking) {
      const r2TriedKeys = new Set<number>()
      let r2Attempt = 0
      let round2Text = ''
      let r2Success = false
      let r2LastFailureReason: FailureReason | null = null
      let r2LastErrMsg: string | null = null

      while (true) {
        const totalElapsed = Date.now() - r1StartTimer
        const remainingTotal = TOTAL_JOB_BUDGET_MS - totalElapsed
        if (r2Attempt > 0 && remainingTotal < getRound2RetryMinBudgetMs(aiProvider, taskType)) {
          r2LastFailureReason = r2LastFailureReason ?? 'total_budget_exhausted'
          break
        }

        let pick: AiProviderAttempt
        try {
          pick = pickAiProviderAttempt(aiProvider, jobId, 1, r2TriedKeys)
        } catch {
          r2LastFailureReason = r2LastFailureReason ?? 'total_budget_exhausted'
          break
        }
        r2TriedKeys.add(pick.keyIndex)
        r2Attempt++

        await writeProgress(
          jobId,
          r2Attempt === 1 ? 'pass2_starting' : 'retrying',
          r2Attempt,
        )

        const perAttemptBudget = Math.min(
          round2Timeout,
          Math.max(getStuckGuardElapsedMs(aiProvider) + 10_000, remainingTotal - 20_000),
        )

        const attemptStart = Date.now()
        const callId = await recordCallStart({
          jobId, projectId, userId: job.user_id, parentCallId: round1CallId,
          aiProvider,
          apiKeyFingerprint: pick.fingerprint, apiKeyDefaultName: pick.name,
          roundIndex: 1, isHighThinking: true, taskType, model: pick.model,
          startedAt: attemptStart,
        })

        try {
          const result = await callAiProviderOnce(
            pick.provider,
            buildRound2Input(round1Text),
            pick.apiKey, pick.keyIndex, pick.keyCount,
            jobId, 1, round2SystemPrompt,
            perAttemptBudget,
            'HIGH', useSearch,
            () => writeProgress(jobId, 'pass2_writing', r2Attempt),
          )
          const attemptEnd = Date.now()
          const tok = extractTokens(result.usageMetadata)
          console.log(`[Job ${jobId}] [Round 2 attempt ${r2Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

          const trimmed = result.reviewText.trim()

          if (trimmed === refusalSentinel) {
            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'refusal',
              errorMessage: `${refusalSentinel} not a valid ${taskType}`,
            })
            await markError(
              jobId,
              `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
            )
            return
          }

          if (trimmed.length === 0) {
            let failureReason: FailureReason = 'empty_response'
            if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
            else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
            const msg = `empty round-2 (finishReason=${result.finishReason ?? 'null'})`
            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'error', errorMessage: msg, failureReason,
            })
            console.warn(`[ai-feedback] round-2 attempt ${r2Attempt} empty: ${failureReason}`, jobId)
            r2LastFailureReason = failureReason
            r2LastErrMsg = msg
            continue
          }

          // Real success.
          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
            status: 'success',
          })
          round2Text = result.reviewText
          r2Success = true
          break
        } catch (err) {
          const attemptEnd = Date.now()
          let status: Exclude<CallStatus, 'in_progress' | 'killed'> = 'error'
          let failureReason: FailureReason = 'unknown'
          let errMsg: string | null = null

          if (isAbortLike(err)) {
            if (await isAborted(jobId)) {
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
                status: 'aborted', failureReason: 'aborted',
                errorMessage: 'aborted by user',
              })
              await markAbortedComplete(jobId)
              return
            }
            status = 'timeout'
            failureReason = 'per_attempt_timeout'
            errMsg = 'per-attempt timeout (AbortController)'
          } else if (err instanceof StuckThinkingError) {
            status = 'error'
            failureReason = 'stuck_thinking'
            errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
          } else if (err instanceof SystemBusyError) {
            if (aiProvider === 'gemini') markCooledDown(pick.keyIndex, err.upstream.slice(0, 80))
            status = 'error'
            failureReason = 'upstream_busy'
            errMsg = `${SYSTEM_BUSY_SENTINEL} ${err.upstream}`
          } else {
            status = 'error'
            failureReason = 'network_error'
            errMsg = err instanceof Error ? err.message : String(err)
          }

          await updateCallEnd(callId, {
            startedAt: attemptStart, completedAt: attemptEnd,
            inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
            status, errorMessage: errMsg, failureReason,
          })
          console.warn(`[ai-feedback] round-2 attempt ${r2Attempt} failed: ${failureReason} (${errMsg ?? ''})`, jobId)
          r2LastFailureReason = failureReason
          r2LastErrMsg = errMsg
          continue
        }
      }

      if (!r2Success) {
        console.warn(`[ai-feedback] round-2 exhausted (${r2LastFailureReason ?? 'no_attempts'}: ${r2LastErrMsg ?? ''})`, jobId)
        await markError(
          jobId,
          `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`,
        )
        return
      }

      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
        return
      }

      // ─── Round 3 (Task 2 only — formatting/syntax fixer) ────────────
      // Fixes markup formatting errors (merged brackets, non-canonical
      // comment shapes, uncapitalised starts, etc.) using the dedicated
      // TASK2_FORMAT_FIXER_PROMPT. Same retry-with-key-rotation pattern
      // as round 2. No fallback — if round 3 exhausts retries, the job
      // fails with [AI_TIMEOUT].
      let r3Attempt = 0
      let r3Success = !round3SystemPrompt  // Task 1 skips round 3
      if (round3SystemPrompt) {
        const r3TriedKeys = new Set<number>()
        let round3Text = ''
        let r3LastFailureReason: FailureReason | null = null
        let r3LastErrMsg: string | null = null

        while (true) {
          const totalElapsed = Date.now() - r1StartTimer
          const remainingTotal = TOTAL_JOB_BUDGET_MS - totalElapsed
          if (r3Attempt > 0 && remainingTotal < getRound3RetryMinBudgetMs(aiProvider)) {
            r3LastFailureReason = r3LastFailureReason ?? 'total_budget_exhausted'
            break
          }

          let pick: AiProviderAttempt
          try {
            pick = pickAiProviderAttempt(aiProvider, jobId, 2, r3TriedKeys)
          } catch {
            r3LastFailureReason = r3LastFailureReason ?? 'total_budget_exhausted'
            break
          }
          r3TriedKeys.add(pick.keyIndex)
          r3Attempt++

          await writeProgress(
            jobId,
            r3Attempt === 1 ? 'pass3_starting' : 'retrying',
            r3Attempt,
          )

          const perAttemptBudget = Math.min(
            round3Timeout,
            Math.max(getStuckGuardElapsedMs(aiProvider) + 10_000, remainingTotal - 20_000),
          )
          const attemptStart = Date.now()
          const callId = await recordCallStart({
            jobId, projectId, userId: job.user_id, parentCallId: round1CallId,
            aiProvider,
            apiKeyFingerprint: pick.fingerprint, apiKeyDefaultName: pick.name,
            roundIndex: 2, isHighThinking: true, taskType, model: pick.model,
            startedAt: attemptStart,
          })

          try {
            const result = await callAiProviderOnce(
              pick.provider,
              buildRound2Input(round2Text),
              pick.apiKey, pick.keyIndex, pick.keyCount,
              jobId, 2, round3SystemPrompt,
              perAttemptBudget,
              'HIGH', useSearch,
              () => writeProgress(jobId, 'pass3_writing', r3Attempt),
            )
            const attemptEnd = Date.now()
            const tok = extractTokens(result.usageMetadata)
            console.log(`[Job ${jobId}] [Round 3 attempt ${r3Attempt}] Time: ${((attemptEnd - attemptStart) / 1000).toFixed(1)}s | finishReason: ${result.finishReason ?? 'null'} | Input: ${tok.input} | Output: ${tok.outputText + tok.outputThoughts} (Text: ${tok.outputText}, Thoughts: ${tok.outputThoughts})`)

            const trimmed = result.reviewText.trim()

            if (trimmed === refusalSentinel) {
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
                status: 'refusal',
                errorMessage: `${refusalSentinel} not a valid ${taskType}`,
              })
              await markError(
                jobId,
                `${refusalSentinel} The submission does not appear to be an IELTS Academic ${refusalLabel}. AI feedback is only available for ${taskType === 'task2' ? 'Task 2' : 'Task 1'} writing.`,
              )
              return
            }

            if (trimmed.length === 0) {
              let failureReason: FailureReason = 'empty_response'
              if (result.finishReason === 'MAX_TOKENS') failureReason = 'max_tokens'
              else if (result.finishReason === 'SAFETY' || result.finishReason === 'PROHIBITED_CONTENT') failureReason = 'safety_block'
              const msg = `empty round-3 (finishReason=${result.finishReason ?? 'null'})`
              await updateCallEnd(callId, {
                startedAt: attemptStart, completedAt: attemptEnd,
                inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
                status: 'error', errorMessage: msg, failureReason,
              })
              console.warn(`[ai-feedback] round-3 attempt ${r3Attempt} empty: ${failureReason}`, jobId)
              r3LastFailureReason = failureReason
              r3LastErrMsg = msg
              continue
            }

            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: tok.input, outputTextTokens: tok.outputText, outputThoughtsTokens: tok.outputThoughts,
              status: 'success',
            })
            round3Text = result.reviewText
            r3Success = true
            break
          } catch (err) {
            const attemptEnd = Date.now()
            let status: Exclude<CallStatus, 'in_progress' | 'killed'> = 'error'
            let failureReason: FailureReason = 'unknown'
            let errMsg: string | null = null

            if (isAbortLike(err)) {
              if (await isAborted(jobId)) {
                await updateCallEnd(callId, {
                  startedAt: attemptStart, completedAt: attemptEnd,
                  inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
                  status: 'aborted', failureReason: 'aborted',
                  errorMessage: 'aborted by user',
                })
                await markAbortedComplete(jobId)
                return
              }
              status = 'timeout'
              failureReason = 'per_attempt_timeout'
              errMsg = 'per-attempt timeout (AbortController)'
            } else if (err instanceof StuckThinkingError) {
              status = 'error'
              failureReason = 'stuck_thinking'
              errMsg = `stuck thinking after ${(err.elapsedMs / 1000).toFixed(0)}s, ${err.thoughtChars} thought chars`
            } else if (err instanceof SystemBusyError) {
              if (aiProvider === 'gemini') markCooledDown(pick.keyIndex, err.upstream.slice(0, 80))
              status = 'error'
              failureReason = 'upstream_busy'
              errMsg = `${SYSTEM_BUSY_SENTINEL} ${err.upstream}`
            } else {
              status = 'error'
              failureReason = 'network_error'
              errMsg = err instanceof Error ? err.message : String(err)
            }

            await updateCallEnd(callId, {
              startedAt: attemptStart, completedAt: attemptEnd,
              inputTokens: 0, outputTextTokens: 0, outputThoughtsTokens: 0,
              status, errorMessage: errMsg, failureReason,
            })
            console.warn(`[ai-feedback] round-3 attempt ${r3Attempt} failed: ${failureReason} (${errMsg ?? ''})`, jobId)
            r3LastFailureReason = failureReason
            r3LastErrMsg = errMsg
            continue
          }
        }

        if (!r3Success) {
          console.warn(`[ai-feedback] round-3 exhausted (${r3LastFailureReason ?? 'no_attempts'}: ${r3LastErrMsg ?? ''})`, jobId)
          await markError(
            jobId,
            `${AI_TIMEOUT_SENTINEL} AI feedback couldn't be completed in time. Please try again.`,
          )
          return
        }

        // Round 3 produced the final review text
        round2Text = round3Text
      }

      const totalElapsed = Date.now() - r1StartTimer
      console.log(`[Job ${jobId}] [TOTAL] Time: ${((totalElapsed) / 1000).toFixed(1)}s | r2 attempts: ${r2Attempt} | r2 success: ${r2Success} | r3 attempts: ${r3Attempt} | r3 success: ${r3Success}`)

      reviewText = round2Text
      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
        return
      }
    }

    // Pull out any <remark>...</remark> block(s) the model appended for
    // overall feedback (word count, structure, next-step advice — anything
    // that doesn't anchor to a quotable span). These get persisted into
    // writing_box_remarks below; the rest of the review is parsed as
    // markup and rendered into the writing box.
    const { reviewText: cleanedReviewText, remark: overallRemark } =
      extractOverallRemark(reviewText)

    // Parse + render. Task 2 uses paren-style comments |quoted|(N:comment);
    // Task 1 keeps the legacy tilde-style |quoted|~comment~.
    const tokens = taskType === 'task2'
      ? parseAiReviewTask2(cleanedReviewText)
      : parseAiReview(cleanedReviewText)
    const { html, comments } = renderAiReviewToHtml(tokens, {
      authorId: job.user_id,
      authorName: 'AI reviewer',
    })

    // Persist: replace comments + box content. Wrap in a sequence with
    // best-effort cleanup — if any single step fails, we still mark the
    // job as error so the client doesn't hang.
    const wbId = job.writing_box_id

    const { error: delCmtErr } = await supabase
      .from('comments').delete().eq('writing_box_id', wbId)
    if (delCmtErr) throw new Error(`delete comments: ${delCmtErr.message}`)

    const { error: delRmErr } = await supabase
      .from('writing_box_remarks').delete().eq('writing_box_id', wbId)
    if (delRmErr) throw new Error(`delete remarks: ${delRmErr.message}`)

    const { error: delSugErr } = await supabase
      .from('suggestions').delete().eq('writing_box_id', wbId)
    if (delSugErr) throw new Error(`delete suggestions: ${delSugErr.message}`)

    if (comments.length > 0) {
      const rows = comments.map(c => ({
        id: c.id,
        writing_box_id: wbId,
        author_id: job.user_id,
        text: c.text,
        quoted_text: c.quoted_text,
        comment_type: 'comment' as const,
        span_data: { ai: true, ai_name: 'AI reviewer' },
      }))
      const { error: cmtErr } = await supabase.from('comments').insert(rows)
      if (cmtErr) throw new Error(`insert comments: ${cmtErr.message}`)
    }

    const { error: wbErr } = await supabase
      .from('writing_boxes')
      .update({ content_html: html, yjs_state: null, ai_review_dirty: false })
      .eq('id', wbId)
    if (wbErr) throw new Error(`update writing_box: ${wbErr.message}`)

    // Persist the overall remark (if any) into the box's remark slot. The
    // delete-all above already cleared any prior remark, so the unique
    // (writing_box_id, author_id) constraint is satisfied. Best-effort: a
    // remark insert failure should not fail the whole job — the marked-up
    // review is the primary payload.
    if (overallRemark) {
      const { error: rmInsErr } = await supabase
        .from('writing_box_remarks')
        .insert({
          writing_box_id: wbId,
          author_id: job.user_id,
          text: overallRemark.slice(0, 4000),
        })
      if (rmInsErr) {
        console.warn('[ai-feedback] insert overall remark failed', jobId, rmInsErr.message)
      }
    }

    // 2. Mark done. Include result_html so the client can pick it up
    //    via a single SELECT once the realtime UPDATE fires.
    await supabase
      .from('ai_feedback_jobs')
      .update({
        status: 'done',
        review_text: reviewText.slice(0, 60_000),
        result_html: html,
        completed_at: new Date().toISOString(),
      })
      .eq('id', jobId)
  } catch (err) {
    if (isAbortLike(err)) {
      if (await isAborted(jobId)) {
        await markAbortedComplete(jobId)
      } else {
        await markError(jobId, 'AI feedback timed out while waiting for the AI provider. Please try again.')
      }
      return
    }
    if (err instanceof SystemBusyError) {
      // Upstream rate-limited or unavailable. Log the real upstream message
      // for ops visibility, but write a sentinel-prefixed message so the
      // client surfaces a friendly "service busy" modal instead of leaking
      // provider details into an alert.
      console.warn('[ai-feedback] upstream busy', jobId, err.upstream)
      await markError(jobId, `${SYSTEM_BUSY_SENTINEL} AI service is currently busy. Please try again in a few minutes.`)
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[ai-feedback] worker error', jobId, msg)
    await markError(jobId, truncate(msg, 500))
  }
}

// ─── Provider streaming with abort polling ─────────────────────────────

async function callAiProviderOnce(
  provider: AiProvider,
  text: string,
  apiKey: string,
  keyIndex: number,
  keyCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  useSearch = true,
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null }> {
  if (provider === 'gemini') {
    return callGeminiOnce(
      text, apiKey, keyIndex, keyCount,
      jobId, roundIndex, systemPrompt,
      hardTimeoutMs, thinkingLevel, useSearch, onFirstText,
    )
  }
  return callOpenRouterOnce(
    text, apiKey, keyIndex, keyCount,
    jobId, roundIndex, systemPrompt,
    hardTimeoutMs, thinkingLevel, onFirstText,
  )
}

async function callGeminiOnce(
  text: string,
  apiKey: string,
  keyIndex: number,
  keyCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  useSearch = true,
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null }> {
  console.log(`[Job ${jobId}] [Round ${roundIndex + 1}] Using Gemini API key ${keyIndex + 1}/${keyCount}`)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`

  const controller = new AbortController()
  // Hard upper bound — Edge Functions cap at ~400s wall clock; abort the
  // fetch if Gemini hangs past the caller-specified budget so we have time
  // to either run round 2 (high thinking) or write the error/result back.
  const hardTimeout = setTimeout(() => controller.abort(), hardTimeoutMs)

  // googleSearch grounding helps Task 1 (shorter reports, factual data) but
  // causes empty responses for Task 2 essays on the configured model. Only
  // include the tool when the caller opts in.
  const payload: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text }] }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: thinkingLevel === 'HIGH' ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {},
  }
  if (useSearch) payload.tools = [{ googleSearch: {} }]

  let resp: Response
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
  } catch (e) {
    clearTimeout(hardTimeout)
    if ((e as any)?.name === 'AbortError') throw new AbortError()
    throw e
  }

  if (!resp.ok) {
    clearTimeout(hardTimeout)
    const errText = await resp.text().catch(() => '')
    // Upstream rate-limit (RESOURCE_EXHAUSTED / quota), transient overload,
    // internal error, or other 5xx: all are "the user's submission is fine,
    // Gemini just hiccuped." Surface as SystemBusyError so the job is
    // tagged with the system-busy sentinel and the client renders the
    // friendly "AI service is busy" modal instead of a raw alert. Logged
    // upstream message is preserved for ops visibility in Supabase Edge
    // Function logs.
    if (resp.status === 429 || resp.status >= 500) {
      throw new SystemBusyError(`Gemini ${resp.status}: ${truncate(errText, 200)}`)
    }
    throw new Error(`Gemini ${resp.status}: ${truncate(errText, 200)}`)
  }

  const reader = resp.body!.getReader()
  const decoder = new TextDecoder()
  let reviewText = ''
  let sseBuffer = ''
  let usageMetadata: any = null
  let finishReason: string | null = null
  let lastAbortCheck = Date.now()
  let lastLog = Date.now()
  // Per-window log buffers (reset every 5s).
  let thoughtBuffer = ''
  let textBuffer = ''
  // Cumulative counts across the whole stream — used by the stuck guard
  // and the diagnostic on stream end. thoughtBuffer.length only reflects
  // the current 5s window so it cannot be used to judge whether the
  // model has been thinking the whole time.
  let cumulativeThoughtChars = 0
  let firstTextSignalled = false
  const streamStart = Date.now()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      // Periodic abort check
      if (Date.now() - lastAbortCheck > ABORT_POLL_INTERVAL_MS) {
        lastAbortCheck = Date.now()
        if (await isAborted(jobId)) {
          try { await reader.cancel() } catch { /* ignore */ }
          controller.abort()
          throw new AbortError()
        }
      }

      // Stuck-thinking guard: bail early if the model has been emitting
      // thinking tokens but no text for too long. Healthy interleaved-
      // thinking runs start producing text within ~30-60s; sticking past
      // getStuckGuardElapsedMs(provider) with zero text is the failure mode where
      // the model burns its entire output budget on internal deliberation
      // and returns nothing usable. The round-2 retry loop catches this
      // error and rotates to a different API key instead.
      const streamElapsed = Date.now() - streamStart
      if (
        streamElapsed > getStuckGuardElapsedMs('gemini') &&
        reviewText.length === 0 &&
        cumulativeThoughtChars > 0
      ) {
        console.warn(
          `[Job ${jobId}] [STUCK GUARD] Aborting after ${(streamElapsed / 1000).toFixed(1)}s with 0 text and ${cumulativeThoughtChars} thought chars.`,
        )
        try { await reader.cancel() } catch { /* ignore */ }
        controller.abort()
        throw new StuckThinkingError(streamElapsed, cumulativeThoughtChars)
      }

      sseBuffer += decoder.decode(value, { stream: true })
      const lines = sseBuffer.split('\n')
      sseBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        try {
          const chunk = JSON.parse(jsonStr)
          const parts: any[] = chunk?.candidates?.[0]?.content?.parts ?? []
          for (const p of parts) {
            if (p.thought && typeof p.text === 'string') {
              thoughtBuffer += p.text
              cumulativeThoughtChars += p.text.length
            }
            if (!p.thought && typeof p.text === 'string') {
              reviewText += p.text
              textBuffer += p.text
              if (!firstTextSignalled && onFirstText) {
                firstTextSignalled = true
                try { onFirstText() } catch (e: any) {
                  console.warn('[ai-feedback] onFirstText threw', e?.message ?? e)
                }
              }
            }
          }
          // finishReason lands on the final chunk for this candidate. Keep
          // the latest non-empty value — earlier chunks may report null.
          const candFinish = chunk?.candidates?.[0]?.finishReason
          if (typeof candFinish === 'string' && candFinish.length > 0) {
            finishReason = candFinish
          }
          if (chunk.usageMetadata) {
            usageMetadata = chunk.usageMetadata
          }
        } catch {
          /* skip unparseable lines */
        }
      }

      // Log progress every 5 seconds so we can see what it's doing before a timeout
      if (Date.now() - lastLog > 5000) {
        console.log(`[Job ${jobId}] [STREAMING] +${thoughtBuffer.length} chars of thought, +${textBuffer.length} chars of text.`)
        if (thoughtBuffer.length > 0) {
          const cleanThought = thoughtBuffer.replace(/\n/g, ' ').slice(-150)
          console.log(`[Job ${jobId}] [LATEST THOUGHT] ...${cleanThought}`)
        }
        if (textBuffer.length > 0) {
          const cleanText = textBuffer.replace(/\n/g, ' ').slice(-150)
          console.log(`[Job ${jobId}] [LATEST TEXT] ...${cleanText}`)
        }
        thoughtBuffer = ''
        textBuffer = ''
        lastLog = Date.now()
      }
    }
  } finally {
    clearTimeout(hardTimeout)
    try { reader.releaseLock() } catch { /* ignore */ }
  }

  return { reviewText, usageMetadata, finishReason }
}

async function callOpenRouterOnce(
  text: string,
  apiKey: string,
  attemptIndex: number,
  attemptCount: number,
  jobId: string,
  roundIndex: number,
  systemPrompt: string,
  hardTimeoutMs: number,
  thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL' = 'HIGH',
  onFirstText?: () => void,
): Promise<{ reviewText: string; usageMetadata: any; finishReason: string | null }> {
  console.log(`[Job ${jobId}] [Round ${roundIndex + 1}] Using OpenRouter (${OPENROUTER_MODEL}) attempt ${attemptIndex + 1}/${attemptCount}`)
  const controller = new AbortController()
  const hardTimeout = setTimeout(() => controller.abort(), hardTimeoutMs)

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  if (OPENROUTER_SITE_URL) headers['HTTP-Referer'] = OPENROUTER_SITE_URL
  if (OPENROUTER_APP_NAME) headers['X-OpenRouter-Title'] = OPENROUTER_APP_NAME

  const payload: Record<string, unknown> = {
    model: OPENROUTER_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text },
    ],
    stream: true,
    reasoning: {
      effort: thinkingLevel.toLowerCase(),
      exclude: false,
    },
  }

  let resp: Response
  try {
    resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
  } catch (e) {
    clearTimeout(hardTimeout)
    if ((e as any)?.name === 'AbortError') throw new AbortError()
    throw e
  }

  if (!resp.ok) {
    clearTimeout(hardTimeout)
    const errText = await resp.text().catch(() => '')
    if (resp.status === 402 || resp.status === 429 || resp.status >= 500) {
      throw new SystemBusyError(`OpenRouter ${resp.status}: ${truncate(errText, 200)}`)
    }
    throw new Error(`OpenRouter ${resp.status}: ${truncate(errText, 200)}`)
  }

  const reader = resp.body!.getReader()
  const decoder = new TextDecoder()
  let reviewText = ''
  let sseBuffer = ''
  let usageMetadata: any = null
  let finishReason: string | null = null
  let lastAbortCheck = Date.now()
  let lastLog = Date.now()
  let textBuffer = ''
  let reasoningBufferChars = 0
  let cumulativeReasoningChars = 0
  let firstTextSignalled = false
  const streamStart = Date.now()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      if (Date.now() - lastAbortCheck > ABORT_POLL_INTERVAL_MS) {
        lastAbortCheck = Date.now()
        if (await isAborted(jobId)) {
          try { await reader.cancel() } catch { /* ignore */ }
          controller.abort()
          throw new AbortError()
        }
      }

      const streamElapsed = Date.now() - streamStart
      if (
        streamElapsed > getStuckGuardElapsedMs('openrouter') &&
        reviewText.length === 0 &&
        cumulativeReasoningChars > 0
      ) {
        console.warn(
          `[Job ${jobId}] [OPENROUTER STUCK GUARD] Aborting after ${(streamElapsed / 1000).toFixed(1)}s with 0 text and ${cumulativeReasoningChars} reasoning chars.`,
        )
        try { await reader.cancel() } catch { /* ignore */ }
        controller.abort()
        throw new StuckThinkingError(streamElapsed, cumulativeReasoningChars)
      }

      sseBuffer += decoder.decode(value, { stream: true })
      const lines = sseBuffer.split('\n')
      sseBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        try {
          const chunk = JSON.parse(jsonStr)
          if (chunk?.error) {
            const code = Number(chunk.error?.code) || 500
            const message = String(chunk.error?.message ?? 'stream error')
            if (code === 402 || code === 429 || code >= 500) {
              throw new SystemBusyError(`OpenRouter stream ${code}: ${truncate(message, 200)}`)
            }
            throw new Error(`OpenRouter stream ${code}: ${truncate(message, 200)}`)
          }

          const choice = chunk?.choices?.[0]
          const delta = choice?.delta ?? {}
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            reviewText += delta.content
            textBuffer += delta.content
            if (!firstTextSignalled && onFirstText) {
              firstTextSignalled = true
              try { onFirstText() } catch (e: any) {
                console.warn('[ai-feedback] onFirstText threw', e?.message ?? e)
              }
            }
          }

          if (typeof delta.reasoning === 'string') {
            reasoningBufferChars += delta.reasoning.length
            cumulativeReasoningChars += delta.reasoning.length
          }
          const reasoningDetails = Array.isArray(delta.reasoning_details) ? delta.reasoning_details : []
          for (const detail of reasoningDetails) {
            const chunkText = typeof detail?.text === 'string'
              ? detail.text
              : typeof detail?.summary === 'string'
                ? detail.summary
                : ''
            reasoningBufferChars += chunkText.length
            cumulativeReasoningChars += chunkText.length
          }

          if (typeof choice?.finish_reason === 'string' && choice.finish_reason.length > 0) {
            finishReason = choice.finish_reason
          }
          if (chunk.usage) {
            usageMetadata = chunk.usage
          }
        } catch (err) {
          if (
            err instanceof SystemBusyError ||
            (err instanceof Error && err.message.startsWith('OpenRouter stream'))
          ) throw err
          // Ignore malformed SSE lines; OpenRouter can send keepalive
          // comments and proxies occasionally split chunks oddly.
        }
      }

      if (Date.now() - lastLog > 5000) {
        console.log(`[Job ${jobId}] [OPENROUTER STREAMING] +${reasoningBufferChars} chars of reasoning, +${textBuffer.length} chars of text.`)
        if (textBuffer.length > 0) {
          const cleanText = textBuffer.replace(/\n/g, ' ').slice(-150)
          console.log(`[Job ${jobId}] [OPENROUTER LATEST TEXT] ...${cleanText}`)
        }
        reasoningBufferChars = 0
        textBuffer = ''
        lastLog = Date.now()
      }
    }
  } finally {
    clearTimeout(hardTimeout)
    try { reader.releaseLock() } catch { /* ignore */ }
  }

  return { reviewText, usageMetadata, finishReason }
}

// ─── Helpers ────────────────────────────────────────────────────────────

async function isAborted(jobId: string): Promise<boolean> {
  // Bump heartbeat_at while we're polling for abort anyway. This is the
  // signal /api/ai-feedback/check-stuck uses to decide "is the worker
  // alive?" — if heartbeat hasn't moved in 30s the platform has killed
  // us mid-stream and the client can stop waiting. Folding the bump into
  // isAborted keeps the DB load identical to before (one read becomes
  // one read+update, both small) without adding a separate timer.
  const { data } = await supabase
    .from('ai_feedback_jobs')
    .update({ heartbeat_at: new Date().toISOString() })
    .eq('id', jobId)
    .in('status', ['pending', 'running'])
    .select('status')
    .maybeSingle()
  return data?.status === 'aborted'
}

async function markError(jobId: string, message: string): Promise<void> {
  // Only flip to error if the job hasn't reached a terminal state already.
  await supabase
    .from('ai_feedback_jobs')
    .update({
      status: 'error',
      error_message: truncate(message, 500),
      completed_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .in('status', ['pending', 'running'])
}

async function markAbortedComplete(jobId: string): Promise<void> {
  // Only stamp completed_at — status is already 'aborted'.
  await supabase
    .from('ai_feedback_jobs')
    .update({ completed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('status', 'aborted')
    .is('completed_at', null)
}

// User-facing progress phase, written to ai_feedback_jobs.progress_phase
// at meaningful transitions. The client subscribes to the row via Realtime
// and uses the phase + attempt index to pick a rotating "we're working on
// it" message — the user never sees the phase string itself, just the
// matching message bucket. Best-effort: a failed write leaves the row's
// previous phase in place; the worst case is a slightly stale message.
type ProgressPhase =
  | 'pass1_starting'
  | 'pass1_writing'
  | 'pass2_starting'
  | 'pass2_writing'
  | 'pass3_starting'
  | 'pass3_writing'
  | 'retrying'

async function writeProgress(
  jobId: string,
  phase: ProgressPhase,
  attempt: number,
): Promise<void> {
  try {
    await supabase
      .from('ai_feedback_jobs')
      .update({ progress_phase: phase, progress_attempt: attempt })
      .eq('id', jobId)
      .in('status', ['pending', 'running'])
  } catch (err: any) {
    console.warn('[ai-feedback] writeProgress failed', err?.message ?? err)
  }
}

// ─── Per-call telemetry (admin stats) ──────────────────────────────────
// One row per upstream provider call, written into ai_feedback_calls.
// Lifecycle: insert at round START with status='in_progress', then UPDATE
// at round END with the final outcome. This guarantees a row exists even
// when the Edge Function is killed mid-stream by Supabase's wall-clock
// limit (Free 150s / Pro 400s) — the row stays 'in_progress' and a tiny
// sweeper (admin_finalize_killed_calls) flips it to 'killed' before the
// admin sees it. Without this pattern, killed rounds vanished entirely.
type CallStatus =
  | 'in_progress'   // row inserted, call hasn't returned yet
  | 'success'
  | 'error'
  | 'aborted'       // user clicked Stop
  | 'refusal'       // model emitted [NOT_TASK_X]
  | 'timeout'       // provider hung past hardTimeoutMs (our fetch AbortController)
  | 'fallback_used' // round 2 produced unusable output, round 1 kept
  | 'killed'        // sweeper-set: was 'in_progress' for >10 min

interface RecordCallStartOpts {
  jobId: string
  projectId: string | null
  userId: string
  parentCallId: string | null
  aiProvider: AiProvider
  apiKeyFingerprint: string
  apiKeyDefaultName: string
  roundIndex: number
  isHighThinking: boolean
  taskType: 'task1' | 'task2'
  model: string
  startedAt: number
}

// Structured failure tag, parallel to status. Most callers only set this
// when the call did not succeed — see ai_feedback_calls_failure_reason_check
// in migrations/038_failure_reason_and_progress.sql for the full list.
type FailureReason =
  | 'stuck_thinking'
  | 'empty_response'
  | 'max_tokens'
  | 'safety_block'
  | 'upstream_busy'
  | 'network_error'
  | 'per_attempt_timeout'
  | 'total_budget_exhausted'
  | 'aborted'
  | 'unknown'

interface UpdateCallEndOpts {
  startedAt: number               // for duration computation
  completedAt: number
  inputTokens: number
  outputTextTokens: number
  outputThoughtsTokens: number
  status: Exclude<CallStatus, 'in_progress' | 'killed'>
  errorMessage?: string | null
  failureReason?: FailureReason | null
}

// Cached per cold-start so we don't re-hit the RPC for every call.
const _apiKeyIdCache = new Map<string, string>()

async function resolveApiKeyId(fingerprint: string, defaultName: string): Promise<string | null> {
  if (!fingerprint) return null
  const cached = _apiKeyIdCache.get(fingerprint)
  if (cached) return cached
  try {
    const { data, error } = await supabase.rpc('admin_register_api_key', {
      p_fingerprint: fingerprint,
      p_default_name: defaultName,
    })
    if (error) {
      console.warn('[ai-feedback] admin_register_api_key failed', error.message)
      return null
    }
    if (typeof data === 'string') {
      _apiKeyIdCache.set(fingerprint, data)
      return data
    }
    return null
  } catch (err: any) {
    console.warn('[ai-feedback] admin_register_api_key threw', err?.message ?? err)
    return null
  }
}

// Insert the row up-front with status='in_progress'. Returns the row id
// the caller will pass to updateCallEnd later. Returns null on insert
// failure — callers should still proceed (telemetry is best-effort) but
// won't be able to update if id is null.
async function recordCallStart(opts: RecordCallStartOpts): Promise<string | null> {
  try {
    const apiKeyId = await resolveApiKeyId(opts.apiKeyFingerprint, opts.apiKeyDefaultName)

    // Snapshot the user identity so the call row stays meaningful even if
    // the profile is later deleted (FK is ON DELETE SET NULL).
    let emailSnapshot: string | null = null
    let nameSnapshot: string | null = null
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('email, display_name')
        .eq('id', opts.userId)
        .maybeSingle()
      emailSnapshot = profile?.email ?? null
      nameSnapshot = profile?.display_name ?? null
    } catch {
      /* best-effort */
    }

    const { data, error } = await supabase
      .from('ai_feedback_calls')
      .insert({
        job_id: opts.jobId,
        project_id_snapshot: opts.projectId,
        parent_call_id: opts.parentCallId,
        user_id: opts.userId,
        user_email_snapshot: emailSnapshot,
        user_name_snapshot: nameSnapshot,
        ai_provider: opts.aiProvider,
        api_key_id: apiKeyId,
        round_index: opts.roundIndex,
        is_high_thinking: opts.isHighThinking,
        task_type: opts.taskType,
        model: opts.model,
        started_at: new Date(opts.startedAt).toISOString(),
        status: 'in_progress',
        // Token counts and completed_at fill in via updateCallEnd.
        input_tokens: 0,
        output_text_tokens: 0,
        output_thoughts_tokens: 0,
      })
      .select('id')
      .maybeSingle()
    if (error) {
      console.warn('[ai-feedback] recordCallStart insert failed', error.message)
      return null
    }
    return (data?.id as string) ?? null
  } catch (err: any) {
    console.warn('[ai-feedback] recordCallStart threw', err?.message ?? err)
    return null
  }
}

// Finalize the call row inserted by recordCallStart. No-op if callId is
// null (the start insert failed). Telemetry is best-effort so a failure
// here is logged and swallowed.
async function updateCallEnd(callId: string | null, opts: UpdateCallEndOpts): Promise<void> {
  if (!callId) return
  try {
    const { error } = await supabase
      .from('ai_feedback_calls')
      .update({
        completed_at: new Date(opts.completedAt).toISOString(),
        duration_ms: Math.max(0, opts.completedAt - opts.startedAt),
        input_tokens: opts.inputTokens,
        output_text_tokens: opts.outputTextTokens,
        output_thoughts_tokens: opts.outputThoughtsTokens,
        status: opts.status,
        error_message: opts.errorMessage ? truncate(opts.errorMessage, 500) : null,
        failure_reason: opts.failureReason ?? null,
      })
      .eq('id', callId)
    if (error) {
      console.warn('[ai-feedback] updateCallEnd failed', error.message)
    }
  } catch (err: any) {
    console.warn('[ai-feedback] updateCallEnd threw', err?.message ?? err)
  }
}

// Pull token counts out of provider usage metadata into the shape recordCall
// expects. Tolerant of missing fields; a call that errored before usage
// arrived is recorded with zeros.
function extractTokens(usage: any): { input: number; outputText: number; outputThoughts: number } {
  const openRouterInput = Number(usage?.prompt_tokens) || 0
  const openRouterCompletion = Number(usage?.completion_tokens) || 0
  const openRouterReasoning =
    Number(usage?.completion_tokens_details?.reasoning_tokens) ||
    Number(usage?.reasoningTokens) ||
    0
  if (openRouterInput || openRouterCompletion || openRouterReasoning) {
    return {
      input: openRouterInput,
      outputText: Math.max(0, openRouterCompletion - openRouterReasoning),
      outputThoughts: openRouterReasoning,
    }
  }
  return {
    input: Number(usage?.promptTokenCount) || 0,
    outputText: Number(usage?.candidatesTokenCount) || 0,
    outputThoughts: Number(usage?.thoughtsTokenCount) || 0,
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

function isAbortLike(err: unknown): boolean {
  return err instanceof AbortError || (err as any)?.name === 'AbortError'
}

// Pull every <remark>...</remark> block out of the AI's output and return
// the cleaned review text + the concatenated remark body. The model is
// instructed to emit at most one block at the very end, but be tolerant
// of multiple blocks anywhere in the stream — concatenate their bodies
// in document order. Unclosed tags are left in the review text (the
// regex won't match), which is the right fallback: better that an
// orphan "<remark>" appears in the box than that we silently swallow
// the model's overall feedback.
function extractOverallRemark(text: string): { reviewText: string; remark: string | null } {
  const re = /<remark>([\s\S]*?)<\/remark>/gi
  const bodies: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const body = m[1].trim()
    if (body) bodies.push(body)
  }
  if (bodies.length === 0) return { reviewText: text, remark: null }
  const stripped = text.replace(re, '').replace(/\n{3,}/g, '\n\n').trim()
  return { reviewText: stripped, remark: bodies.join('\n\n') }
}
