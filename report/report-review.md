# Aieo report: review, corrections and simplification proposal

**Chapter 2 reverted (later on 17 December 2026).** At the group's request, Chapter 2 was restored to the version in `build/Aieo-reviewed.pdf` (6 pages; same text on every page). The Chapter 2 additions of the high-priority round (H1 rows 2–11, the Chapter 2 decisions in H4 and the Chapter 2 table in H5) therefore no longer apply, and the L02 gaps of Chapter 2 listed in Sections A, C and D are open again. The unused Chapter 2 fields were removed from `metadata.tex`. The current build is 308 PDF pages; add 11 to a printed page number to get the PDF page.

**Update, 17 December 2026 (high-priority round).** The high-priority issues of Sections A and D have been worked on. Section H records what changed, the new actor model, the status of all 15 differences in Table 3.7, the decisions left to the group and the placeholders the group must fill in. The current build is `build/main.pdf`, 314 PDF pages, with no overfull boxes, undefined references or missing characters. In that build, **add 14 to a printed page number to get the PDF page**. Sections A–G below are the original review; where an item is now resolved, its status is marked.

Original review: file `build/main.pdf`, built from the then-current sources (305 PDF pages). The file `main(3).pdf` named in the task was not in the project, so the review covers the latest build of the same sources. Page numbers in Sections A–G are printed page numbers of that build; add 11 to get its PDF page.

References used:
- Example Report (163 pages);
- lecture slides L02 Planning, L03 Requirement, L04 Functional Analysis, L05 A&D Overview, L06 UC Analysis, l06.1 Behavioral Analysis, L07 Architecture, L08 Design, L09 Interface Design and L10 Design Classes and Database;
- the codebase `toanmtran/aieo-sd` at commit `88d2631`, which matches the local clone.

---

## A. Executive summary

**Overall quality.** The report is complete and internally consistent from the use cases to the database and interface design.
- Use case IDs (28), functional requirements, sequence diagrams, analysis classes, design classes (83), tables (31) and interfaces (UI01–UI23) cross-reference each other without dangling identifiers.
- The UML notation in Chapters 3.4–4 is largely correct: class compartments, visibility symbols, association classes, composition, dependency arrows, «process» active classes and state-machine transition syntax.
- The build has no overfull boxes, undefined references or missing glyphs.

**Corrections made in this review.** Fifteen localized errors were confirmed and fixed (Section B). The most visible:
- The introduction to Class Specification Design printed "extsf" and lost the rest of the sentence, so `Promise<T>` was never explained. The cause was a broken string literal in the generator.
- Twenty code phrases lost their spaces, for example "SECURITYDEFINER", "ONDELETECASCADE" and "GET/api/health".
- Four state machines were missing an initial pseudostate or a creation event on the initial transition (l06.1 rule).
- The editing-lease holder multiplicity contradicted the database.
- `M_EditingLease` had no `release()` operation, although its state machine uses one.

**Main remaining weaknesses.** Most of these are in the sections before 3.4, which were not rebuilt:
1. Title page metadata (authors, student IDs, course and class code, date) is empty. This must be filled before submission. *Status: table and placeholders added; values still to be supplied (H5).*
2. Figure 3.1 is a "top-level" use case diagram whose ovals are groups of functions ("Manage the service", "Manage saved work"). L04 slide 40 names this as a common mistake. The Example Report instead shows all real use cases in one general diagram. *Status: resolved (H1).*
3. Several use case and activity diagrams use combined actors such as "Visitor or Learner" and "Learner or Administrator". UML has no such actor. Use actor generalization or two associations instead. *Status: resolved with generalized actors, following the instructor's association rule (H2).*
4. Chapter 2 lacks several L02 items:
   - a project sponsor;
   - quantified economic feasibility (cost and benefit estimates with ROI, break-even point or NPV);
   - organizational feasibility and stakeholder analysis;
   - a named development methodology with its rationale;
   - a Gantt chart;
   - a risk assessment;
   - team members in the staffing plan.

   *Status: these were added in the high-priority round and then removed again when Chapter 2 was restored to the reviewed version at the group's request. Open.*
5. Table 3.7 lists 15 places where the use case text and the code disagree. Each needs a group decision: is the text or the code wrong? *Status: 13 specifications corrected, 1 reworded, S11 open (H3).*

**Compliance.**
- Chapter 3 (from 3.2) and Chapter 4 follow the Example Report's structure and templates closely and add the views L07–L10 ask for.
- Chapter 2 is the least compliant part. It is well written but answers the L02 template only partially.

**Simplification.** The report is about 1.9 times the Example Report's length, mainly because Aieo has more use cases (28) and design classes (83).

| Approach | Main measures | Result |
| --- | --- | --- |
| Without losing required content | pair activity diagrams, condense or relocate optional physical-database and data-type detail, shorten the optional sections (NFR, technical design, patterns, release process), drop the LoF/LoT and revision-history tables | about 55–75 pages shorter, to roughly 230–250 pages |
| With appendices | move data types, indexes, triggers and policies to appendices | main body 200–215 pages |

Section E has the details. None of this has been carried out.

---

## B. Corrections completed

All corrections were verified against the cited evidence. The report was rebuilt afterwards: 305 pages; 0 overfull boxes, undefined references or missing characters. The changed pages were inspected visually.

| # | Section / Page / Figure | Confirmed error | Supporting evidence | Correction applied |
|---|---|---|---|---|
| 1 | 4.2 introduction, p. 152 | The text printed "extsf{Promise<T>}…" and the explanation of `Promise<T>` ran into the next sentence. | `tools/design-model/specgen.py`: a single-quoted raw string closed at the LaTeX quote `''`, so the rest became an ordinary Python string where `\t` became a TAB. A token scan of all generators found no other such case. | Rewrote the line as a double-quoted raw string and regenerated `sections/04-classes.tex`. The sentence now reads "Promise<T> marks an asynchronous operation that later yields a T." |
| 2 | 4.2.1 `M_EditingLease` (Fig. 4.4, p. 139; spec) | The state machine (Fig. 3.76) and its text use `release()`, but the class had no such operation. | Migration 020: `release_workspace_lock(uuid)` returns void and is granted to authenticated users. Migration 073: `save_and_release` calls it. | Added `+ release(): Promise<void>` (realized by `release_workspace_lock()`) to the catalogue and regenerated the diagram and specifications (operations 349 → 350). |
| 3 | Fig. 4.4 and spec of `M_Profile` / `M_EditingLease` | Holder end multiplicity was `0..1`: one user could hold at most one lease. | `workspace_locks` has primary key `project_id` only, with no unique constraint on `locked_by`. `acquire_workspace_lock` does not limit leases per user. | Changed the multiplicity to `*` (one profile may hold leases on several workspaces). Regenerated. |
| 4 | Fig. 3.75, p. 129 (`C_ReviewProgressObserver`) | The initial transition had no creation event (l06.1: the transition from the initial state is the creating event). | l06.1 behavioral analysis, state machine rules. Sequence diagrams create the observer with `waitForJob`. | Labelled the transition `waitForJob(job, onProgress) / subscribe to changes of this job`. |
| 5 | Fig. 3.77, p. 131 (`C_EditingLeaseController`) | (a) The initial transition had no creation event. (b) The trigger `takeOver()` did not match the class operation `takeover`. | l06.1 rules. `C_EditingLeaseController` specification (operation `takeover`). | Added `open(workspace, observer)` to the initial transition and renamed the trigger to `takeover() [isOwner]`. |
| 6 | Fig. 3.76, p. 130 (`M_EditingLease`) | The initial transition had no creation event. | l06.1 rules. The final transition is `workspaceDeleted()`. | Labelled it `workspaceCreated()`. |
| 7 | Fig. 3.78, p. 132 (document autosave) | The top-level region had no initial pseudostate; only the composite state had one. | UML: every region a transition can enter by default needs an initial pseudostate. | Added an initial pseudostate with `workspaceOpened`. |
| 8 | 3.6.1 text, p. 128 (feedback job) | The text called Done, Error and Aborted "final states", although the diagram draws them as ordinary states. It also said `settle` has no transition in Aborted, while the database accepts an aborted settlement charge. | Migration 075, `settle_feedback_job`: it returns early when the stored status differs from the requested one, except running→done. An aborted settlement records credits when `credits_used` is null. | Reworded: they are end states with no outgoing transition, not UML final states, because the record is kept. `settle(done, …)` has no transition in Aborted; only `settle(aborted, credits)` is accepted. |
| 9 | 3.6 introduction, p. 127 | A paragraph described the previous version of the section ("The previous version of this section drew two diagrams…"). | It is revision history, not part of the model. | Removed the paragraph (the only deletion; it was text added in the previous session). |
| 10 | Table at start of 3.2 (row S3) and S3 specification, p. 23 | The requirement reference "QR5" pointed to an identifier that no longer exists. | NFR IDs were renamed NFR-xn. NFR-S5 is the sandboxed chart code and content sanitization requirement that S3's chart preview depends on. | Changed "FR3, QR5" to "FR3, NFR-S5" in both places. |
| 11 | 4.6.2, p. 281 | It printed the raw text "SELECT\protect\TU\textellipsis{}FORUPDATE". | `\code` (url.sty `\nolinkurl`) cannot contain commands. | Changed to `\texttt{SELECT \ldots{} FOR UPDATE}`. |
| 12 | 3.5 (NFR tables, pp. 123–125), 4.1 (pp. 140–152), 4.4.1 (p. 253), 4.6 (pp. 281–284): 20 places | Code phrases lost their spaces, for example "GET/api/health", "SECURITYDEFINER", "ONDELETECASCADE", "SETNULL", "npmaudit--audit-level=high", "tsc--noEmit", "autoDeploy:false", "POST/api/ai-feedback". | `\code` is `\nolinkurl`, and url.sty discards spaces unless loaded with `obeyspaces`. | Split each phrase into words joined by normal spaces. The global macro is unchanged. Verified in the PDF text and by viewing pp. 123 and 281. |
| 13 | `tools/design-model/wireframes.py`, Fig. 4.43 (UI18) | "Mark all as read" extended beyond the drop-down. | Visual inspection. | Moved the link inside the panel and split the bell note into three lines. *(Earlier in this session.)* |
| 14 | Chapter 4 table numbering | Numbers jumped from Table 4.3 to 4.164, because every uncaptioned specification longtable advanced the counter. | Visual inspection of the List of Tables. | Uncaptioned longtables now give the counter step back. Tables run 4.1–4.17. *(Earlier in this session.)* |
| 15 | `design-validation.md` | The operation count was outdated after #2. | Regenerated catalogue: "83 classes, 355 attributes, 350 operations". | Updated to 350. |

No change was made to the application source code, the use case specifications, the activity diagrams or the sequence diagrams.

---

## C. Course and Example Report compliance matrix (sections before 3.4)

**Mandatory** means required by the slides or by UML. **Optional** means a convention shown in the Example Report or an improvement.

| Section | Example Report reference | Lecture slide reference | Compliance | Missing or excessive content | Recommendation |
|---|---|---|---|---|---|
| Title page and front matter | Cover, member list, TOC (pp. 1–5) | — | **Partial** | Authors, student IDs, course and class code and date are empty in `metadata.tex`. The List of Figures and List of Tables take 6 pages; the Example has neither. | **Mandatory:** fill in `metadata.tex`. *Optional:* drop the LoF and LoT. |
| 1.1 Problem definition | Ch. 1 (pp. 6–7) | L02 (business need) | Compliant | Fig. 1.1 is an informal illustration, not UML, which is acceptable in an introduction. | Keep. |
| 1.2 Proposed solution | Ch. 1 | L02 | Compliant | — | Keep. |
| 2.1 Motivation | Ch. 2 opening (p. 7) | L02 (project initiation) | Compliant | — | Keep. |
| 2.2 Initial system request | 2.1 System request (pp. 7–9) | L02 system request: project sponsor, business need, business requirements, business value, special issues | **Partial** | No project sponsor. Business value is given as evaluation criteria only, with no tangible or intangible value estimates (L02 asks for both). | **Mandatory:** add a sponsor row. *Important:* add 2–4 tangible and intangible value statements with estimated figures. |
| 2.3 Feasibility analysis | 2.2 Feasibility (pp. 9–11) | L02: technical (familiarity with application and technology, project size, compatibility), economic (development and operating costs, benefits, cash flow, ROI, BEP, NPV), organizational (strategic alignment, stakeholder analysis) | **Partial** | Technical feasibility discusses two technical problems but not team familiarity, project size or compatibility. Economic feasibility has cost formulas only, with no estimates, ROI, BEP or NPV. There is no organizational feasibility or stakeholder analysis (champion, management, users). Market and legal subsections go beyond the template, which is fine. | **Mandatory:** add a short risk/familiarity paragraph to technical feasibility, a costed estimate with a cash-flow table and ROI/BEP to economic feasibility, and an organizational feasibility subsection with stakeholders. |
| 2.4.1 Project scope estimation | 2.3 Project plan with methodology and schedule (pp. 11–13) | L02: methodology selection, work plan, Gantt/PERT, timeboxing, scope management, risk management | **Partial** | The 8-sprint table implies timeboxed iterative work, but no methodology is named or justified, there is no Gantt chart, and there is no risk assessment. | **Mandatory:** name the methodology (for example Scrum), with 2–3 sentences of rationale. Add a Gantt chart of the 8 sprints and a risk table (risk, likelihood, impact, mitigation). |
| 2.4.2 Staffing plan | 2.3 staffing table naming members (p. 13) | L02: staffing plan, roles, reporting structure | **Partial** | Roles only: no names and no reporting structure. The table has no caption. | **Mandatory:** add member names (from `metadata.tex`) against roles. *Optional:* add a caption. |
| 2.4.3 CASE and engineering tools | 2.4 CASE tools (p. 14) | L02 / L05 (tools) | Compliant | — | Keep. *Optional:* a 2-column table like the Example. |
| 3.1.1 Actors | 3.1 (pp. 14–15) | L04: actors, primary and secondary roles | Compliant | The table is clear. The "When a learner can act" paragraph states business rules that also appear in the use case specifications. | Keep. |
| 3.1.2 System overview (Fig. 3.1) | 3.1 general use case diagram with all real use cases, include/extend and all actors (pp. 15–16) | L04 slide 40 ("common mistake: 'context' and 'top' level use case diagrams… a use case represents a sequence of events, not a group of functions"); slide 41 (package diagram for functional decomposition) | **Not compliant** | Its ovals are function groups, not use cases. Its actors include "Visitor or Learner". | **Mandatory (approval needed, redesign):** replace it with either (a) one general diagram of the 28 use cases grouped by subject boxes, as in the Example, or (b) a package diagram of the functional areas, as on L04 slide 41. |
| 3.1.3–3.1.6 Detailed use case diagrams (Figs. 3.2–3.5) | 3.1 / 3.2 per-area diagrams | L04: actor generalization, «include»/«extend» direction (base → included; extending → base) | **Partial** | The include/extend directions are correct. However, the actors "Visitor or Learner" (Fig. 3.2) and "Learner or Administrator" (Fig. 3.5) are not UML. Brace annotations such as "Editing lease required", "Owner only" and "Invited contributor" (Figs. 3.3, 3.4) are not UML notation. | **Mandatory:** model Visitor ← Learner ← Administrator generalization, or associate each actor separately. Turn the braces into UML notes or `{constraint}`s attached to the association. |
| 3.1.7 Functional requirements | The Example has no FR table; FRs appear inside the use cases | L03: solution requirements (functional and non-functional), plus stakeholder and transition requirements | Compliant (more than the Example) | There are no stakeholder or transition requirements (L03 requirement classes). | *Optional:* add 3–4 transition requirements (data seeding, account migration, training), or state that none apply. |
| 3.2 Use case specifications (28) | 3.2 (pp. 16–31): Use Case Code, Name, Actor, Usage, Activation Event, Preconditions, Main Event Flow (Index / Done by / Action), Postconditions | L04: name, description, trigger, pre/postconditions, main and alternative flows | **Compliant** | The template matches the Example and adds alternative/exception flows (as L04 asks) and cross-references. Table 3.7 lists 15 differences from the implementation (for example S1 private tasks, S11 member limit, T2 notification target). | Keep the format. **Mandatory (group decision):** resolve each Table 3.7 entry by correcting either the text or the code. |
| 3.3 Activity diagrams (28, Figs. 3.6–3.33) | 3.3 (pp. 31–52): one per use case, User/System swimlanes, «precondition»/«postcondition» | L04: initial/final nodes, actions, decisions with guards, merge, fork/join, partitions | **Partial** | Notation is generally correct: initial and final nodes, guarded decisions, fork/join where concurrent. Issues: (1) partitions named "Visitor or Learner" (S1) and "Learner or Administrator" (T1, T3); (2) S12 (Dashboard / Per-user cache / Personal data) and S14 (Document queue / PostgreSQL) use implementation partitions, unlike the Actor/Aieo convention elsewhere; (3) some user decisions sit in the Aieo partition (S2 reuse or new task, T3 accept or decline); (4) captions don't name the use case, so the List of Figures is hard to use. | **Mandatory:** rename the combined partitions and move user decisions into the user partition. *Important:* redraw S12 and S14 with actor and system partitions. *Optional:* prefix captions with the use case ID. |

---

## D. Remaining issue list

Only verified issues are listed. Items marked "approval" need a decision because they change a model or add content.

| Priority | Section / Page / Figure | Issue | Supporting evidence or violated requirement | Recommended correction |
|---|---|---|---|---|
| Critical | Title page, front matter | **Partly resolved (H1):** the title page now has an 8-row member table and placeholders; the group still fills in the values. Group members, student IDs, course and class code and date are empty. | `metadata.tex` (`\ReportAuthors{}`, `\ReportCourseCode{}`, `\ReportClassCode{}`, `\ReportDate{}`) | The group fills in `metadata.tex`. |
| High | Fig. 3.1, p. 10 | **Resolved (H1, H2).** The top-level use case diagram uses function groups as use cases. | L04 slide 40. Example 3.1 general diagram. | Approval: replace with a general use case diagram of all 28 use cases, or with a functional-decomposition package diagram (L04 slide 41). |
| High | Figs. 3.1, 3.2, 3.5 | **Resolved (H2).** Combined actors "Visitor or Learner" and "Learner or Administrator". | UML: an actor is one role. L04 actor generalization. | Approval: actor generalization Administrator → Learner → Visitor, or separate associations. |
| High | Ch. 2 (2.2–2.4) | **Open: Chapter 2 restored to the reviewed version at the group's request.** Project sponsor, economic estimates (ROI/BEP/NPV), organizational feasibility, named methodology with rationale, Gantt chart, risk assessment and named staffing are missing. | L02 (system request, feasibility, project plan). Example Ch. 2. | Approval: add these (about +3 to +4 pages). The group must supply the cost figures and names. |
| High | Table 3.7 (15 items) | **14 resolved, 1 open (H3).** The use case text and the code disagree. | Verified in the code. For example, the workspace member limit is enforced only in the Manage Contributors dialog: the `project_contributors` INSERT policy checks ownership only. | Group decision per item: correct the specification text or fix the code. |
| Medium | Figs. 3.3, 3.4 | **Resolved (H1):** now UML constraints. Brace labels ("Editing lease required", "Owner only", "Invited contributor") are not UML. | UML use case notation (notes or constraints) | Replace with UML notes attached to the relevant association or use case. |
| Medium | Activity diagrams S1, T1, T3 | **Resolved (H2):** partitions are Task browser and Task maintainer. Partitions named after two actors. | UML partitions represent one responsible participant. | Name the partition after the actor that actually performs the actions, or use two partitions. |
| Medium | Activity diagrams S12, S14 | Partitions are implementation elements (cache, document queue, PostgreSQL). | L04: partitions show responsibility at analysis level. The other 26 diagrams use Actor/Aieo. | Redraw with the actor and Aieo partitions; mention the queue in an action or note. |
| Medium | Activity diagrams S2, T3 | Decisions made by the user are drawn in the Aieo partition. | The use case specs (main flow steps performed by the learner or author) | Move those decision nodes into the user partition. |
| Medium | 3.1.7 / 3.5 | No stakeholder or transition requirements. | L03 requirement classes | Add a short list, or state that none apply. |
| Medium | 4.3, Table 4.8, p. 226 | The table is phrased as "Gap in the previous design" (revision history), although its content (gaps from Table 3.7 and their design resolution) is legitimate. | The report should describe the design, not its edit history. | Reword the column to "Gap found in interaction analysis", or merge into Table 4.7 (see E). |
| Low | Fig. 3.76 / 3.6.3 | `M_EditingLease` has a *Free* state, but the text says a lease record exists only while held. *Free* therefore models "no row". | l06.1: states are states of one object | Either state that *Free* is the lease of a workspace without a holder (conceptual object), or start the machine at *Held*. |
| Low | Fig. 3.77 | Triggers `unmount`, `replied` and `lockTakeover` are signals, not operations of `C_EditingLeaseController`. | l06.1: events should correspond to operations, or be documented signals | Mark them as signal events (UML «signal») in the text. |
| Low | Fig. 3.76 | "Held: do / holder may change the documents" is an invariant, not an ongoing activity. | UML `do/` denotes an activity | Change it to a state invariant `{holder may change the documents}`. |
| Low | 4.7 Command pattern | The receiver of the save command is the same module as the client. | The pattern documentation itself notes this | Already documented as a limitation; no change needed unless the pattern section is shortened. |
| Low | Ch. 2 tables | **Open (Chapter 2 restored).** The technical feasibility and staffing tables have no captions. | Example captions all tables | Add captions. |
| Low | 4.2 "Realized by" rows | Paths are given relative to `src/` (for example `lib/workspace/save-queue.ts`) without saying so, and one row mixes it with `src/middleware.ts`. 4.6 uses full `src/…` paths. | `sections/04-classes.tex` line 2329 vs line 1810; `04-technical.tex` | State "paths are relative to `src/`" in the 4.2 introduction and write `middleware.ts`; or use full paths throughout. |
| Low | Activity captions | Captions omit the use case ID. | List of Figures readability; Example names the use case | Prefix with the ID, e.g. "U1 Sign up with Google: …". |

---

## E. Simplification recommendations

Page counts are measured from the current PDF. Reductions are estimates. "Course impact" explains the effect on compliance and completeness.

| Section | Current content | Importance | Proposed action | Justification and course impact | Est. page reduction | Risk |
|---|---|---|---|---|---|---|
| Front matter: LoF / LoT | 6 pages of lists | Optional | **Remove** (keep the TOC) | The Example has none. Captions remain referenced in the text. | −6 | Low |
| Ch. 1 Introduction | 2 pages | Mandatory | Keep unchanged | Matches the Example. | 0 | — |
| Ch. 2 Planning | 6 pages | Mandatory | Keep, **plus additions** (Section D) | The additions are required by L02. | +3 to +4 | Low |
| 3.1 Use case diagrams and FR | 7 pages | Mandatory | Keep. Replace Fig. 3.1 (D) | Redrawing doesn't change length much. | 0 | Low |
| 3.2 Use case specifications | 29 pages, 28 use cases | Mandatory | Keep unchanged | The Example template, and the core of the analysis. | 0 | — |
| 3.3 Activity diagrams | 28 pages, one per page | Mandatory | **Consolidate** layout: two short diagrams per page where both fit at full size | Same diagrams, no loss of content. The Example also places some diagrams two to a page. | −8 to −10 | Low (layout only) |
| 3.4 Sequence diagrams | 49 pages | Mandatory | Keep unchanged | Instruction: do not rebuild. *Optional later:* the per-diagram analysis-class lists overlap with Table 4.7. | 0 (−2 if the class lists move into Table 4.7) | Medium |
| 3.5 Nonfunctional requirements | 5 pages, 9 category tables | Important | **Shorten** to one table, merging Basis into the criterion | The Example has about 1 page. L03 needs categories and measurable criteria, which a single table keeps. | −2 | Low |
| 3.6 State machines | 7 pages, 6 machines | Important (l06.1: model the 10–20% of classes with complex state) | **Consolidate**: keep the feedback job, editing lease and task proposal; merge lease session and autosave into one browser-session figure, or move them to an appendix | The domain objects carry the meaningful lifecycles. The browser controllers duplicate the sequence diagrams. | −2 | Low |
| 4.1.1 Architecture overview and package diagram | 3 pages | Mandatory | Keep unchanged | Example 4.1; L07. | 0 | — |
| 4.1.2 Detailed package (class) diagrams | 12 figures | Mandatory | Keep unchanged | Example 4.1.2; required by the task. | 0 | — |
| 4.1.3 Component diagram plus mapping table | 2 pages | Important (L07 implementation view) | Keep diagram; **merge** Table 4.3 into Table 4.7 (4.3) | Avoids a second mapping table. | −0.5 | Low |
| 4.1.4 Deployment diagram | 1 page | Important (L07 deployment view) | Keep unchanged | — | 0 | — |
| 4.1.5 Release process (Fig. 4.17) | 1 page | Optional | **Move to appendix** | Not a runtime view; not in the Example or slides as required content. | −1 | Low |
| 4.1.6 Process view (Fig. 4.18) | 1–2 pages | Optional (L07 mentions process view) | Shorten the text to a paragraph; keep the figure | Justified by background reviews and lease heartbeats. | −0.5 | Low |
| 4.2 Class specifications, Model / View / Controller | about 66 pages, 83 classes | Mandatory | **Shorten**: drop the "Relationships" row (already in the diagrams) and the "Realized by" row (move to Table 4.7); keep the Attributes and Methods tables exactly as in Example 4.2 | The Example template is Description, Attributes and Methods only. Diagram–spec consistency is unaffected. | −6 to −8 | Low |
| 4.2 Integration classes (I_, 9) | about 6 pages | Important | **Consolidate** into one summary table (interface, operations, provider), keeping the full specs only for `I_AIProvider` and `I_ChatProviderClient` | Adapter details are implementation-level. The I_ classes still appear in the diagrams. | −3 to −4 | Medium: the task required a spec for every diagram class, so the summary table must still list every operation |
| 4.2.x Data types | 5 pages (enumerations, structures, platform types) | Important | **Move to appendix** | Types must be defined (L10), but the Example has no such section. An appendix keeps them available. | −5 (main body) | Low |
| 4.3 Analysis-to-design mapping | 4 pages, Tables 4.7 and 4.8 | Important (L06/L10 traceability) | **Shorten**: keep Table 4.7 (absorbing the component and realization columns); **merge** Table 4.8 into its notes | Mapping is required for consistency. The gap table repeats Table 3.7. | −1 to −2 | Low |
| 4.4.1 Database overview | 2 pages | Mandatory | Keep unchanged | Example 4.3 overview table. | 0 | — |
| 4.4.2 ERDs | 5 pages (overall plus groups) | Mandatory | Keep unchanged | — | 0 | — |
| 4.4.3 Table specifications | 18 pages, 31 tables | Mandatory (Index / Field / Type / Nullable / Constraint / Description) | **Shorten**: move per-table index, trigger and policy rows to one appendix table; keep field tables as in the Example | Example 4.3 has field tables only. The RLS summary already appears in 4.6.1. | −4 to −6 | Low |
| 4.4.4 Normalization | 1–2 pages | Important (L10) | Keep unchanged | — | 0 | — |
| 4.5.1 User and interface analysis | 1 page | Important (L09) | Keep unchanged | — | 0 | — |
| 4.5.2 Prototypes (UI01–UI23) | 13 pages | Mandatory | Keep unchanged | Example 4.4 prototypes. | 0 | — |
| 4.5.3 Interface specifications | 9 pages | Mandatory | **Shorten** to the Example's four fields (Interface, Content, Condition, Complexity) plus use case reference | The extra rows (actions, responses, errors) repeat the use case specs. | −3 to −4 | Low |
| 4.5.4 Screen flows | 2 pages | Mandatory | Keep unchanged | — | 0 | — |
| 4.5.5 Interface evaluation | 2 pages | Important (L09) | Shorten to 1 page (heuristics table) | Proposed criteria only. | −1 | Low |
| 4.6 Additional technical design | 4 pages | Optional | **Shorten** to about 2 pages (authorization, transactions, concurrency); drop text repeated from the state machines and NFR | Not in the Example. Supports the L08 design decisions. | −2 | Low |
| 4.7 Design patterns | 6 pages, 3 patterns | Optional (L08 covers patterns; Example has none) | **Shorten**: one class diagram plus half a page per pattern | Keeps L08 coverage. | −2 to −3 | Low |
| Ch. 5 Conclusion | 1 page | Mandatory | Keep unchanged | — | 0 | — |
| Appendix A Testing | 2 pages | Optional | Keep unchanged | Short; evidence for the NFR targets. | 0 | — |
| References | 1 page | Mandatory | Keep unchanged | — | 0 | — |

**Totals.**

| Measure | Reduction | Approximate length |
| --- | --- | --- |
| Structural reductions, before the Chapter 2 additions | about 45–60 pages | — |
| Moved to appendices (data types, physical details, release process) | another 10–12 pages leave the main body | — |
| Whole report | — | about 230–250 pages |
| Main body before appendices | — | about 215–230 pages |

---

## F. Proposed streamlined report structure

The structure is not implemented. Page estimates are printed pages.

| Chapter | Contents | Now | Proposed |
|---|---|---|---|
| Front matter | Title, members, TOC (no LoF or LoT) | 11 | 5 |
| 1 Introduction | 1.1 Problem definition · 1.2 Proposed solution | 2 | 2 |
| 2 Planning | 2.1 Motivation · 2.2 System request (with sponsor and value estimates) · 2.3 Feasibility: technical, economic with ROI/BEP, organizational, legal · 2.4 Project plan: methodology, Gantt chart, risk table · 2.5 Staffing plan (named) · 2.6 CASE tools | 6 | 9–10 |
| 3 Analysis | 3.1 Actors and general use case diagram (redrawn) · 3.2 Detailed use case diagrams and functional requirements · 3.3 Use case specifications · 3.4 Activity diagrams (paired layout) · 3.5 Sequence diagrams · 3.6 Nonfunctional requirements (one table) · 3.7 State machines (3 domain plus 1 browser session) | 124 | 109–112 |
| 4 Design | 4.1 Architecture: logical package, detailed package diagrams, component, deployment, process · 4.2 Class specifications (Description, Attributes, Methods) · 4.3 Analysis-to-design mapping (one table) · 4.4 Data storage: overview, ERDs, field specifications, normalization · 4.5 User interface: analysis, prototypes, specifications (4 fields), screen flows, evaluation · 4.6 Technical design decisions (short) · 4.7 Design patterns (short) | 157 | 118–126 |
| 5 Conclusion | — | 1 | 1 |
| Appendix A | Testing | 2 | 2 |
| Appendix B | Data types (enumerations, structures, platform types) | — | 5 |
| Appendix C | Physical database details (indexes, triggers, RLS policy summary) | — | 4–5 |
| Appendix D | Release process | — | 1 |
| References | — | 1 | 1 |
| **Total** | | **305** | **≈ 230–250** |

Note: in the proposed order, Nonfunctional Requirements follows the sequence diagrams, as in the Example. Today it already does: 3.5 follows 3.4.

**Mandatory content retained:**
- every use case, its specification, activity and sequence diagram;
- every detailed package diagram and class (with attributes and methods);
- every database table with its fields;
- every interface prototype and screen flow;
- the logical, implementation and deployment views.

**Optional content removed or relocated:**
- LoF and LoT;
- per-class relationship and realization rows;
- the separate integration-class specs (summarized);
- data types and physical database details (to appendices);
- the release process (to an appendix);
- two browser state machines (merged);
- extended interface specification rows;
- long technical and pattern discussions (shortened).

---

## G. Prioritized action plan

**1. Corrections already completed**
- Items B1–B15:
  - the generator string bug;
  - the `\code` spaces;
  - the raw `SELECT … FOR UPDATE`;
  - state-machine initial transitions and pseudostate;
  - the `release()` operation;
  - the holder multiplicity;
  - the feedback-job wording;
  - the stale QR5 reference;
  - the revision paragraph;
  - the UI18 overflow;
  - table numbering;
  - the validation count.
- Rebuilt with no warnings; affected pages inspected.

**2. Remaining mandatory corrections** (updated after the high-priority round)
1. Fill in `metadata.tex` (group): every item of H5.
2. ~~Replace Fig. 3.1 and the combined actors, and the combined partitions in the S1, T1 and T3 activity diagrams.~~ Done (H1, H2).
3. Complete Chapter 2 per L02, if the group wants it. Chapter 2 was restored to the reviewed version at the group's request, so these gaps are open.
4. ~~Decide the 15 items in Table 3.7.~~ 14 resolved; the S11 member limit is still a group decision (H4).

**3. Broader improvements requiring approval**
- ~~Replace the brace labels in Figs. 3.3 and 3.4 with UML notes.~~ Done as UML constraints (H1).
- Redraw the S12 and S14 activity partitions; move user decisions in S2 and T3.
- Add stakeholder and transition requirements (L03).
- Reword or merge Table 4.8.
- Low-priority state-machine refinements (D, Low).

**4. Optional simplification opportunities (Section E; approval needed)**
Ordered by pages saved relative to risk:
1. Remove the LoF and LoT (−6).
2. Pair activity diagrams (−8 to −10).
3. Trim class-spec rows and move data types to an appendix (−11 to −13).
4. Move physical database details to an appendix (−4 to −6).
5. Shorten interface specifications (−3 to −4).
6. Consolidate integration classes (−3 to −4).
7. Shorten NFR, state machines, technical design and patterns (−8 to −9).
8. Merge the mapping tables (−2).

**5. Sections that should remain unchanged**
- Chapter 1;
- the use case specifications;
- the sequence diagrams;
- the logical package diagram and detailed package diagrams;
- the component and deployment diagrams;
- the ERDs and normalization;
- the interface prototypes and screen flows;
- the conclusion, Appendix A (Testing) and the references.

---

## H. High-priority resolution (17 December 2026)

> **Chapter 2 was later restored to the reviewed version at the group's request.** Rows 2–11 of H1, item 2 of H4 and the "Chapter 2" table of H5 describe the removed additions and no longer apply. Everything else in this section is current. The current build has 308 PDF pages, and printed page numbers after Chapter 2 are 6 lower than those given below.

Page numbers in this section are printed page numbers of the current build (314 PDF pages; add 14 for the PDF page). Slide numbers were checked in the slide files:
- L02 Planning: system request (slide 6); feasibility: technical, economic, organizational (7); economic steps, ROI, BEP and NPV (8–15); risk (17); methodology (18); organizational feasibility (19); project management, Gantt chart and timeboxing (20).
- L04 Functional Analysis: actor generalization and «include»/«extend» (35–38); the common mistake of "top-level" use case diagrams whose use cases are groups of functions (40).

The build has no overfull boxes, undefined references or missing characters. Every changed page was inspected visually: the title page, all of Chapter 2, Section 3.1, the changed specifications, activity diagrams and sequence diagrams, and Table 3.7.

The application source code, the Design chapter (Chapter 4), the order of the sections and the 28 use case identifiers were not changed. No sequence diagram was redrawn; only the lifeline names of eight diagrams changed (H2).

### H1. Corrections completed

| # | Section / page | Change | Evidence and requirement |
|---|---|---|---|
| 1 | Title page | Rebuilt after the Example cover. The university, school, logo, project title, Group 6, course and instructor (Dr. Nguyen Duc Anh) are kept. An 8-row "Group members" table has the columns No., Full name and Student ID. Course code, class code and submission date are red placeholders. All values are set in `metadata.tex` with `\SetMember{n}{name}{id}`. | Task instruction; Example cover. No name or ID was invented. |
| 2 | 2.2, pp. 3–5 | System request: summary Table 2.1; new subsections Project sponsor (placeholder) and Business need; the existing business requirements are kept; business value split into tangible and intangible value (Table 2.3, targets as placeholders) plus the existing evaluation criteria (Table 2.4); special issues now state the 16-week, 8-member budget. | L02 slide 6. |
| 3 | 2.3.1, p. 6 | Technical feasibility rated by the four L02 factors (Table 2.5). Project size and compatibility use measured facts: 28 use cases, 31 tables from 75 migrations, about 26,000 lines in 168 TypeScript files, one Next.js 15 application on Node.js 22. Team familiarity is left for the group to rate. The table of technical questions now has a caption (Table 2.6). | L02 slide 7; the codebase. |
| 4 | 2.3.3, pp. 7–8 | Economic feasibility: cost and benefit items (Table 2.7), a three-year cash flow (Table 2.8), and ROI, NPV and break-even point. These are **computed automatically** in LaTeX from the inputs in `metadata.tex`; until then the formulas and placeholders print. This was tested in a separate document with sample inputs: the results (ROI 33.3%, NPV 22,344,853, BEP 2.2 years) match a hand calculation. The existing "cost of one review" formulas are kept. | L02 slides 8–15. Aieo has no payment function and keeps its rates out of the source code, so no amounts were invented. |
| 5 | 2.3.4, p. 9 | New organizational feasibility subsection with a stakeholder table (Table 2.9). Sponsor and champion are placeholders. | L02 slides 7, 19. |
| 6 | 2.4.1, p. 10 | New development methodology subsection: Agile, two-week Scrum-style sprints, with four reasons. It is written as the plan and asks the group to confirm it. | L02 slide 18. |
| 7 | 2.4.2–2.4.3, pp. 10–12 | The existing sprint table is now Table 2.10. A new Gantt chart (Fig. 2.1) shows the same eight sprints and two milestones. The text says it is a plan, because the repository history is squashed and records no real dates. | L02 slide 20. |
| 8 | 2.4.4, pp. 12–13 | New risk table RK1–RK9 (Table 2.11): risk, likelihood, impact and mitigation. Each mitigation points to an existing design measure (NFRs, Sections 3.5 and 3.6, use cases). The ratings are marked as initial estimates. | L02 slides 17, 20. |
| 9 | 2.4.5, p. 13 | Staffing plan: captioned roles table (Table 2.12), a member-assignment table with 8 rows filled from `metadata.tex` (Table 2.13), and a paragraph on reporting and how disagreements are settled. | L02 (staffing plan); Example 2.3. |
| 10 | 2.4.6, p. 14 | CASE tools as a captioned two-column table (Table 2.14); the project-management tool is a placeholder. | Example 2.4. |
| 11 | Chapter 2 layout | Table captions are kept on the same page as their tables. Three forced page breaks that left half-empty pages were removed. | Visual inspection. |
| 12 | 3.1, pp. 15–16 | Actor table with a Kind column (10 actors); new subsection "Associations and actor generalization" explaining joint and alternative participation; new Fig. 3.1 showing the actor hierarchy. | Instructor's association rule; L04 slide 35. |
| 13 | Fig. 3.2, p. 17 | The general use case diagram was rebuilt with all 28 use cases and no grouping ovals. It keeps the only justified relationship, «extend» S3 → S2 [Task 1 visual]; no «include» or «extend» was added. | L04 slide 40; Example 3.1. |
| 14 | Figs. 3.3–3.6, pp. 19–22 | The detailed diagrams use the new actors and generalizations. Brace annotations became UML constraints on the use cases, such as `{editing lease required}`, `{only the learner who requested it}` and `{task created by another author}`. S5 no longer carries the lease constraint (H3). The captions and texts were updated. | UML constraint notation; former issue D (Medium). |
| 15 | 3.1.7, p. 23 | FR2 now says that task browsers, that is visitors and learners, search public tasks. | Consistency with S1. |
| 16 | 3.2 specifications | Actor fields and "Performed by" columns: S1 → Task browser; T1 and T3 → Task maintainer; S11 and R2 → Workspace owner; R1 → Workspace contributor. Contents changed as listed in H3. | Rule D. |
| 17 | 3.3 activity diagrams | Partitions renamed to match the specifications (S1, T1, T3, S11, R1, R2). Actions changed for H3: U2 postcondition, S1 precondition, S5 precondition, S7 learner action after a rejection ("Review the saved order"), and two P1 actions. | Rule D; H3. |
| 18 | 3.4 sequence diagrams | Lifeline names regenerated in S1, S11a, S11b, R1, R2, T1a, T1b and T3; no message, fragment or object changed. The actor table at the start of Section 3.4 lists the new actors. Table 3.7 is rebuilt with a Resolution column, and the paragraph before it states the outcome. | Rule D; task section 5. |
| 19 | `design-validation.md`, `sequence-diagram-validation.md` | Status notes: Table 3.7 is now resolved except S11. | Remove obsolete statements. |

### H2. Changes to the actor model

**Before:** five actors (Visitor, Learner, Administrator, Identity service, AI provider), plus two combined labels drawn as actors in the diagrams, "Visitor or Learner" (S1) and "Learner or Administrator" (T1, T3). The labels met the instructor's rule in intent but are not defined roles, and nothing linked them to the actors they stood for.

**After:**

| Actor | Kind | Generalization | Associated use cases |
|---|---|---|---|
| Visitor | Person, not signed in | → *Task browser* | U1, U2 (each with Identity service) |
| Learner | Person, signed in | → *Task browser* | U3 (with Identity service), U4, S2, S4–S10, S12–S16, T2 (S8, S10 with AI provider) |
| *Task browser* | Generalized (abstract) | — | S1 |
| Task author | Learner role | → Learner, → *Task maintainer* | none directly |
| Workspace owner | Learner role | → Learner | S11, R2 |
| Workspace contributor | Learner role | → Learner | R1 |
| *Task maintainer* | Generalized (abstract) | — | T1, T3 |
| Administrator | Learner with rights | → Learner, → *Task maintainer* | P1, P2, P3 |
| Identity service | External system | — | U1, U2, U3 |
| AI provider | External system | — | S8, S10 |

How each rule is applied:
- **Rule A (joint participation).** Every use case with two associated actors pairs a person with an external system that must take part: U1 and U2 (Visitor and Identity service), U3 (Learner and Identity service), S8 and S10 (Learner and AI provider). No use case has two human actors.
- **Rule B (alternative participation).** S1 can be done by a visitor or a learner, so it is associated with *Task browser*. T1 and T3 can be done by the task author or an administrator, so they are associated with *Task maintainer*. Generalization is drawn as a solid line with a hollow triangle at the general actor; abstract actors are in italics.
- **Rule C (no unintended rights).**
  - Visitor is deliberately **not** a Learner, so it does not inherit S2–S16.
  - Learner is not a Visitor, so a signed-in learner does not inherit U1 or U2.
  - Administrator → Learner is supported by the code: an administrator is a signed-in profile listed in `elevated_users`, and can write responses and propose corrections; the contribution route checks only that the proposer is not the task creator.
  - Task author, Workspace owner and Workspace contributor are roles a learner holds for one task or workspace. They inherit only the learner's use cases.
  - *Task maintainer* adds T1 and T3 only for its specializations.
- **Rule D (consistency).** The same names are used in Table 3.1, Figs. 3.1–3.6, the actor fields and "Performed by" columns of the specifications, the activity partitions, the sequence lifelines, FR2 and the actor table of Section 3.4. The design and interface sections refer to user roles (visitor, learner, administrator) and needed no change.

### H3. Resolution of the 15 differences in Table 3.7

For each item, the specification, the use case diagram, the activity diagram, the sequence diagram and the code were compared. In 13 items the specification described behaviour the system does not have; the code was intended, so the specification was corrected.

| # | Case | Former text | Code evidence | Status and change |
|---|---|---|---|---|
| 1 | U1, U2 | An authentication error is shown | The auth callback redirects to `/?error=auth`, but no page reads the flag | **Resolved.** U1 6a, U2 4a and the U2 activity postcondition now say the visitor returns to the home page, signed out. *The unused flag is reported in H4.* |
| 2 | S1 | Step 2 lists private tasks of the account | The catalogue queries `visibility = 'public'` plus featured built-in tasks; the task policy lets the creator and members of workspaces started from the task read a private task | **Resolved.** Precondition and step 2; S1 activity precondition. |
| 3 | S1 | Step 4 filters by search terms | Tags filter the list; the search bar runs a text or short-ID search into a separate result list | **Resolved.** Step 4. |
| 4 | S5 | A positive duration is requested (2a); the lease is a precondition | The timer ignores an empty or non-positive value silently and does not use the lease | **Resolved.** Precondition, step 2, 2a, activity precondition; lease constraint removed from S5 in Fig. 3.4. |
| 5 | S6 | Other members cannot see the list | The policy "Project members view vocab" lets members read entries linked to their workspace; only the owner can update or delete | **Resolved.** Postcondition (intended read-only sharing). |
| 6 | S7 | A move is rejected if the order changed (4a) | `change_workspace_boxes` (migration 072) applies moves to the current saved order and rejects only for a lost lease, an unknown box or the box limit | **Resolved.** 4a; activity action after a rejection renamed. |
| 7 | S8 | One call to the provider | 2–3 passes; one retry, then the second provider; settlement (migration 075) replaces all comments and the remark of the box | **Resolved.** Steps 4, 5, 7 and new 4a. *The deletion of human comments is reported in H4.* |
| 8 | S11 | At most three members | Checked only in the contributors dialog; the `project_contributors` INSERT policy checks only ownership | **Open, group decision (H4).** Step 4 now names the dialog; the business rule stays in the specification. |
| 9 | S14 | Step 7 informs the other members | The release is a change to `workspace_locks`, pushed to subscribed browsers, which then request the lease (with a 2-second retry) | **Resolved as a difference of abstraction.** Step 7 reworded. |
| 10 | S15 | The notice appears read when the server confirms | `markRead` updates the list at once, then reloads the count and list | **Resolved.** Postcondition. |
| 11 | S16 | The learner sees whether the review stopped | Cancelling returns silently; the progress indicator closes | **Resolved.** Postcondition. |
| 12 | T2 | Author and administrators are notified | The `notify_update_request` trigger notifies only the task creator, and no one for built-in tasks | **Resolved.** Step 6 and postcondition. |
| 13 | T3 | Proposals open from an administrative list | There is no proposal list for administrators (the "All requests" tab lists AI calls); proposals open from the task page or the author's notification | **Resolved.** Step 1. |
| 14 | P1 | Selecting a provider or user lists its calls | Selection redraws the chart (`admin_usage_timeseries`); calls are listed and filtered in the request list | **Resolved.** Steps 5–6 and two activity actions. |
| 15 | P3 | Every change is shown as it arrives | Realtime subscriptions cover writing boxes, planning boxes and remarks, not comments | **Resolved.** Step 5. |

The sequence diagrams already followed the code, so none needed a content change. Table 3.7 itself now has four columns (case, former text, implemented behaviour, resolution).

### H4. Remaining issues requiring a manual decision

1. **S11 member limit (open item of Table 3.7).** Either keep it as a rule enforced only in the contributors dialog, and state this in the report as is done now, or enforce it in the database. The second option changes the application and was out of scope.
2. **Planning facts.** Confirm that Section 2.4.1 (Agile, two-week sprints) and the sprint plan and Gantt chart describe how the group intends to work or worked. Confirm or change the risk ratings (RK1–RK9) and rate team familiarity (Table 2.5).
3. **Application observations** (documented, not changed):
   - the `?error=auth` flag is never read;
   - an AI review deletes all comments of the box, including those written by people, without a warning;
   - the member limit is enforced only in the UI;
   - the browser listens for a `lock_released` broadcast that is never sent. Waiting members still learn of a release through the table change and the 2-second retry, so this is dead code rather than a failure;
   - from the earlier review: sign-out does not wait for queued saves, edited tasks drop out of the similar-task check, and the private-task wording is inconsistent.
4. **Medium and low items still open from Section D** (not high priority, not changed):
   - S12 and S14 activity partitions;
   - user decisions drawn in the Aieo partition in S2 and T3;
   - stakeholder and transition requirements;
   - the wording of Table 4.8;
   - the state-machine refinements;
   - the `src/` path note;
   - use case IDs in activity captions.
5. **Simplification (Sections E–F)** is still a proposal awaiting approval.

### H5. Placeholders and facts the group must supply

All of them are set in `metadata.tex`, except the last three rows of the second table, which are in `sections/02-planning.tex`. An empty field prints a red placeholder in brackets; once every economic field is filled, ROI, NPV and the break-even point are computed automatically.

**Title page and staffing plan (`metadata.tex`)**

| Item | Field |
|---|---|
| Full names and student IDs of members 1–8 | `\SetMember{n}{Full name}{Student ID}` |
| Role and main responsibilities of members 1–8 | `\SetRole{n}{Role}{Responsibilities}` |
| Course code | `\ReportCourseCode` |
| Class code | `\ReportClassCode` |
| Submission date | `\ReportDate` |

**Chapter 2**

| Item | Field | Printed in |
|---|---|---|
| Project sponsor (name and role) | `\ProjectSponsor` | Tables 2.1, 2.9; 2.2.1 |
| Project champion, if any | `\ProjectChampion` | Table 2.9 |
| Project-management tool | `\PlanningTool` | Table 2.14 |
| Currency | `\EconCurrency` | Table 2.7 |
| Hours per member per week | `\EconHoursPerWeek` | Table 2.7 |
| Value of one hour of effort | `\EconHourlyRate` | Table 2.7 |
| Other one-off costs | `\EconOtherDevCost` | Table 2.7 |
| Hosting and database per year | `\EconHostingYear` | Table 2.7 |
| AI provider charges per year | `\EconAIYear` | Table 2.7 |
| Maintenance and support per year | `\EconSupportYear` | Table 2.7 |
| Tangible benefit in years 1, 2 and 3 | `\EconBenefitOne`, `\EconBenefitTwo`, `\EconBenefitThree` | Tables 2.7, 2.8 |
| Discount rate (%) | `\EconDiscountRate` | Table 2.8 |
| Familiarity with the application and the technology (low, medium or high, with a short reason) | text in `sections/02-planning.tex` | Table 2.5 |
| Three business value targets (cost, reviews per learner, failure rate) | text in `sections/02-planning.tex` | Table 2.3 |
| Second person with deployment rights (RK8), if the group decides so | text in `sections/02-planning.tex` | Table 2.11 |

To build the report after filling these in, run `build.cmd`. The output is `build/main.pdf`.

---

## I. Simplification carried out (17 December 2026)

At the group's request, the report was simplified towards the Example Report's scope. No UML model, use case, business rule or class, table or interface was removed. The report went from **308 to 283 PDF pages (−25)** and builds with no overfull boxes, undefined references or missing characters. The changed pages were inspected visually.

| Item | Change | Reason | Pages |
|---|---|---|---|
| Front matter | Removed the List of Figures and List of Tables; the table of contents stays. | The Example has neither; every figure and table is still captioned and referenced in the text. | −7 |
| 4.2 Class specifications (83 classes) | Each class now has the Example's template: description, attribute table, method table. The implementation that realizes the class stays as one "Realized by" line at the end of the description, and stereotypes («interface», «utility», «process») and template parameters moved into the class heading. Removed: the Analysis classes, Use cases, Diagram, Relationships and Runs in rows, and the "Realized by" note under each method. | Analysis classes are traced in Table 4.7; relationships are drawn in the package diagrams; the subsection order already names the diagram. Attributes, operations, types and visibilities are unchanged, so diagrams and specifications stay consistent. Changed in `tools/design-model/specgen.py`. | −13 |
| 4.3 Mapping | Removed the subsection "Corrections recorded during the interaction analysis" (former Table 4.8). | It described gaps in a previous design (revision history). The resulting splits and merges are stated by the transformation rules and the Transformation column of Table 4.7. No other section referred to it. | −1 |
| 4.4.3 Table specifications (31 tables) | Removed the per-table Indexes and Access rows; kept the field tables (Index, Field, Type, Nullable, Constraint, Description), composite keys and triggers. | Example 4.3 has field tables only. Triggers carry business logic and stay. The row-level security rules are summarized in 4.6.1, and the Realtime tables are listed in 4.4.1. Changed in `tools/design-model/erdgen.py`. | −2 |
| 4.5.3 Interface specifications (23) | Kept Content, Condition, Complexity, Users / use cases and, where present, Validation; removed Actions, Responses, Errors and Navigation. | The Example uses content, condition and complexity. Actions and responses repeat the use case specifications, and navigation is shown in the screen flows. | −2 |
| 4.6 Technical design | Removed the external-services table (it repeats the integration classes and the component diagram) and two failure-recovery bullets that repeat NFR-A4 and 4.6.4. The performance and security subsection is condensed to one paragraph. | Not in the Example; removes repetition while keeping the design decisions. | about −½ (the section still spans 4 pages) |

**Kept on purpose:**
- the nonfunctional requirements (L03 asks for categories with measurable criteria);
- all six state machines (the earlier task asked to review the observer and lease machines);
- the design patterns, whose text holds the seven points the design task required and whose space is mostly the six diagrams;
- the data types (L10 requires every type used in the specifications to be defined);
- the interface evaluation (L09);
- the testing appendix;
- Table 3.7, which also records the open S11 decision.

**Further options not carried out:**
- placing two activity diagrams on a page; most do not fit two to a page at full size;
- moving the data types to an appendix (about −5 pages from the main body);
- reducing Table 3.7 to the open S11 item (about −1 page).

## J. Friend review implementation (20 December 2026)

Source: `Friend_Revision_Review.md`. Backup of the state before this round: `build/friend-review-backup/before-friend-review.zip`. Result: 283 → **280 pages**; the build has no overfull boxes, undefined references or missing characters.

### J1. Corrections applied (each checked against `aieo-sd`)

| Area | Change | Evidence |
|---|---|---|
| S6 privacy (intro, conclusion) | Members of a shared workspace can read vocabulary saved there; only the author edits it; chats are private. | `016_vocab.sql`, `src/lib/vocab.ts` |
| S11 | Removing a contributor removes the invitation notice; the dialog allows two contributors; the database does not enforce the limit (3.1, S11, UI14, §4.6.1, Table 3.7 removed). "Up to four people" removed. | `063_notifications.sql` 159–176, `project-members.ts`, `ContributorModal.tsx` |
| T1/T2 | Built-in tasks accept no proposals; only a task created by another learner. | `006_task_contributions.sql` 62–70, `task/[id]/page.tsx` |
| FR3, FR10 | FR3 now covers create and preview; FR10 covers the usage page (U4). | Use case index |
| NFR-P3, P4, P5, P6, A3, A4, O2, O3, O5, S2, D1, U6, M4, R1, R2, R4, L2 | Rewritten to match the code: per-attempt 10 min and 30 min job budget; first poll 0.6 s as unmeasured target; delay by document type; local burst limits vs database quotas; check-stuck conditions; stale result vs cancellation charge; manual deploy as team procedure; `schema.sql` + `seed.sql` + migrations; "attempts to log"; `admin_calls`-style role-checked functions; TC3 only; one usability criterion; adapter claim; best-effort save on exit; network error vs lost lease; passes and attempts; usage page grouping. | `review-round.ts`, `wait-for-job.ts`, `EditorBox.tsx:782`, `PlanBox.tsx:88,108`, `rate-limit.ts`, `check-stuck/route.ts`, `075`, `render.yaml`, `scripts/fresh-db.mjs`, `call-log.ts`, `059`, `save-on-leave.ts`, `lock.ts`, `providers.ts`, `065` |
| S8, S10, S14, S16, U4 specs | Passes/attempts (S8 4a); 30 learner questions (S10); open-editor failure vs cleanup failure (S14 3a, 6a); stop request only acknowledged, final state learned separately (S16); recent adjustments (U4). | as above, `abort/route.ts`, `chat/route.ts:189–195` |
| Sequences S8b, S14b, S16 | Fallback loop labelled as conditional; cleanup failure is logged, earlier saves stay committed; stop request is a call returning an acknowledgement, worker settles usage on its next heartbeat. | as above |
| Activity S16, state machines | "Wait for confirmation" → "Keep the progress view open"; autosave pause written as d (1.5 s / 1.2 s); stuck-check note states the server conditions. | as above |
| Fig 3.2, 3.3 | Learner → S3 association added; S3 moved under S2 in Fig 3.2. | L04 primary actor; S3 spec |
| §3.4 | Duplicate actor table removed (use cases merged into Table 3.1); Table 3.7 and its introduction removed; script-check claim and "Following L06" removed; concrete FeedbackControl example added. | Friend §2, §7 |
| Class contracts | `markRead` (no list marks all, empty marks none); `requestReview` replies 200 with job ID and usage; `saveRevision`/`reviewRequest` return the task (RevisionResult removed); `Reply<T>` without status; `TurnResult` = id, creditsRemaining; `peek`/`load` optional results; `M_Task.search` uses pattern matching. | `063`, `ai-feedback/route.ts:266–275`, `074`, `tasks.ts:135`, `071`, `my-data.ts`, `SearchBar.tsx` |
| Fig 4.13 | Composition from two controllers to `C_RecentCopyCache` replaced by navigable associations (`*` to 3 and `*` to 1): the caches outlive the controllers. | `my-data.ts` |
| Table 4.15 | `change_workspace_boxes` adds and moves only; `complete_chat_turn` result; `adjust_credits` not the only updater. | `072`, `071`, `052` |
| Architecture | "A view class never calls the database" replaced; chapter preview and commit number removed; release activity diagram removed (fact kept in text and NFR-O2); middleware and public reads; process view now shows PostgREST between Node/browser and PostgreSQL and the worker start inside the Node process; component caption explains the off-diagram Data/Auth API links; search description. | `src/middleware.ts`, `src/lib/supabase/`, `api/tasks/route.ts` |
| §4.4 | Key narrative (UUID, composite, text, integer, reused keys); four JSONB columns; question snapshot example; function-based access to tables without policies. | effective schema |
| §4.5 | Screenshots named once (UI01, UI02, UI04, UI08); source-file claim removed; owner/author/admin labels; U2 moved to the returning visitor; UI15 wording; Table 4.14 findings (private wording, takeover message, NFR-U2 evidence, no "validation summary"); one usability criterion; screen flows: new workspace (Fig 4.49), two paths from My Writing (Fig 4.51). | `task/[id]/page.tsx`, `070`, `WritingTab.tsx` |
| §4.6, §4.7 | Save paragraph per document type; atomicity separated from idempotence; Command two-tab limit and TC13; Adapter third-provider statement; Observer final-result rule, TC12, closing ≠ cancelling. | as above |
| Layout | `>>` no longer becomes »; attribute props on the type line; `\Needspace` before Attributes/Methods, NFR headings, UI specs and use case specs; forced page breaks in 3.1, 3.2, 3.3, 3.4 and 3.6 replaced by keep-together rules; example-report and "following L0x" phrases removed. | — |

### J2. Not changed, needs the group

- **Course code IT3120E**: L00 is not in the project, so the cover keeps its placeholder.
- **Assigned members** column in the staffing plan: needs the roster.
- **§4.5.5**: keep the inspection wording only if the authors really inspected the screens.
- **S11 limit**: still a business rule enforced only in the dialog.
- **S8 participation diagram** (optional in the friend's review): not added, because it adds a page.

### J3. Recommendations that conflict with earlier rules (awaiting approval)

| ID | Recommendation | Conflict | Estimated saving |
|---|---|---|---|
| C1 | Replace the joint-participation rule text on p. 10 | Lecturer's actor rule | 0 |
| C2 | Class boxes in Figs 4.2–4.14 reduced to names, key members and relationships | Earlier instruction: full compartments, exact match with specifications | 5–7 pages |
| C3 | Screen flows with ID boxes instead of thumbnails | Earlier instruction: thumbnail flows as in the Example | 0 |
| C4 | Merge or compress sequence diagrams (48 → ~30 pages), drop routine messages | "Do not reconstruct the Sequence Diagrams again" | 12–18 pages |
| C5 | Remove pattern interaction diagrams, cross-reference instead | Earlier instruction: class and interaction diagram per pattern | 2–3 pages |
| C6 | Remove «precondition»/«postcondition» headers from activity diagrams | Example Report convention | ~0 (diagrams still too tall to pair) |
| C7 | Pair each prototype with its specification | Example's separate prototype/specification sections | 5–7 pages |
| C8 | Analysis class tables: responsibilities instead of operation lists | Preserve the analysis class catalog | 2–3 pages |
| C9 | Shared tables for several classes per package | Class specification template | 15–20 pages |
| C10 | Redraw activity diagrams more compactly so two fit a page | Redesign of existing diagrams | about 10 pages |

All ten together would give roughly 215–235 pages. Reaching fewer than 200 would also need deeper cuts than the friend's own plan suggests, for example dropping the per-table index or moving all field specifications out of the submission.

## K. Approved items C2, C4, C9 and C10 (20 December 2026)

Approved: C2, C4, C9 and C10, with the constraints given. Not implemented, as instructed: C1, C3, C5, C6, C7 and C8. No page target applies. The application code, use case specifications, actor model and lecturer's actor rule are unchanged. Backup of the state before this round: `build/c-changes-backup/before-c-changes.zip`.

Result: **280 → 271 pages**, clean build (no overfull boxes, undefined references or missing characters).

### K1. Changes

| Item | What was done | Where | Pages |
|---|---|---|---|
| C2 class diagrams | Figs 4.2–4.14 list attributes and operations by visibility and name only, as in the Example Report's package diagrams; types, parameters and return types stay in the class specifications, which list exactly the same members. Boxes use a 7.2 pt font (was 6.3 pt). The generator measures each layout with full signatures and closes the freed vertical space; a new check confirms every relationship still ends on its classes. Row gaps tightened in four controller diagrams. Pattern diagrams (4.7) keep full signatures. Text of 4.1.3 updated. | `tools/design-model/classgen.py`, `diagrams.py`; `sections/04-design.tex` | −2 (two controller pairs now share pages) |
| C4 sequence diagrams | S2a and S2b merged into one diagram S2 (similarity check as a loop with a single reply, then submission; two `:Task` lifelines with role names *public* and *new*). S1: tag auto-completion removed (not part of the S1 use case; the vocabulary tag suggestions of S6 are kept). `TaskCatalogControl` responsibility updated. Other two-part diagrams (S11, S14, T1, U1, S4, S6, S8, S10) were checked: merged they would exceed a page (24–29 cm), so they stay split. Caching and isolation details in U4, S12 and S3 were kept because their use case specifications state them. | `tools/sequence-diagrams/sd_specs.py`, `section_text.py` | −1 |
| C9 class specifications | Template unchanged for every class (description, attribute table, method table). Package-level page breaks removed so specifications of different packages share pages; table rows slightly tighter; Output column widened (2.55 → 3.0 cm) so return types no longer wrap; "Methods:" can no longer be left alone at a page foot. | `tools/design-model/specgen.py` | −4 |
| C10 activity diagrams | All 26 diagrams compacted vertically (rows moved up within minimum gaps, box minimum height 9 → 7 mm, tighter header). Each diagram is about 13.5 cm instead of about 17 cm. Two per page would need about 10.5 cm each, which is not reachable with the «precondition»/«postcondition» header kept (C6 not approved) without shrinking the text, so the page count of 3.3 is unchanged (28 pages). | `figures/activities/*.tex`, `diagram-style.tex`, `tools/activity-diagrams/compact.py` | 0 |
| Further review | Analysis class tables (3.4.2) rows slightly tighter, so 3.4.3 starts a page earlier. Observer pattern (4.7.3): repeated sentences removed and the file list folded into one sentence, so Chapter 4 no longer ends with a near-empty page. | `make_section.py`; `sections/04-technical.tex` | −2 |

### K2. Not done, and why

- Further sequence merges: each merged diagram would no longer fit on one page, so no page would be saved and the diagram would need splitting again.
- Pairing activity diagrams: needs either removing the pre/postcondition header (C6, not approved) or scaling text below about 6 pt.
- Remaining part-empty pages (for example p. 11 of Section 3.1, the S11b page and the last pages of 3.4) come from full-page figures that cannot be split; removing them would mean cutting content.

## L. Second pass over the friend's review (20 December 2026)

The friend's review was compared item by item with the current report and Sections J–K. Result: **271 → 267 pages**, clean build. The application code, use cases, actor model, lecturer's actor rule and the approved/rejected C-items are unchanged.

### L1. Implemented in this pass

| Friend's point | Change |
|---|---|
| Architecture: implementation detail, explain once | Table of the four views replaced by one sentence; package table "Realized by" column without file paths; CI command, `render.yaml` settings and workflow file names removed (the release fact is kept in one sentence); component table keeps the package each component realizes and its responsibility, while the interfaces stay in the diagram; the user-concurrency bullet of the process view now points to 4.6.3. |
| Technical design: explain each decision once, cross-reference the state, sequence and pattern diagrams | 4.6.1 without function names, policy counts and `SECURITY DEFINER` details; 4.6.3 keeps the lease decision and points to the two lease state machines; 4.6.4 rewritten as two paragraphs (snapshot order, lease-aware retry, leaving the page, review guard), no longer repeating the Command pattern and autosave state machine; 4.6.5 keeps the three decisions and refers to S8, NFR-R4, NFR-A3 and Figure 3.74 for the numbers; 4.6.6 and 4.6.7 shortened. |
| State machines: remove the introduction table; fix statements | The summary table is removed and its one-line reason now opens each subsection. Corrected: `flagStuck` is triggered by the requester's browser asking the server, not by "any observer"; a displaced member "is told that the owner took over" (the unverified "changes were saved" claim is no longer stated as fact; the wireframe still quotes the real screen); the final save happens when the learner leaves the page, as in 4.6.4. |
| Database: remove repeated explanations | The data-group table (which listed every table a second time) is replaced by one paragraph; the inventory table already gives each table's group. Integrity points on row-level security and transactional functions now refer to 4.6.1 and Table 4.12 instead of repeating them. |
| Interface design: remove repeated information | The "Users / use cases" row is removed from all 23 specifications because Table 4.10 lists the same users and use cases (UI07 and UI14 now give the specific roles there). Figure captions say "(wireframe)" or "(screenshot)"; the explanation is given once in 4.5.2. |
| Patterns: a stronger explanation than another textbook definition | The three "Reason" paragraphs now state why the pattern fits Aieo instead of defining the pattern; the realization paragraphs name the modules in one sentence. |
| Class specifications and shared types | The "Used by" column of the enumerations table is removed (the class specifications show where each type is used). The 4.3 table "Layers of realization" is removed; it repeated the package table, the component table and the model-class-to-table map, and is replaced by a cross-reference to them. |

### L2. Still open, and why

| Friend's point | Status |
|---|---|
| Rule on joint participation (C1); ID-box screen flows (C3); dropping pattern interaction diagrams (C5); dropping activity pre/postconditions (C6); prototype next to specification (C7); responsibilities instead of operations in analysis tables (C8) | Rejected by the user; not implemented. |
| Activities 28 → 16 pages | Diagrams are now compact (Section K), but two per page needs C6 or unreadable text. |
| Sequences 49 → 30 pages | S2 merged (Section K); other merges would exceed a page. |
| Class specifications 58 → 35 with shared headers | Implemented only as approved (C9: several classes per page, template kept per class). Removing private members or classes would contradict the design-rebuild instruction to document managed state and internal operations. |
| S8 participation diagram | Optional in the review; not added because it adds a page. |
| Cover (course code IT3120E, roster, date) and "Assigned members" column | Need the group; L00 is not in the project. |
| §4.5.5 inspection wording | Keep only if the authors confirm they inspected the screens. |
| S11 three-member limit | Business rule enforced only in the dialog; a group decision. |

## M. Friend's second review (v2), verified against the code (21 December 2026)

Every finding was checked against `aieo-sd` at commit 88d2631 before it was applied. All the factual findings below held up in the code; none was applied on the reviewer's word alone.

### M1. Corrections made

| Area | Finding (verified in) | Change |
|---|---|---|
| Actor table, T2, Fig. 3.6, §3.1 | The task page shows *Edit task* to the author or any administrator, and only on non-built-in tasks; others see *Propose an update* (`task/[id]/page.tsx` l. 45, 447, 465). The insert policy excludes built-in tasks (`006`). | Administrator "edits or restores community tasks and decides on proposals for them"; T2 precondition and the Fig. 3.6 constraint say who proposes and who edits. |
| Fig. 4.48 | Same evidence. | Labels "Community tasks only / Edit task [task author or administrator] / Propose an update [other signed-in learner]". |
| Membership wording (§3.2, S11, NFR-S2) | An administrator keeps read-only access (P3). | "An ordinary former contributor can no longer open the workspace from a saved link." |
| S8 steps 4, 5, 7; 4a; 6a | Pass 1 sends the draft plus optional question, later passes the previous review (`worker.ts`); a retry needs ≥ 60 s left (`review-round.ts`, `MIN_RETRY_MS`); settlement deletes **all** comments on the box and the remark (`075`, l. 75–76). | Steps reworded; 4a gives the retry rule; 6a adds the already-aborted case. |
| S8b, S8c, S16 sequences and texts | As above; the worker detects cancellation through `isAborted()`, not through the 10-s heartbeat timer (`worker.ts` l. 179–193). | S8b loop guard gives the stop conditions; text reference (6a)→(4a). S8c has a third branch "job already aborted" (ref S16); conflict branch limited to a running job. S16 guard: "the worker's next status check". |
| Fig. 3.74 (job state machine) | `check-stuck` also fails pending jobs (`.in('status',['pending','running'])`). | "can be charged at most once"; new `flagStuck` transition from Pending. |
| Observer text, §4.1.6, §4.6.4 | `wait-for-job.ts`: first check after 30 s, then every 10 s; an older poll is ignored only if unfinished. | Wording corrected; "recovers in the database" replaced by "the job record survives, but the review does not resume". |
| §3.4.8 | `generate()` goes to an actor; replies are not operations. | Claim limited to calls received by analysis objects, with an example; associations now justified by retained links, a message alone being a dependency (L06 slide 70). |
| §4.1.2 low coupling | Worker chooses providers in order. | Reworded as in the review. |
| Command pattern | `save-queue.ts` l. 32–34: the newest command deletes `tails`; only success deletes `unsaved`. | Receiver wording; Fig. 4.53 now has nested `[latest]` / `[saved]` fragments; realization explains Retry saves. |
| Adapter sequence | Same retry rule. | Loop guard states the stop conditions. |
| §4.7 opening | Refactoring.Guru was uncited. | Opening sentence as suggested, citing `course` and `patterns`. |
| NFR-P6, §4.6.4 | Review and chat limits use DB usage rows for all three windows (`ai-feedback/route.ts` l. 136–160, `chat/route.ts` l. 201–220); task creation uses the in-memory limiter. | Corrected. |
| NFR-O5, P1 step 6 | Admin page reads `ai_feedback_calls`. | "recorded AI feedback attempts"; chat has its own records. |
| NFR-S2, §4.6.1 | Public catalogue and `/api/health` are anonymous; service-role code bypasses RLS. | Reworded; TC1 no longer cited as evidence of revocation. |
| NFR-D2, D4, D5, U1 | Ordering holds per document in one tab; settlement compares the saved draft; versions cascade with the task; exit save is best-effort. | Reworded. |
| NFR-S6, M1, M3 | `check.yml` | Stated as conditions on which the CI job fails. |
| §4.5.1, Table 4.9, §4.5.5 | Phone layout switches panes; no price estimate exists. | Wide-screen vs phone wording; "available credit balance before, actual charge after"; new inspection finding with the **proposed** UI10 warning, marked as not implemented. |
| `C_CatalogController`, `M_Tag`, §4.4.1 | Search bar makes two `ilike` queries, ID matches first; `/api/search` (full-text) is not used by the UI; tags route uses `%text%`; embedding failure is tolerated. | `search` and `suggestTags(text)` descriptions; SearchBar added to the mapping; "attempts to store the embedding". |
| §4.4.1, NFR-O3 schema setup | `scripts/fresh-db.mjs` creates roles and `auth` objects in PGlite, then schema, seed, migrations. | Reworded. |
| §4.4.4 keys | `profiles.id`, `subscriptions.user_id`, `workspace_locks.project_id`. | "Three tables use a foreign key as their primary key". |
| TC3, TC4, TC5 | `check-revision-flows.mjs` l. 89–108 covers a changed draft only; `check-mutation-flows.mjs` l. 92–105 covers abort. | TC3 and TC5 reworded to what the tests show; TC4 limited to the changed draft. The reviewer's separate membership check is **not** in the repository, so it is not reported as a test. |
| Typesetting | — | Class and database-table headings reserve space for their first rows; SQL defaults and checks print straight quotes (`''` with a hair space); the S8 postconditions now stay with S8; the S2 sequence text was shortened (the field limits are already in the use case) so it stays with Fig. 3.42, and a sequence's page-reference line can no longer be separated from its text; the four phrases flagged in §5 are removed. |

Result: 269 pages (267 before; the extra space comes from kept-together headings and the added S8c branch), clean build with no overfull boxes, undefined references or missing characters.

### M2. Not changed: conflicts with earlier rules (need your decision)

| Finding | Conflict |
|---|---|
| Delete "both take part in every performance" for S8/S10 (§2, actor links) | The lecturer's rule as you stated it (C1, rejected). The reviewer's point is that S8 can stop at 2a/3a before the provider is contacted. |
| Shared table headers for adjacent classes | Beyond the approved C9 (template kept per class). |
| Pair 24 activity diagrams per page | Needs C6 (rejected) or text below readable size. |
| Prototype next to its specification | C7 (rejected). |
| Cut pattern participant lists | Related to C5 (rejected). |

### M3. Still needs the group

- Whether to add the reviewer's membership-removal check to the repository; until then TC4 covers only the changed draft.
- The S11 three-member limit (enforced only in the dialog).
- Cover details, staffing "Assigned members", and confirmation of the §4.5.5 inspection.

### M4. Cross-check of every v2 finding (second pass, 21 December 2026)

Each recommendation of the v2 review was compared again with the sources after M1. Items fixed in this pass are marked **new**.

| # | v2 finding | Status | Evidence / where |
|---|---|---|---|
| 1 | Administrator row, T2, Fig. 3.6, Fig. 4.48 | Done (M1) | `task/[id]/page.tsx` l. 45, 447, 465 |
| 2 | p. 136: separate screen condition, route checks and insert policy | **New** — §3.6.6 now names all three places | route l. 82–134; `006` insert policy l. 61–70 |
| 3 | Membership wording pp. 19, 37, 108, 127 | Done; p. 108 (S11b text **and** its diagram note) **new** | P3 read-only observation |
| 4 | Delete "in every performance" (pp. 14, 18) | Not done: conflicts with the lecturer's rule (C1) | — |
| 5 | S8 steps 4–5, 4a, NFR-R4, (6a)→(4a), Fig. 4.55 | Done (M1). S8b text now refers to NFR-R4 instead of repeating the retry rule a third time (**new**, as the review's page budget suggests) | `review-round.ts` `MIN_RETRY_MS` |
| 6 | Settlement replaces all comments; UI10 warning proposal | Done (M1) | `075` l. 75–76 |
| 7 | Fig. 3.52 aborted branch | Done (M1) | `075` l. 49–51 |
| 8 | Fig. 3.64 "status check" | Done (M1) | `worker.ts` l. 179–193, `job-store.ts` `isAborted()` |
| 9 | Fig. 3.74 "at most once", flagStuck from Pending | Done (M1) | `check-stuck/route.ts` status filter |
| 10 | Fig. 3.75, §4.1.6, §4.6.5 stuck check and restart | Done; the Fig. 3.75 note now says "pending or running job" and "that process" (**new**) | `wait-for-job.ts` l. 43–49; `check-stuck` l. 22–27 |
| 11 | Polling rule (older *nonterminal* reply ignored) | Done (M1); the guard in Fig. 3.75 already read "row not finished" | `wait-for-job.ts` l. 141–143 |
| 12 | §3.4.8 operations claim; association vs dependency (L06 slide 70) | Done (M1). **New:** the Command object keeps its receiver for its whole life (`createSaveCommand(write, persist)`), so the «call» dependency in Fig. 4.52 is now a navigable association `receiver 1` with a read-only attribute in the class specification and in the workspace controller diagram; the queue's use of the command and the controller's «create» stay dependencies | `save-queue.ts` l. 13–15 |
| 13 | §4.1.2 low coupling | Done (M1) | — |
| 14 | Command receiver wording; Fig. 4.53 nested fragments; Retry saves | Done (M1); participant list now mentions the receiver link (**new**) | `save-queue.ts` l. 32–34; `use-document-saves.ts` |
| 15 | §4.7 opening and citation of [6] | Done (M1). The sentence saying which pattern-like structures are *not* claimed is kept, because the design-rebuild instructions require it | `references.tex` `patterns` |
| 16 | NFR-P6 (and pp. 151, 257) | Done (M1); p. 151 (process view) makes no claim about limits | route l. 136–160, chat l. 201–220 |
| 17 | P1, NFR-O5 | Done (M1) | `admin/page.tsx` l. 206 |
| 18 | NFR-S2, §4.6.1 | Done (M1) | `api/health`, `api/tasks` GET |
| 19 | NFR-D2, D4, D5 **and the conclusion** | Done; conclusion now says "saves a revised paragraph" and "the saved draft differs at settlement" (**new**) | `06-conclusion.tex` |
| 20 | NFR-U1 "always" and §4.5.5 | Done; the §4.5.5 *Visibility* row no longer says "always shown / no gap" and points to the exit-save and sign-out finding (**new**) | — |
| 21 | NFR-S6, M1, M3 | Done (M1) | `check.yml` |
| 22 | §4.5.1 wide screen / phone; Table 4.9 credits | Done (M1); no advance price estimate is claimed | `write/[projectId]/page.tsx` |
| 23 | Catalogue search, `suggestTags(text)`, embedding "attempts", SearchBar mapping | Done (M1) | `SearchBar.tsx` l. 52–80; `api/tags` l. 25 |
| 24 | Schema setup (PGlite, roles, seed) | Done (M1) | `fresh-db.mjs` l. 14–97 |
| 25 | Keys with foreign key as PK | Done (M1) | — |
| 26 | "Task author", not "owner", for tasks | **New:** the UI07 wireframe annotation read "Task owner or administrator"; now "Task author or administrator" | — |
| 27 | TC1, TC3, TC4, TC5, TC11 | Done (M1). The reviewer's separate membership check is not in the repository and is not cited | `check-*.mjs` |
| 28 | Layout trials for < 200 pages (shared headers, paired activities, prototype beside spec, cut participant lists) | Not done: conflict with C9 as approved, C6, C7, C5 | — |
| 29 | Screen-flow and relationship labels at 5–6 pt | Not changed: making them larger means redrawing the screen flows, beyond a local fix; open | — |
| 30 | Move the p. 15 text into subsections; remove repeated diagram introductions | Not done: a restructuring of §3.1–3.2, not a correction | — |
| 31 | Typesetting and phrases (§5) | Done (M1) | — |
| 32 | Cover, staffing, §4.5.5 inspection confirmation | Needs the group | — |

### M5. Cover completed (22 December 2026)

Course code IT3120E, class code 175881 and the eight members' names and student IDs were entered in `metadata.tex` as supplied by the group. Only the submission date remains a placeholder.

### M6. Preview scope (S3) for UI06 (22 December 2026)

Verified: the S3 specification, activity and sequence (pp. 29, 57, 93) describe the preview only while creating a Task 1 question. The editor dialog's *Review changes* tab renders the same `TaskPreview` component (`TaskChanges.tsx` l. 4, 161; `TaskEditorDialog.tsx` l. 271), so it reuses the display without performing S3. Fixed: Table 4.10 and Figure 4.30 list UI06 under T1, T2 only (UI05 keeps S2, S3); the UI06 specification says *Review changes* reuses the Task 1 preview of UI05, and names the task author rather than the "owner". The design classes needed no change: `V_TaskForm` covers both screens and `V_DiagramPreview` (S3, T1–T3) is the shared component.
