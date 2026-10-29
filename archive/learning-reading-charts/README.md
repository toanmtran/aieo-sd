# Learning: Task 1 Reading Charts

The sidebar had a "Learning" section that linked to `/learning/reading-charts`.
That page held a set of IELTS Task 1 chart-reading questions. Each question
embedded a standalone HTML chart, some had multiple-choice options, and each
had a worked answer that signed-in users could expand (rendered with MathJax).
The sidebar link was hidden "until the charts are fixed" and never came back.

## Files here

- `src/app/learning/reading-charts/page.tsx`: the question page.
- `public/learning/charts/*.html`: the eight charts it embedded (served at `/learning/charts/...`).
- `docs/Reading charts`: source notes with the question text and the original chart HTML. The charts still use the old glassmorphism styling.

## Removed from live code

- The "Learning" sidebar section (`src/components/layout/Sidebar.tsx`).

There are no database objects for this feature.
