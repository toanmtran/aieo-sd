# Aieo — System Analysis and Design report

LaTeX source of the course report (IT3120E, Group 6). The compiled report is [`Aieo-report.pdf`](Aieo-report.pdf).

## Build

Requires XeLaTeX and `latexmk` (TeX Live or TinyTeX). From this folder run `build.cmd` (Windows) or:

```
latexmk -xelatex -interaction=nonstopmode -halt-on-error -outdir=build main.tex
```

The PDF is written to `build/main.pdf`. Title-page details are in `metadata.tex`.

## Layout

- `main.tex`, `sections/` — report text; `metadata.tex` — cover information
- `figures/`, `images/` — TikZ diagrams and screenshots; `fonts/` — TeX Gyre fonts (GUST Font License)
- `tools/` — Python generators for the sequence diagrams (`tools/sequence-diagrams/`) and the design model, class specifications, ERDs, wireframes and screen flows (`tools/design-model/`); see the README in each folder
- `report-review.md`, `design-validation.md`, `sequence-diagram-validation.md` — review notes and validation summaries
