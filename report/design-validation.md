# Analysis and design rebuild: validation summary

Every report section after the Sequence Diagram section (3.4) was rebuilt from scratch: nonfunctional requirements, state machines and the whole Design chapter (Chapter 4). This summary records what was produced, how it was checked, and what remains unresolved.

## Result at a glance

| Item | Result |
| --- | --- |
| Build | XeLaTeX, exit 0, 305 pages. No overfull boxes, undefined references or missing glyphs. |
| Nonfunctional requirements (3.5) | 46 requirements in 9 categories (performance, availability, operations, security, data integrity, usability, maintainability, recovery, legal and localization). Each has an acceptance criterion and a type (quality requirement, business constraint or design constraint). None is claimed as measured. |
| State machines (3.6) | 6 UML state machines, one per stateful element: `M_FeedbackJob`, `C_ReviewProgressObserver`, `M_EditingLease`, `C_EditingLeaseController`, the document autosave, and `M_TaskProposal`. Every transition uses `event [guard] / effect`. |
| Architecture (4.1) | Logical package diagram (5 packages, no cycles), 13 detailed package class diagrams, a UML component diagram, a UML deployment diagram, a separate release activity diagram and a process view. |
| Design classes | 83 classes: 26 Model (`M_`), 22 View (`V_`), 26 Controller (`C_`; 16 run in the browser, 5 on the server, 5 in both) and 9 Integration (`I_`). They have 355 attributes and 350 operations. |
| Class specifications (4.2) | One specification per class in the diagrams, with a description, an attribute table and a method table. Visibility uses only + − # ~. |
| Traceability (4.3) | Every analysis class from Section 3.4 maps to one or more design classes. The tables also map design classes to implementation modules and tables, and show how the gaps found in 3.4 were closed. |
| Database (4.4) | 31 tables, 239 columns, 52 foreign keys, 25 check constraints, 7 unique constraints, 89 indexes, 83 policies and 23 triggers, all read from the effective schema. An overview ERD and 6 group ERDs together draw every table and every foreign key. |
| User interface (4.5) | 23 interfaces (UI01–UI23): 4 screenshots and 19 wireframes labelled as prototypes. Each has a specification in the example report's format (content, condition, complexity), with its users and use cases and, where relevant, its validation rules. There are 4 thumbnail screen flows and an inspection-based evaluation. |
| Technical design (4.6) | Authorization, transactions, concurrent editing, save ordering, failure recovery, external services and idempotence, performance and security. |
| Design patterns (4.7) | Command, Adapter and Observer were each checked against the code. Each has a class diagram and a sequence diagram. |

## How it was checked

- **Against the example report:** the chapter follows its structure (package diagram → detailed package diagrams → class specifications → database → interface prototypes, specifications and screen flow). It uses the same M_/V_/C_ naming and its specification-table columns.
- **Against the course slides:** L07 for the four architectural views; L08 for packages, interfaces, coupling, cohesion and patterns; L09 for user analysis, prototypes, screen flow and evaluation; L10 for class and attribute design, visibility and relational design.
- **Against UML:**
  - class diagrams use three compartments, with association, dependency, generalization, realization, aggregation and composition each drawn in its own notation;
  - multiplicities are drawn only on associations;
  - the component diagram uses provided and required interfaces;
  - the deployment diagram uses devices, nodes, execution environments, artifacts and communication paths.
- **Against the code:** every class, attribute, operation, screen label and database detail was taken from `aieo-sd` at commit `88d2631`, the current `main` on GitHub (`toanmtran/aieo-sd`). The database specification uses the schema as it is after `schema.sql` and all migrations up to 075 are applied, not the original `schema.sql` alone.
- **Consistency:**
  - the class diagrams, the specification tables, the traceability tables and the pattern diagrams are generated from one class catalogue (`tools/design-model/catalogue.py`), so they cannot disagree;
  - the ERDs and the table specifications are generated from one schema file;
  - the class generator also checks that no line crosses a class box and no labels overlap.
- **Visual check:** every page from Section 3.5 to the end of Chapter 4 was rendered and looked at. Two problems were found and fixed: in UI18 the "Mark all as read" link ran past the drop-down, and table numbering jumped from 4.3 to 4.164 because the uncaptioned specification tables advanced the counter.

## Files

| Path | What it is |
| --- | --- |
| `sections/03-analysis.tex` | Sections 3.5 (NFR) and 3.6 (state machines), rewritten. |
| `sections/04-design.tex` | Chapter 4 and Section 4.1 (architecture). It includes the files below. |
| `sections/04-classes.tex` | 4.2 Class specifications (generated). |
| `sections/04-traceability.tex`, `04-trace.tex` | 4.3 Analysis → design → implementation → database. |
| `sections/04-data.tex`, `04-db-inventory.tex`, `db/*.tex` | 4.4 Data storage design. |
| `sections/04-ui.tex` | 4.5 User interface design. |
| `sections/04-technical.tex` | 4.6 Additional technical design and 4.7 Design patterns. |
| `figures/design/*.tex` | All Chapter 4 and state-machine diagrams as editable TikZ. |
| `tools/design-model/` | The generators and their data; see its `README.md`. |
| `build/design-rebuild-backup/before-design-rebuild.zip` | Backup of the previous sections and figures. |

**Unchanged:** the application code in `aieo-sd/`, the use case specifications, the activity diagrams, the sequence diagrams and their analysis class catalogue, and Chapters 1, 2 and 5.

**Two edits outside Chapter 4 needed to keep the report consistent:**

1. In Section 3.4, the old "analysis → design" table (`tab:seq-design-map`) described the previous design model. It was replaced by one paragraph that points to Section 4.3. The analysis class catalogue and the diagrams are untouched.
2. `main.tex` no longer includes `sections/appendix-screens.tex`. The screenshots it held now appear in Section 4.5.

## Unresolved inconsistencies

These were found while building the design. None was "fixed" by changing the analysis sections or the code.

### Use case text versus the code (carried over from Section 3.4)

Table 3.7 in the report lists 15 places where the use case specifications described something the code does not do. Thirteen specifications were corrected to match the code, one (S14) was reworded as a difference of abstraction, and one remains open:

- S11's limit of three members is checked only in the form (UI14), not in the database. This needs a group decision.

### Defects in the application (not changed)

1. **Sign-out does not wait for queued saves.** Signing out from UI03 while edits are still waiting to be saved can lose the last edits.
2. **An edited task drops out of the similar-task check.** Editing a task clears its embedding, and nothing computes it again.
3. **The wording for private tasks is inconsistent and partly wrong.** UI05 says "Only accessible via direct link"; UI06 says "Only you can see it". The database lets the author and the members of workspaces started from the task read it. A link alone does not give access.
4. **The member limit is enforced only in the UI.** The browser inserts rows into `project_contributors` directly. That table's insert policy checks only that the caller owns the workspace, and no trigger or function counts the members.

### Leftovers in the project (harmless)

- `sections/04-fields.tex`, `04-interfaces.tex` and `appendix-screens.tex` are no longer included.
- 19 old figures in `figures/` (e.g. `model-package.tex`, `deployment.tex`, `screen-flow.tex`) are referenced only by those files or by `figure-cache.tex`.
- `figure-cache.tex` still lists the old figures.

All of these can be deleted; the backup zip keeps a copy.

## Assumptions and limits

- **Wireframes.** The 19 wireframes copy every label, button and field from the React components, but element positions are approximate. Each caption says so.
- **Screenshot caption.** UI02's screenshot shows an administrator's home page, so the Admin group appears in the sidebar; the caption states this. A learner sees the same page without that group.
- **NFR targets.** The response-time and capacity targets are proposals for acceptance testing. Nothing in the report claims that they were measured.
- **Deployment.** The deployment view shows one Render web service, as `render.yaml` configures it. Rate limits and running-job tracking live in that process's memory. The report says they would need shared storage if the service were scaled out.
- **No user testing.** The UI evaluation is an inspection by the report authors. The usability test is described only as a proposal.
- **External services in pattern diagrams.** The Venice and OpenRouter APIs and the function type `ChangeCallback` appear only in the pattern diagrams, with stereotypes, because they are not design classes.
- **Conceptual classes.** Several design classes have no single matching source construct. For example, `C_SaveCommand` is a closure created per edit, and `M_` classes are realized by tables, record types and database functions rather than TypeScript classes. Section 4.1.3 and each class specification state how the class is realized.
