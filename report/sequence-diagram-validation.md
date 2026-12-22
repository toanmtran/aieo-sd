# Sequence diagram rebuild: validation summary

Section 3.4 (Sequence diagrams) of the Aieo report was rebuilt from scratch as an analysis-level UML model. This summary lists the analysis classes, shows how each use case is covered, records the checks that were run, and lists the inconsistencies that remain.

## Result at a glance

- **Coverage:** 38 diagrams cover all 28 use cases. U1, S4, S6, S8, S10, S11, S14 and T1 are split into two or three scenarios; every other use case has one diagram.
- **Classes:** 5 actors and 62 analysis classes (22 boundary, 20 control, 20 entity). Every lifeline is an object of one of these classes.
- **Interaction rules (L06 slide 25):** a script checked all 388 messages between objects. None is forbidden (no Actor→Control/Entity, Boundary→Entity or Entity→Boundary/Control call). Every diagram contains a control object, and no lifeline is left unused.
- **Structure and behaviour (slides 64–70):** each class's operations in the report tables are collected from the messages it receives. Message names and parameters are identical across diagrams.
- **Build:** the report compiles with XeLaTeX and has no overfull boxes, undefined references or missing glyphs. It now has 211 pages, and Section 3.4 occupies PDF pages 81–130.
- **Visual check:** every diagram was inspected on its own and on its report page. There are no overlapping labels, the largest diagram has 8 lifelines, and no page holds only a stray line.

## What changed in the project

| Path | Change |
| --- | --- |
| `sections/03-sequences.tex` | Replaced. Adds the modelling approach and notation, the analysis class catalogue (Tables 3.3–3.6), the per-use-case diagrams with explanations, and a consistency subsection (Tables 3.7–3.8). The labels `seq:U1` … `seq:P3` are unchanged, so the index and the cross-references still resolve. |
| `figures/sequences/*.tex` | 38 generated diagrams (`U1-1` … `P3`), plus `sd-notation.tex` (symbols) and `legend.tex` (notation figure). |
| Removed | `figures/sequences/{U1,S2,S4,S6,S11,T1}.tex` and `notation.tikz`; `figures/sequence-{feedback,chat,workspace}.tex`. |
| `tools/sequence-diagrams/` | New. Generator and diagram specifications, used to regenerate the figures and the section (see its README). |
| `build/sequence-rebuild-backup/before-rebuild.zip` | Backup of the previous section and all its figures. |

No file under `aieo-sd/` (application source) and no other report section was modified.

## How the model was built

1. **References.** The model follows the example report (`sd` frame tab, robustness icons with `:Name` under them, white activation bars, small diagrams), L06 (BCE responsibilities, slides 8–18; interaction rules, slide 25; ordering, slides 34 and 43; consistency, slides 64–70) and UML 2.5.1 (filled arrowhead for synchronous calls, open arrowhead for asynchronous messages, dashed replies, «create» at the head of a new lifeline, destruction mark, combined fragments and `ref`). Where the example report departs from UML 2 or L06, the diagrams follow L06 and UML 2. For example, the example report sends «create» to a lifeline already drawn at the top; here a new object appears at the height of its creation message, as slide 34 requires.
2. **Code.** Every workflow was traced in `aieo-sd`: routes, hooks, components and SQL functions, including the transaction boundaries.
3. **Abstraction.** Code units with one responsibility became one class. For example, the review route, the in-process worker and the browser job observer form `FeedbackControl`; the save queue and the save hook form `DocumentSaveControl`. Mixed responsibilities were separated, such as sign-out logic inside `AuthProvider`, which moved to `SignInControl`. No participant is a component, hook, route, table or SDK, and no generic `Database` object appears.
4. **Boundaries.** One boundary was introduced per actor and use case pair, and equivalent ones were then merged: `TaskForm` serves S2, T1 and T2. The two external systems are reached only through system-interface boundaries (`IdentityServiceInterface`, `AIProviderInterface`). The application has no device interfaces.

## Analysis classes

Responsibilities are given in full below. The operations of each class are listed in report Tables 3.4–3.6, generated from the messages in the diagrams.

### Actors (5)

| Actor | Kind | Role | Use cases |
| --- | --- | --- | --- |
| Visitor | Human | Browses public tasks and signs up or signs in with Google. | U1, U2, S1 |
| Learner | Human | Signed-in user who writes, plans, requests feedback, collaborates and manages personal work. | U3, U4, S1–S16, R1, R2, T1–T3 |
| Administrator | Human | Revises tasks, decides proposals, inspects AI usage, publishes announcements and observes workspaces. | T1, T3, P1–P3 |
| Identity service | External system | Google with Supabase Auth: authenticates the visitor, issues the authorization code and session, and ends the session. | U1–U3 |
| AI provider | External system | Generates reviews, summaries and chat replies and reports the tokens used. | S8, S10 |

### Boundary classes (22)

| ID | Class | Type | Responsibility | Use cases |
| --- | --- | --- | --- | --- |
| B01 | `SignInForm` | user interface | Collects the sign-in request and the page to return to; opens that page or reports that the visitor stays signed out. | U1, U2 |
| B02 | `IdentityServiceInterface` | system interface | Exchanges authorization requests, codes, identities and sign-out requests with the identity service. | U1, U2, U3 |
| B03 | `AccountMenu` | user interface | Shows the signed-in account and accepts the sign-out request. | U3 |
| B04 | `CreditUsageView` | user interface | Shows the balance, review charges, chat totals and other changes, one page at a time. | U4 |
| B05 | `TaskCatalogView` | user interface | Collects the task type, tags and search text and lists matching tasks. | S1 |
| B06 | `TaskPage` | user interface | Shows one task with its diagram, history and proposals; accepts Start Writing, edit, restore, propose and decide requests. | S1, S4, T1, T2, T3 |
| B07 | `TaskForm` | user interface | Collects the type, visibility, question, diagram source and tags of a new task, an edit or a proposal; shows similar tasks and reasons for rejection. | S2, S3, T1, T2 |
| B08 | `DiagramPreview` | user interface | Displays the draft question with its chart, run in an isolated frame, or its image. | S3 |
| B09 | `WorkspaceView` | user interface | Shows whether the workspace is editable, waiting for the holder, read-only or unavailable; accepts open, leave and take-over requests and receives lease and change notices. | S4, S14, R2, P3 |
| B10 | `WritingEditor` | user interface | Shows a writing box with tracked edits and comment marks; collects edits, selections, decisions and box changes; shows save status and reviews. | S6, S7, S8, S9, S14, R1 |
| B11 | `PlanEditor` | user interface | Collects the Markdown of a planning note and shows the formatted outline. | S13 |
| B12 | `SessionTimer` | user interface | Collects the duration and timer actions; shows the remaining time and the time-up alert. | S5 |
| B13 | `CommentTray` | user interface | Collects the text of a comment on a marked passage and lists comments in reading order. | R1 |
| B14 | `FeedbackPanel` | user interface | Collects the review options and the stop request; shows progress, failures, outcome and charge. | S8, S16 |
| B15 | `ChatPanel` | user interface | Lists conversations, collects questions with attached edits and shows each reply as it arrives. | S10 |
| B16 | `AIProviderInterface` | system interface | Sends review, summary and reply requests to the AI provider and returns marked-up text, reply parts and token counts. | S8, S10 |
| B17 | `VocabularyForm` | user interface | Collects the example, note, tags and study flag of a selected phrase. | S6 |
| B18 | `DashboardView` | user interface | Shows the learner's writing, questions and vocabulary lists and runs study sessions. | S6, S12 |
| B19 | `ContributorForm` | user interface | Shows the members and collects accounts to add or remove. | S11 |
| B20 | `NotificationInbox` | user interface | Shows the unread count and notices; accepts select and mark-all-read requests. | S15 |
| B21 | `UsageReportView` | user interface | Collects the reporting period, scope and filters; shows usage charts and call lists. | P1 |
| B22 | `AnnouncementForm` | user interface | Collects the title, body and audience and confirms the number of recipients. | P2 |

### Control classes (20)

| ID | Class | Responsibility | Use cases |
| --- | --- | --- | --- |
| C01 | `SignInControl` | Coordinates sign-in and sign-out: remembers and validates the return page, obtains the session through the identity interface and clears the local profile. | U1, U2, U3 |
| C02 | `AccountSetupControl` | Creates or updates the profile and grants the starting subscription, credits and welcome notice at most once. | U1, U2 |
| C03 | `CreditUsageControl` | Assembles the balance, charges and other changes for one learner, reusing a very recent copy. | U4 |
| C04 | `TaskCatalogControl` | Lists, filters and searches public tasks, suggests tags and re-checks that a task is still readable. | S1 |
| C05 | `TaskAuthoringControl` | Finds similar tasks, enforces creation limits and field rules, creates a task with its tags and first version, and prepares diagram previews. | S2, S3 |
| C06 | `TaskRevisionControl` | Checks revision permission and limits; applies an edit, a restored version or an accepted proposal as a new version. | T1, T3 |
| C07 | `TaskProposalControl` | Checks proposal eligibility and limits, records proposals and decisions and notifies the other party. | T2, T3 |
| C08 | `WorkspaceControl` | Creates a workspace from a usable task, opens it for a member or an observing administrator, loads its documents and applies box changes. | S4, S7, R2, P3 |
| C09 | `EditingLeaseControl` | Grants, renews, transfers and releases the editing lease, reports its holder and performs the final save on leaving. | S4, S14, R2, P3 |
| C10 | `DocumentSaveControl` | Saves each document's changes in the order they were made, only for the lease holder, and reports the save status. | S9, S13, S14, R1 |
| C11 | `SessionTimerControl` | Validates the duration and runs, pauses, stops and resets the countdown. | S5 |
| C12 | `VocabularyControl` | Saves vocabulary entries with their tags, lists them across workspaces and prepares study sessions. | S6 |
| C13 | `AnnotationControl` | Adds comments to passages and applies accept or reject decisions to tracked edits. | S9, R1 |
| C14 | `FeedbackControl` | Admits review requests, runs the review passes through the AI provider, settles the review and its charge, and cancels reviews. | S8, S16 |
| C15 | `ChatControl` | Opens and starts conversations, checks chat limits, streams replies and saves each reply with its charge exactly once. | S10 |
| C16 | `ContributorControl` | Lists, adds and removes workspace contributors and issues or withdraws invitations. | S11 |
| C17 | `DashboardControl` | Supplies the learner's list for each dashboard tab, reusing recent or in-progress requests, and preloads the other tabs. | S12 |
| C18 | `NotificationControl` | Reads notices, marks them read and opens announcements. | S15 |
| C19 | `UsageReportControl` | Checks administrator rights and summarises, charts and lists AI calls. | P1 |
| C20 | `AnnouncementControl` | Checks administrator rights, finds recipients and publishes an announcement with one notice per recipient. | P2 |

### Entity classes (20)

| ID | Class | Responsibility | Use cases |
| --- | --- | --- | --- |
| E01 | `Profile` | A person's identity in Aieo: name, photo, email, administrator role and credit balance; records each credit change. | U1, U2, U4, S8, S10, S11, S16, P1, P2, P3 |
| E02 | `Subscription` | The learner's entitlement to AI services and whether it is active. | U1, S8, S10 |
| E03 | `CreditTransaction` | One change to a credit balance: starting bonus, review or chat charge, top-up or adjustment. | U1, U4 |
| E04 | `Task` | A practice question with type, visibility, diagram and tags; knows its versions and proposals. | S1, S2, S4, S12, T1, T2, T3 |
| E05 | `Tag` | A label shared by tasks. | S1, S2, T1 |
| E06 | `TaskVersion` | A numbered snapshot of a task's content and its author. | S2, T1 |
| E07 | `TaskProposal` | A proposed correction to a task, its proposer and the decision. | S12, T2, T3 |
| E08 | `Workspace` | A writing project with a question snapshot, its boxes in order and its owner. | S4, S7, S11, S12, R2, P3 |
| E09 | `Membership` | A learner's owner or contributor role in one workspace. | S4, S8, S10, S11, P3 |
| E10 | `EditingLease` | Which member may edit a workspace and when the lease was last renewed. | S4, S7, S8, S9, S13, S14, R2, P3 |
| E11 | `WritingBox` | One response draft with its tracked edits, comment marks and overall remark; knows its reviews and conversations. | S4, S7, S8, S9, S10, S14 |
| E12 | `PlanningBox` | One planning note in Markdown. | S13 |
| E13 | `Comment` | A remark attached to a passage of a writing box, with its author. | R1 |
| E14 | `FeedbackJob` | One review request: submitted draft, options, status, progress, attempts and usage. | S8, S16 |
| E15 | `AICallRecord` | One call to an AI provider with its status, duration and tokens; recorded for each review attempt. | P1 |
| E16 | `Conversation` | A learner's private chat about one writing box: messages, summary and number of turns. | S10 |
| E17 | `VocabularyEntry` | A saved phrase with its example, note, study flag and tags. | S6, S12 |
| E18 | `VocabularyTag` | A learner's own label for vocabulary entries. | S6 |
| E19 | `Notification` | A notice to one recipient with a link and a read state. | U1, S11, S15, T2, T3, P2 |
| E20 | `Announcement` | An administrator's message with its audience and recipient count. | S15, P2 |

## Scenario coverage

"In diagram" lists the alternative flows the diagram models with fragments, guards or a referenced interaction. "Text only" lists those described in the explanation beneath the figure but not drawn.

| Case | Diagrams | Main flow and alternatives in diagram | Text only |
| --- | --- | --- | --- |
| U1 | U1a, U1b | Main; 4a and 6a (alt: stays signed out); 7a (U1b guards make every grant happen at most once) | — |
| U2 | U2 (+ref U1b) | Main; 3a and 4a (alt: cancelled or invalid code, page outside Aieo) | 6a cached profile |
| U3 | U3 | Main; 5a (alt: connection failed) | 3a menu closed |
| U4 | U4 | Main; 2a (alt); 5a (pager self-call); recent-copy reuse | 3a empty history |
| S1 | S1 | Main; 4a (no-match reply); 6a (alt: withdrawn or private) | 5a another card |
| S2 | S2 | Main; 3a (loop: similar tasks); 5a (alt: reasons returned); 6a (note: one transaction) | — |
| S3 | S3 | Main; 1a (alt: image link only); 4a (alt: unable to render); refresh loop | 5a abandon |
| S4 | S4a, S4b | Main; 1a (S4b entry); 3a (alt: task unavailable); 5a (alt: holder shown; load failed) | — |
| S5 | S5 | Main; 2a (opt guard); 4a (par: pause, resume or stop); time-up opt | 5a leaving the page |
| S6 | S6a, S6b | Main; step 6 (S6b study); 5a (alt: rejected, draft open) | 1a edit; 4a empty selection |
| S7 | S7 | Main; 2a and 2b (opt guard); 4a (alt: order unchanged) | — |
| S8 | S8a, S8b, S8c | Main (admission, passes, settlement); 2a (alt: save failed); 3a (alt: declined); 6a (S8b alt: refusal; S8c alt: stale draft or lost access) | — |
| S9 | S9 | Main; 4a (alt: cancel keeps the mark) | 2a overlapping marks; 4b ask in chat |
| S10 | S10a, S10b, S10c | Main; reopen or start a conversation (S10a alt); 3a (alt: limits); 7a (alt: connection lost); summary opt | 5a partial reply |
| S11 | S11a, S11b | Main (add); 3a (S11b remove, «destroy»); 4a (loop guard); 6a (alt: an addition failed) | — |
| S12 | S12 | Main; recent copy or joined request; 3a and 4a (alt); background preload loop | 4b late reply ignored |
| S13 | S13 | Main; 4a (typing loop restarts the delay); 6a (alt: text kept) | 1a add a box (via S7) |
| S14 | S14a, S14b | Main; 3a (S14a alt: kept as unsaved); 6a (S14b note and alt) | 6b browser closed |
| S15 | S15 | Main; 2a (empty inbox reply); 3a (alt: mark all read); 5a (ref to S4b or task page) | — |
| S16 | S16 | Main; 3a (opt guard); 4a (alt: review finished first) | 1a view closed |
| R1 | R1 (+ref S4b) | Main; 5a (alt: cancel or failed save removes the mark) | 2a waiting for the lease; 3a tracked edits |
| R2 | R2 (+ref S4b) | Main; 4a (opt guard and refusal); 5a (opt: missed notice, renewal lost) | 3a waiting instead |
| T1 | T1a, T1b | Main (edit); 3a (T1b restore); 4a (opt guard); 5a (note) | — |
| T2 | T2 | Main; 5a and 5b (opt guard: eligibility and limits) | 3a cancel |
| T3 | T3 | Main; 4a (opt guard); 5a (alt: decline); 5b (note) | — |
| P1 | P1 | Main; 2a and 3a (alt); scope opt; request list grouped by review | 5a deleted account |
| P2 | P2 | Main; 2a (opt: specific people); 4a (alt: cancel) | 5a resend after a lost connection |
| P3 | P3 | Main; 3a (alt: denied); live change loop | 1a no link; 2a admin is a member |

## Verification

**Automated (run on every regeneration):**
- **BCE rules.** Every message between two objects is checked against the allowed pairs: Actor→Boundary, Boundary→Boundary, Boundary→Control, Control→Boundary, Control→Control, Control→Entity, Entity→Entity, and Boundary→Actor for output to an actor. Replies are not initiating messages.
- **Diagram completeness.** Each diagram has at least one control, and every lifeline sends or receives a message or is covered by a `ref` or note.
- **Activations.** Every message starts from an executing lifeline. Executions that start with no incoming message are marked as triggered by time or by an outside change.
- **Signatures.** The same operation name on the same class must carry the same parameter list in every diagram. Every variant found during the work was unified.
- **Width.** Lifeline spacing is computed from label widths. A diagram that cannot fit 16 cm wraps the label on its binding constraint; if it still cannot fit, generation fails.

**Message directions in the final model** (before the December merge of S2a/S2b and the removal of the S1 tag suggestions, which removed a few messages and broke no rule): Actor→Boundary 72, Boundary→Actor 70, Boundary→Boundary 10, Boundary→Control 64, Control→Boundary 22, Control→Control 8, Control→Entity 113, Entity→Entity 5, plus 23 «create», 1 «destroy» and 43 self-messages. The model uses 43 `opt`, 39 `alt`, 17 `loop`, 2 `par`, 10 `ref`, 4 frame gates and 17 constraint notes. No `break` fragment was needed.

**Second review against the request:**
- Abstraction: a term scan found no implementation vocabulary (route, hook, table, RPC, Supabase, cookie, iframe and similar) in any label.
- Placement: the initiating actor is on the left, external actors are on the right next to their system interface, and the order is boundary, control, entity.
- Notation: arrowheads, dashed replies, activation nesting, «create», «destroy», guards, operands and `ref` frames were checked visually on every diagram.
- Report: identifiers and labels are preserved, the index and activity pages still link to the sequence pages, and the application code is untouched.

## Remaining inconsistencies and decisions to confirm

### 1. Corrections needed in the structural (design) model

> **Status update:** the later rebuild of Chapter 4 addressed these points; see `design-validation.md`.

These also appear in report Table 3.7. They were documented rather than applied, because Section 4 was outside the requested change.

- **Entities with no Model-package class:** `Subscription`, `CreditTransaction`, `Tag`, `EditingLease`, `FeedbackJob`, `AICallRecord`, `VocabularyTag`, `Notification` and `Announcement` exist only as tables in Section 4.3.4. Add them to the Model package.
- **Control responsibilities with no Controller-package class:** the timer, vocabulary, contributor, usage report and announcement logic lives inside views V06, V12, V13, V15 and V16. Catalogue browsing, comment creation, review admission and cancellation, and conversation listing are also undescribed.
- **C03 Task revision handler** realizes three analysis controls (authoring, revision, proposal). Split it, or list the three responsibilities.
- **Sign-out logic** sits in a view component (V01). The two system interfaces have no View-package entries.

### 2. Use case text that differs from the implementation

> **Status update:** 13 of these specifications have since been corrected to match the code and S14 was reworded; only the S11 member limit is still open. The current list is report Table 3.7; details are in `report-review.md`.

The diagrams follow the code. These are also in report Table 3.8, so the specifications can be updated:

| Case | Use case text | Implementation (and diagram) |
| --- | --- | --- |
| U1, U2 | 6a and 4a show an authentication error | Redirect to the home page signed out; the error flag is never displayed. |
| S1 | Step 2 lists private tasks available to the account | Only public tasks are listed or searched; a private task is visible to its creator only. |
| S1 | Step 4 filters by search terms | Tags filter the list; text search is a separate result list. |
| S5 | 2a asks for a positive duration; the lease is a precondition | An invalid duration is ignored silently; the timer works without the lease. |
| S6 | Other members cannot see the list | The dashboard is private, but workspace members can read each other's entries for that workspace. |
| S7 | 4a rejects a move if the order changed | The move applies to the current saved order. |
| S8 | One provider call | 2 or 3 passes with retries and a fallback provider; a review replaces the box's earlier comments and remark. |
| S11 | At most three members | Enforced only in the form; the database has no limit. |
| S14 | Step 7 informs other members | Waiting members detect the release themselves. |
| S15 | Read state shown when the server confirms | Shown immediately in the browser, then reconciled. |
| S16 | The learner sees whether the review stopped | No message; the editor is simply unlocked. |
| T2 | The author and administrators are notified | Only the task author is notified. |
| T3 | An administrative request list exists | Proposals are opened from the task page or a notification. |
| P1 | Selecting a provider or user lists its calls | Selection redraws the chart; calls are listed in the request list. |
| P3 | All changes appear live | Box text, plans and remarks update live; comments are loaded once. |

### 3. Modelling decisions you may want to confirm

- **Boundary→Actor messages** (70) show output to the actor, such as `showProgress()`. L06 slide 25 lists what actors may send but does not forbid a boundary from presenting results. The example report uses replies for the same purpose.
- **Aggregated entities.** The overall remark is part of `WritingBox`, chat messages are part of `Conversation`, and the credit balance belongs to `Profile` (its ledger entries are `CreditTransaction` objects). This keeps the diagrams within 8 lifelines; the design model stores these separately (M11 and M12, `writing_box_remarks`).
- **Two objects of one class** appear twice, each with a role name: `contributor:WorkspaceView` in R2 and `new:Conversation` in S10a.
- **Creation inside a loop** (one notice per recipient in P2; membership and invitation per account in S11a) shows a single new lifeline that stands for each object created.
- **Time-triggered executions** (lease renewal in S4b, timer ticks in S5, tab preloading in S12, live changes in P3) start without an incoming message, as the notation paragraph explains.

### 4. Implementation issues noticed while tracing (code not changed)

- Sign-out (U3) neither flushes pending saves nor releases the lease first; a leave beacon sent after sign-out lacks the session.
- In S8, the route comment says 202 and about 10 minutes, but the route returns 200 and the budget is 30 minutes. The route accepts 30,000 characters while the SQL function rejects more than 20,000, so that error surfaces as a 500. The stuck-job check cannot flag a job that died while still pending.
- In S2 and T1, a changed prompt clears the task's embedding and nothing regenerates it, so the task drops out of the similar-task check.
- In T1, system tasks are protected only in the UI.
- In R2, the "kicked" screen says "Your recent changes have been saved", which is not guaranteed.
- In P1, calls of deleted users lose their user ID, so the per-user fallback cannot find them.

### 5. Housekeeping

- `figure-cache.tex` still defines cache entries for the removed sequence figures, and `figures/rendered.pdf` still contains their old renders. These are unused and harmless. The new figures are included directly, so they always compile from source.
- To change a diagram, edit `tools/sequence-diagrams/sd_specs.py` (and `section_text.py` for its text), then run `python tools/sequence-diagrams/make_section.py .` and `build.cmd`.
