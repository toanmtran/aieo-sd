-- Migration 043: Purge Google AI Studio (gemini) telemetry
--
-- OpenRouter is the production provider; the gemini path is only used by
-- admins for occasional testing. Historical gemini rows now drown out the
-- signal in the admin dashboard, so this migration permanently deletes:
--   1. ai_feedback_calls   where ai_provider = 'gemini'
--   2. ai_feedback_jobs    where ai_provider = 'gemini'
--   3. api_keys            that no longer have any referencing calls
--      (these are the Google AI Studio key rows; the OpenRouter key row
--      is still referenced by remaining calls and survives)
--
-- Foreign keys absorb the cleanup gracefully:
--   - ai_feedback_calls.parent_call_id  → ai_feedback_calls   ON DELETE SET NULL
--   - ai_feedback_calls.api_key_id      → api_keys            ON DELETE SET NULL
--   - credit_transactions.job_id        → ai_feedback_jobs    ON DELETE SET NULL
-- so the credit ledger keeps its history; only the job linkage is nulled.
--
-- Re-running this migration is a no-op once the rows are gone.

begin;

delete from public.ai_feedback_calls
 where ai_provider = 'gemini';

delete from public.ai_feedback_jobs
 where ai_provider = 'gemini';

delete from public.api_keys
 where id not in (
   select api_key_id
     from public.ai_feedback_calls
    where api_key_id is not null
 );

commit;
