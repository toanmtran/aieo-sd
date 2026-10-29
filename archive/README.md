# Archive

Features that have been removed from the live app. Nothing in here is built,
type-checked or deployed (`tsconfig.json` excludes `archive/`). The code won't
run as-is either, because it still imports modules, types and database objects
that have since been removed. Use it as reference material only.

Each subfolder mirrors the original repository paths, so
`archive/<feature>/src/app/...` used to live at `src/app/...`. The shared repository starts from a clean snapshot; earlier history is
not included. Private AI settings and prompt bodies are omitted.

| Folder | What it was | Archived |
|---|---|---|
| [class-feature/](class-feature/) | Classes: teachers create a class, add a co-teacher and students, and assign tasks | 2026-10-22 |
| [learning-reading-charts/](learning-reading-charts/) | Sidebar "Learning" section with a Task 1 chart-reading quiz | 2026-10-22 |
| [gemini-edge-function/](gemini-edge-function/) | Supabase Edge Function for AI feedback that rotated free Google AI Studio (Gemini) keys, plus the admin API-key management built for it | 2026-10-22 |
| [legacy-homepage/](legacy-homepage/) | Task card and featured-task config from the glassmorphism homepage | 2026-10-22 |
| [diagram-prompt-module/](diagram-prompt-module/) | Old TypeScript copy of the chart-generation prompts | 2026-10-22 |
| [embedding-backfill/](embedding-backfill/) | One-time admin route that filled in missing task embeddings | 2026-10-22 |
| [realtime-co-editing/](realtime-co-editing/) | Yjs/OT engine for several members typing at once, made redundant by the one-editor workspace lock | 2026-10-22 |
| [suggestion-requests/](suggestion-requests/) | Contributors sending the workspace owner a snapshot of their tracked changes to review; no longer reachable from the UI | 2026-10-25 |
