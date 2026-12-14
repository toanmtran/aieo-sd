# Aieo architecture

Aieo is a modular Next.js application deployed as one Node.js service. Supabase provides authentication, PostgreSQL, row-level security (RLS) and Realtime. The browser uses RLS-protected database operations directly; privileged operations and AI provider calls run on the server.

The design prioritizes understandable feature boundaries, preserving students' edits, enforcing workspace access, and managing long-running AI calls. The current scale does not require separately deployed services for each feature.

## Runtime view

```mermaid
flowchart LR
    Student[Student browser]
    Web[Next.js on Render]
    Auth[Supabase Auth]
    DB[(Postgres and RLS)]
    RT[Supabase Realtime]
    Embed[Embedding Edge Function]
    AI[AI providers]
    Student -->|Pages and privileged API requests| Web
    Student -->|Sign in| Auth
    Student -->|Authenticated reads and writes| DB
    Student <-->|Updates and presence| RT
    RT <--> DB
    Web -->|Authorized privileged operations| DB
    Web --> Embed
    Web --> AI
```

The feedback worker runs **inside the Next.js process**. A persisted job row tracks its progress; it is not an independently deployed durable queue. This distinction matters when discussing server restarts and scalability.

## Responsibilities in the code

| Area | Responsibility | Starting points |
| --- | --- | --- |
| Pages and routes | Compose screens; translate HTTP requests; authorize and prepare server work | [`src/app`](../src/app) |
| Components | Present state, own local interaction, invoke explicit callbacks | [`WorkspaceHeader`](../src/components/workspace/WorkspaceHeader.tsx), [`CommentTrayPanel`](../src/components/workspace/CommentTrayPanel.tsx) |
| Workspace behavior | Load project/content, coordinate locks and synchronization, transform editor state | [`lib/workspace`](../src/lib/workspace), [`comment-tray.ts`](../src/lib/workspace/comment-tray.ts) |
| Chat processing | Run a prepared turn through summarizing, streaming, persistence and accounting | [`turn-stream.ts`](../src/lib/chat/turn-stream.ts) |
| External adapters | Connect to Supabase and AI providers, parse provider responses | [`lib/supabase`](../src/lib/supabase), [`chat/openrouter.ts`](../src/lib/chat/openrouter.ts), [`ai-feedback/providers.ts`](../src/lib/ai-feedback/providers.ts) |
| Shared contracts | Describe data exchanged between modules without owning rendering | [`types/tags.ts`](../src/types/tags.ts), [`workspace/types.ts`](../src/lib/workspace/types.ts), [`types/database.ts`](../src/types/database.ts) |
| Database | Enforce membership, privacy, editing locks and transactional invariants | [`schema.sql`](../supabase/schema.sql), [`migrations`](../supabase/migrations) |

```mermaid
flowchart TD
    Page[Page or route composition] --> UI[UI components]
    Page --> Feature[Feature functions and hooks]
    UI --> Feature
    Feature --> Adapter[Database and provider adapters]
    UI --> Contract[Shared contracts]
    Feature --> Contract
    Adapter --> Contract
```

This is a responsibility map, not a claim that every legacy screen uses identical layers. `lib` includes browser hooks and DOM adapters as well as server modules. Browser workspace types can contain editor DOM handles. Pure transformations such as `buildTrayItems` accept plain inputs so they can be tested independently of React and a live database.

`npm run check:architecture` checks two concrete rules: library/type modules do not import pages or components, and browser runtime import chains do not reach private configuration or server-only imports. Type-only imports are checked separately from runtime imports. This static check supports code review; it does not replace RLS, authorization, or a security audit.

## Opening and editing a workspace

```mermaid
sequenceDiagram
    participant Page as Workspace page
    participant Project as Project loading hook
    participant Lock as Workspace lock hook
    participant DB as Supabase/Postgres
    Page->>Project: Load project and membership
    Project->>DB: RLS-protected project read
    Page->>Lock: Open workspace
    Lock->>DB: open_workspace(project)
    Note over DB: Acquire editing lock and read content in one transaction
    DB-->>Lock: Lock result and content
    Lock-->>Page: Editable or blocked state
    Page->>DB: Autosave changes while holding lock
    Note over DB: RLS enforces membership and current lock
    Page->>DB: Save pending edits and release on leave
```

- [`use-workspace-project`](../src/lib/workspace/use-workspace-project.ts) owns project loading and distinguishes access denial from a connection failure. [`use-workspace-content`](../src/lib/workspace/use-workspace-content.ts) loads required document data together, ignores cancelled reads and exposes retry; a failed read never seeds an empty replacement document.
- [`lock.ts`](../src/lib/workspace/lock.ts) manages acquisition, heartbeat, takeover and release. [`open_workspace`](../supabase/migrations/066_open_workspace.sql) keeps initial content reads under the acquired lock.
- The page retains editing state, DOM refs and ordering-sensitive effects. [`WorkspaceHeader`](../src/components/workspace/WorkspaceHeader.tsx) receives values and callbacks; it performs no fetching or lock acquisition.
- [`comment-tray.ts`](../src/lib/workspace/comment-tray.ts) selects the active box and projects comments/changes into document order. Its small DOM adapter collects span order; the projection handles duplicates, orphaned highlights and cached order when the editor is unmounted on the Plan tab.
- [`use-workspace-sync`](../src/lib/workspace/use-workspace-sync.ts) handles external changes. [`save-on-leave`](../src/lib/workspace/save-on-leave.ts) and the release endpoint coordinate pending saves with leaving.

The [document save hook](../src/lib/workspace/use-document-saves.ts) creates a [SaveCommand](../src/lib/workspace/save-queue.ts) for each edit it submits. The command pairs a snapshot of the document with the function that will write it. The queue calls `execute()` after the previous save for that document finishes. Other boxes can save concurrently. Only a successful response to the latest command clears the pending edit. The [queue tests](../scripts/test-save-queue.mjs) cover delayed writes and reuse of a draft object.

The page keeps the current draft in memory so delayed Realtime updates cannot replace it. After a failed save, the editor offers a retry and warns before the user leaves. The exit beacon carries only the latest pending document data. A disconnected browser can still lose an edit on exit.

The lock hook owns one cancellable lifecycle. It prevents overlapping acquire polls, ignores late responses after navigation, and waits for an outstanding acquire and pending saves before releasing. Renewal reports lost ownership. Locks are per user, not per browser tab; opening the same workspace in several tabs as the same user is not simultaneous editing support.

## A chat turn

```mermaid
sequenceDiagram
    participant Browser
    participant Route as POST /api/chat
    participant Turn as createChatTurnStream
    participant Provider as AI provider
    participant DB as Postgres
    Browser->>Route: Message and referenced edits
    Route->>DB: Validate user, membership, limits and balance
    Route->>DB: Save user message and read context/history
    Route->>Turn: PreparedChatTurn and database client
    opt Older history needs summarizing
        Turn->>Provider: Summarize older messages
    end
    Turn->>Provider: Stream reply
    Turn-->>Browser: Server-sent events
    Turn->>DB: complete_chat_turn (reply, summary and charge in one transaction)
    Turn-->>Browser: Completion event if still connected
```

The route owns the HTTP and access boundary. `PreparedChatTurn` describes the data that passed that boundary. `createChatTurnStream` owns the subsequent lifecycle and receives the existing database client, so tests can substitute storage and provider behavior without production calls.

The stream keeps the existing behavior: unusable replies do not charge credits; partial replies retain their status; failed summaries do not advance the summary marker; browser disconnection stops delivery while server-side completion/accounting continues. The database commits the reply, summary marker and charge together. A stable reply ID prevents a retry from charging twice; completion is sent only after confirmation. If confirmation remains unavailable, the UI asks the user to reload instead of claiming success or promising a zero charge. The external provider call remains outside the database transaction.

## Commands and transaction boundaries

| Command | Responsibility | Failure behavior |
| --- | --- | --- |
| `save_task_revision` (074) | Current task, tag links, snapshot, next version and suggestion review status | Task row lock serializes revisions; a failed history/tag write rolls the whole revision back. |
| `save_and_release_workspace` (073) | Verify membership/lock ownership, persist final writes, then release | Any rejected write rolls back every write and retains ownership. |
| `ensure_workspace_plan` (073) | Initialize a missing plan under the project lock | Retrying cannot seed a second initial plan. |
| `start_feedback_job` (075) | Verify current editor, serialize job admission, capture the saved draft and count usage | Reject duplicate active reviews or callers without the editing lock. Server-only execution. |
| `settle_feedback_job` (071, extended by 075) | Review content/comments/remarks and credit settlement | Never overwrite a changed draft or apply a review after membership is removed; conflicting reviews are not charged. |
| `complete_chat_turn` (071) | Assistant reply, summary and credits | Atomic commit; retry with the same reply ID cannot double charge. |

Task creation, editing and suggestions use [`tasks/input.ts`](../src/lib/tasks/input.ts) for one input contract. Routes translate HTTP and authorization; [`tasks/revisions.ts`](../src/lib/tasks/revisions.ts) names the database command. Workspace question updates derive their snapshot from an authorized task version on the server rather than trusting a client-supplied snapshot.

## Feedback passes and progress

The [worker](../src/lib/ai-feedback/worker.ts) selects the passes for a review and sends the final result to the database. [Each pass](../src/lib/ai-feedback/review-round.ts) tries a finite list of [provider adapters](../src/lib/ai-feedback/providers.ts). The list determines the provider order. The pass handles retries, time limits, refusals and call records. A retry repeats the same input. A later pass receives the previous pass's successful output.

Each adapter translates a review request into provider options and converts the reply into a common result. Both providers currently use the [same stream reader](../src/lib/ai-feedback/provider-stream.ts). A provider with a different protocol would need its own reader. The [worker tests](../scripts/test-feedback-worker.mjs) simulate both providers, including interrupted responses and split UTF-8 characters.

The [browser observer](../src/lib/ai-feedback/wait-for-job.ts) subscribes to changes for one job and periodically reads the row. If another update arrives during a read, the observer ignores intermediate progress from that read. A final result still ends the wait. The [observer tests](../scripts/test-feedback-observer.mjs) control the order of delivery.

Leaving the Write tab detaches the observer. The Stop action asks the server to cancel the job. At completion the database compares the current draft with the one submitted for review. Stale-job recovery covers pending jobs whose process died before starting.

Stored editor HTML and Markdown pass through maintained DOMPurify sanitization at rendering boundaries, including server rendering. Tracked-edit metadata survives sanitization. User-authored chart code remains in its separate iframe sandbox without `allow-same-origin`.

## Loading and caching

[`my-data.ts`](../src/lib/my-data.ts) keeps successful dashboard/usage reads per user in memory and joins duplicate in-flight reads. The visible tab loads first. Once it succeeds, background preloading warms other tabs sequentially. The home page warms the dashboard after its visible data loads; hover/focus can start destination reads earlier.

A failed first read produces an error and retry action; a failed refresh retains the last successful data. These are different from a successful empty result. An acknowledged edit increments the cache revision immediately, so an older in-flight read cannot restore deleted or changed rows. The cache resets on reload, and sign-out reloads the application. This design reduces unnecessary simultaneous reads but does not promise a measured latency or eliminate a hosting cold start.

## Data, authorization and private configuration

- A task is a reusable question. A project is a writing workspace, with a source-task reference and question snapshot. Writing/planning boxes, comments and collaborators belong to the workspace.
- Workspace creation checks source-task visibility before granting membership, then creates the snapshot, owner and initial box atomically. A database trigger also blocks direct inserts or source changes around a private task.
- Feedback completion locks the job row, checks its status, and commits the replacement content, comments, remark and charge together. Cancellation and completion cannot overwrite one another; the settlement marker prevents duplicate charges. Failed transactions preserve the prior review.
- Vocabulary saves include tag creation and associations in one transaction. Box additions/reordering and optional vocabulary deletion with a workspace are also transactional. UI mutation helpers require an acknowledged result before showing success.
- Membership and active editing locks are database invariants. UI controls reflect permission; they do not grant it.
- Ordinary browser queries use the signed-in user's permissions. Service-role operations bypass RLS, so server routes must authorize the caller before invoking them.
- Private AI prompts are loaded on the server from `ai_prompts`. Provider credentials, model choices and commercial settings are supplied privately at runtime. Shared documentation and tests describe contracts using synthetic values.
- Migrations are ordered history. Apply new migrations for database changes; do not rewrite old migrations merely to make the folder shorter.

## Design decisions

| Decision | Benefit | Tradeoff or later trigger |
| --- | --- | --- |
| One application deployment with feature modules | Simple development and operations, straightforward navigation through the code | Extract a service when independent scaling or ownership requires it |
| Direct browser access protected by RLS | Avoid an extra server hop for ordinary data operations | Policies and database functions are essential parts of the application design |
| In-process feedback worker with persisted progress | Fits the current host and exposes progress/recovery information | Restarts can interrupt work; stronger delivery guarantees would require a durable execution mechanism |
| Typed functions, focused hooks and UI callbacks | Responsibilities are explicit without forcing class hierarchies | Some existing stateful screens still need incremental separation |
| Controlled preloading with cached results | Improves likely next navigation while prioritizing the visible page | Cached data can be briefly stale; production latency still needs measurement |

## Validation and presentation evidence

Run `npm run check`, `npm run db:verify`, and `npm run build`. The offline suites cover AI configuration/accounting, dashboard failure/preload behavior, chat lifecycle failure/disconnection paths, mutation acknowledgements, stale cache reads, and tray ordering. Database verification exercises permissions and locks against an in-memory PostgreSQL instance with a Supabase-style bootstrap, including deliberately failed transactions to verify rollback and retry behavior.

For a development-browser smoke test, open a workspace, switch Write/Plan, select and edit a comment, accept/reject a tracked edit, change active boxes, check header controls, then send a chat turn with a configured development provider. Reopen the workspace to confirm saved content. Do not use production credentials in a teammate's development checkout.

The [course mapping](design/course-mapping.md) ties these implementation examples to the supplied lectures. Explain the requirements, trace a successful flow and a failure flow, then show the checks that protect the behavior. Keep remaining limitations visible rather than claiming that file extraction alone makes the whole application fully layered.

## Reproducible validation

`.nvmrc` and `render.yaml` select Node 22.23.5. `package-lock.json` fixes the dependency graph; installs use `npm ci`. Next.js 15 uses asynchronous request cookies and route parameters. The scoped PostCSS overrides pin patched compatible dependencies; keep the audit and production build checks when updating them.

[GitHub Actions](../.github/workflows/check.yml) runs dependency audit, TypeScript, architectural boundary checks, offline regression suites, a fresh PostgreSQL replay with real roles, and a production build. It uses placeholder public configuration and no production secrets. The behavioral suites cover autosave ordering, stale lifecycle responses, failed reads, HTML sanitization, streamed-chat truncation and viewer detachment as well as existing cache, billing and provider logic. Database tests inject late failures to verify rollback, not merely successful CRUD.

These checks do not replace a signed-in browser rehearsal or a production deployment check. They do not prove cold-start latency, external-provider availability or every possible concurrent browser interaction.
