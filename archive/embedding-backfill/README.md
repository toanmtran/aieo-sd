# Embedding backfill route

`POST /api/admin/backfill-embeddings` was a one-time maintenance route. It
found every task with no `embedding` and generated one through the `embed`
Edge Function. It authenticated with the service-role key as a Bearer
token, and no page called it.

New tasks get their embedding when they are created (`src/app/api/tasks/route.ts`).
That step is non-fatal, so a task created while `embed` was down has no
embedding and won't appear in duplicate-task search. If that ever matters,
this route shows how to fill the gaps: it's one query plus a loop over
`getEmbedding()` from `src/lib/embeddings.ts`.

## Files here

- `src/app/api/admin/backfill-embeddings/route.ts`
