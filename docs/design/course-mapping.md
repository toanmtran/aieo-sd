# Aieo design and the course

This guide connects the implementation to the course's design principles. Use it with the [architecture guide](../architecture.md) and the source code when preparing the report and demonstration. The slide references use the supplied PowerPoint decks' actual slide order. The decks remain outside this repository.

The course's boundary, control, and entity categories describe responsibilities. In this React and TypeScript application, components, hooks, functions, and data types can carry those responsibilities without introducing a class for each one.

## Principles with concrete evidence

| Course concept | Where Aieo applies it | What to explain |
| --- | --- | --- |
| Cohesion and weak coupling: **L07_Architecture**, slides 12–15 | Workspace logic lives under `src/lib/workspace`; chat logic under `src/lib/chat`. Shared feature contracts belong with their feature rather than a particular visual component. | A UI component can change its appearance without becoming the owner of types used by lower-level data code. Group code by the responsibility that changes together. |
| Single responsibility and small interfaces: **L08_Design**, slides 15 and 18 | [`WorkspaceHeader`](../../src/components/workspace/WorkspaceHeader.tsx) renders supplied state and calls action callbacks. [`comment-tray.ts`](../../src/lib/workspace/comment-tray.ts) derives a tray list from comments, changes, and span order. | The header does not fetch data or acquire locks. Tray ordering can be checked independently of rendering the entire workspace. |
| Encapsulating a complex interaction: **L08_Design**, slides 20 and 30–31 | [`api/chat/route.ts`](../../src/app/api/chat/route.ts) prepares an authorized request. [`turn-stream.ts`](../../src/lib/chat/turn-stream.ts) owns the prepared turn's summary, provider stream, persistence, and accounting lifecycle. | Name the input contract and the work each side owns. An HTTP concern should not need to be edited to change how a prepared reply is processed. |
| Separation of presentation and application behavior: **L10_DesignClassesAndDatabase**, slides 23–30 | Workspace components render controls; hooks coordinate project loading, locks, presence, and synchronization; feature functions perform specific transformations. | This is a gradual separation within the existing application. The workspace page still composes these parts and retains significant interaction state. |
| Reducing remote reads through reuse: **L10_DesignClassesAndDatabase**, slides 32–33 | [`my-data.ts`](../../src/lib/my-data.ts) caches per-user results, joins an existing in-flight read, and preloads lists in stages. | The visible tab loads first. Successful data stays usable during a refresh failure. Preloading happens before a likely next interaction without launching every tab's reads at once. |
| State and events: **l06.1_behavioral_analysis**, slides 5–13 | [`lock.ts`](../../src/lib/workspace/lock.ts) exposes loading, acquired, blocked, and kicked states. AI jobs expose pending, running, done, error, and aborted states. | Describe an event and the state transition it causes. Include timeout or takeover paths, not only the successful path. |
| Feedback and error recovery: **L09_InterfaceDesign**, slides 10 and 19–22 | The dashboard distinguishes a failed read from a genuinely empty result, preserves its last successful list, and offers retry. | A loading error must not tell users that their work disappeared. Demonstrate the state and recovery behavior, rather than just the styling. |
| KISS and YAGNI: **L08_Design**, slide 14 | One Next.js application, one database platform, focused feature modules, and existing runtime infrastructure. | Choose additional abstractions or services when a concrete requirement needs them. More classes, folders, or deployments are not evidence of better design by themselves. |

The final review adds concrete examples of **L10_DesignClassesAndDatabase**, slides 29–30 and 35–36: task revisions and final workspace saves are application commands with database transaction boundaries; the window does not coordinate a sequence of unrelated writes. The same-document save queue illustrates state synchronization. The loading and persistence hooks illustrate **L07_Architecture**, slides 12–15, and **L08_Design**, slides 15 and 18: each owns one cohesive concern with a small interface.

For a failure demonstration, deliberately fail a version-history insert in the isolated database test. Show that the task and its tags remain unchanged. Then show a delayed save queued behind an earlier save, and a late AI result rejected because its source draft changed. These are stronger evidence of correctness than counting files or claiming complete SOLID compliance.

## A presentation walkthrough

### 1. Establish the use case and its constraints

Use “a student opens a writing workspace, edits an essay, and discusses feedback” as the central scenario. Explain the relevant requirements: preserving edits, controlling who may write, presenting progress during slow external calls, and keeping server credentials private.

This follows **L03_Requirement**, slides 8, 16, and 22: distinguish capabilities from quality constraints, prioritize them, and connect them to verifiable behavior. Avoid promising a response-time target that has not been measured.

### 2. Show two different architecture views

- **Logical view:** UI components, application hooks/services, feature data and transformations, and external-service adapters. Trace the source files responsible for the chosen use case.
- **Deployment view:** browser, the Next.js process on Render, Supabase Auth/Postgres/Realtime, and AI providers. Include the browser's direct Supabase connection as well as the server's connections.

The distinction comes from **L07_Architecture**, slides 8–11, 26–31, and 39–45. A folder diagram and a deployment diagram answer different questions. The feedback worker currently runs inside the Next.js process, so it must not appear as a separate deployed worker service.

### 3. Follow one interaction through the code

For the editing workflow:

1. [`use-workspace-project.ts`](../../src/lib/workspace/use-workspace-project.ts) loads the workspace and determines its displayed question and membership.
2. [`open_workspace`](../../supabase/migrations/066_open_workspace.sql) acquires the editing lock and reads the content under that lock in one transaction.
3. The workspace composes the header, editor, and side panels. The comment-tray projection produces a display list while the page retains interaction and DOM coordination.
4. [`use-workspace-sync.ts`](../../src/lib/workspace/use-workspace-sync.ts) receives changes made elsewhere. [`save-on-leave.ts`](../../src/lib/workspace/save-on-leave.ts) coordinates pending writes with leaving.
5. Database policies enforce membership and the editing lock. Disabled controls are user feedback; they are not the authorization boundary.

For the chat workflow, show the route's validation and access checks, the `PreparedChatTurn` contract, and the processing lifecycle in `createChatTurnStream`. Explain that a disconnected browser stops receiving output, while server-side completion and accounting still have work to finish.

These are suitable sequence-diagram subjects under **L06_UC Analysis**, slides 21–25, 32–43, and 64. Draw the actual calls and add a separate failure or disconnect scenario. Check that every participant in the diagram corresponds to a real module or service.

### 4. Demonstrate why the refactor helps

Use a small code example rather than a directory-size comparison:

- Follow a header action from its callback to the page that owns the action.
- Give the tray projection fixed comments, tracked changes, and document order, then inspect its deterministic output.
- Follow a chat turn from the prepared input through streaming and final storage, without reading unrelated HTTP validation.
- Run the relevant regression checks and explain which behavior each protects.

Passing checks provides evidence for the covered cases. It does not prove every browser, provider, concurrent interaction, or production failure mode has been tested.

## Design choices and limits to explain honestly

**Direct browser data access.** Aieo uses the authenticated Supabase client for many reads and writes. RLS and database functions enforce access rules. This is an intentional use of the platform, so the application does not follow a strict rule that every data operation must travel through a Next.js route. Server routes handle privileged operations, provider credentials, and other server responsibilities. Moving every read behind an extra proxy would require a demonstrated benefit.

**Database-owned invariants.** Workspace membership and editing locks must still hold if someone bypasses the interface. For example, [migration 021](../../supabase/migrations/021_enforce_workspace_lock.sql) requires the active lock for writing-box mutations. Locks, constraints, and transaction boundaries are part of the design, not merely implementation details hidden behind React.

**An in-process background worker.** Feedback jobs persist their state in Postgres, and the browser follows updates through Realtime with polling fallback. However, the worker's execution shares the Next.js process lifetime. A restart can interrupt it; heartbeat and stuck-job handling detect this condition. The current design is not a durable independent queue with automatic execution recovery. That is a possible later change if reliability requirements justify its operational cost.

**Incremental separation.** Some pages and editor components remain large and stateful. Extracting a coherent projection, presentation component, or processing lifecycle improves a specific boundary while preserving behavior. The report should name those improvements and remaining responsibilities instead of claiming complete textbook layering or complete SOLID compliance.

**Private configuration.** Describe prompt loading and runtime configuration by their interfaces and access rules. The report, diagrams, examples, and tests should not contain production keys, private prompt text, or commercial configuration values.

## Useful evidence to include in the report

- A logical module diagram and a deployment diagram that agree with the code.
- A sequence diagram for opening/saving a workspace, plus an alternative failure path.
- A concise account of the chosen module boundaries and why they help maintenance.
- Regression checks for extracted behavior, with the coverage limits stated.
- The reasons for retaining RLS, staged preloading, and a single application deployment.

These artifacts support the course's emphasis on consistent structural and behavioral models (**L06_UC Analysis**, slide 64) while keeping the presentation grounded in the working application.
