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

- [`use-workspace-project`](../src/lib/workspace/use-workspace-project.ts) owns the project-loading concern.
- [`lock.ts`](../src/lib/workspace/lock.ts) manages acquisition, heartbeat, takeover and release. [`open_workspace`](../supabase/migrations/066_open_workspace.sql) keeps initial content reads under the acquired lock.
- The page retains editing state, DOM refs and ordering-sensitive effects. [`WorkspaceHeader`](../src/components/workspace/WorkspaceHeader.tsx) receives values and callbacks; it performs no fetching or lock acquisition.
- [`comment-tray.ts`](../src/lib/workspace/comment-tray.ts) selects the active box and projects comments/changes into document order. Its small DOM adapter collects span order; the projection handles duplicates, orphaned highlights and cached order when the editor is unmounted on the Plan tab.
- [`use-workspace-sync`](../src/lib/workspace/use-workspace-sync.ts) handles external changes. [`save-on-leave`](../src/lib/workspace/save-on-leave.ts) and the release endpoint coordinate pending saves with leaving.

Lock and autosave timing are deliberately left in their existing owner during this refactor. Moving those effects solely to shorten a file would increase regression risk without establishing a better contract.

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
