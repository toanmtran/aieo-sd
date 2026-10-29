# Gemini Edge Function (Google AI Studio key rotation)

This was the original AI-feedback backend: a Supabase Edge Function (Deno)
that called Google AI Studio's free-tier API. It rotated across a
comma-separated list of keys (`GEMINI_API_KEYS`) and skipped keys that were
cooling down after a 429. An OpenRouter path for subscribed users was added
to it later.

To tell the rotated keys apart in the admin dashboard, each key was
registered in a `public.api_keys` table by its SHA-256 fingerprint, and
admins could rename or retire keys from `/admin`.

It was replaced by the Node worker in `src/lib/ai-feedback/worker.ts`, which
runs inside the Next.js server on Render and calls only paid providers:
Venice by default, with OpenRouter as the fallback and as an admin option.
With one key per provider, the dashboard now groups usage by provider.

## Files here

- `supabase/functions/ai-feedback/index.ts`: the Edge Function (key rotation, streaming, job processing). Its prompts are emptied here: the AI prompts are private and live in the database (`src/lib/ai-prompts.ts`).
- `supabase/functions/ai-feedback/parser.ts`: its copy of the review-markup parser. The live copy is `src/lib/ai-feedback/parser.ts`.
- `src/app/api/admin/api-keys/**`: the admin routes that listed, renamed and retired keys.
- `test-ai-feedback.js` and `test-ai-feedback-task2.js`: local scripts that sent a sample essay straight to the Gemini API, reading `GEMINI_API_KEY` from `.env.local` (prompts emptied too).

## Removed from live code

- `GEMINI_API_KEY` and `GEMINI_API_KEYS` from `.env.local.example` and `SETUP.md`.
- Key fingerprinting and registration in the worker, and the rotation-era names in its retry loop (`keyIndex`, `TriedKeys` are now `attemptIndex`, `TriedAttempts`).
- The dashboard's "API Keys" table, rename control and "API key" filters and columns. These are now "AI Providers" and "Provider".
- Stale Gemini and "Edge Function" comments in the worker, the workspace page and the admin dashboard.
- The worker-died sentinel was renamed from `[EDGE_TIMEOUT]` to `[WORKER_TIMEOUT]`.

## Database

Migration `053_ai_paid_providers_only.sql`:

- deletes any remaining `ai_provider = 'gemini'` rows and limits `ai_feedback_jobs.ai_provider` and `ai_feedback_calls.ai_provider` to `'openrouter'` and `'venice'`;
- drops `api_keys`, `ai_feedback_calls.api_key_id` and `admin_register_api_key()`;
- rewrites `admin_stats_summary` and `admin_stats_timeseries` to group by provider instead of by key.

## Not archived

The Supabase `embed` Edge Function (`supabase/functions/embed/`) is still
live: task creation stores a prompt embedding, and `/api/similar-tasks` uses
it to warn about duplicate tasks.
