# Diagram prompt module

`src/content/diagram-instructions.ts` held the chart-generation prompts as
TypeScript string exports:

- `TASK1_DIAGRAM_PROMPT`: turns an image of an IELTS Task 1 chart into a self-contained HTML chart.
- `TASK2_ILLUSTRATION_PROMPT`: a prompt for Task 2 illustrations.

Nothing imported it any more. The `/docs/diagram-instructions` page serves
the Task 1 prompt from `public/prompts/task1-diagram.txt`, which is the
maintained version. It has grown since this copy was archived (about 1,620
lines against this copy's 1,495), so don't restore this one over it.
