# Design model generators (report Chapter 4)

These scripts produce most of the Chapter 4 figures and tables from a few data files. If you edit a generated `.tex` file by hand, the next run overwrites it, so change the data or the script instead.

Run every command from the project root (`d:\Aieo_Overleaf__1_`).

| Script | Reads | Writes |
| --- | --- | --- |
| `make_figures.py [name ...]` | `catalogue.py` (classes), `diagrams.py` (layouts), `classgen.py` (drawing) | `figures/design/class-styles.tex`, the 13 detailed package diagrams (`model-*`, `view-*`, `controller-*`, `integration`). The package diagrams list members by visibility and name only (Example Report style); each layout is measured with full signatures and then closed up vertically. It reports any relationship that crosses a class box or does not end on its class, and any overlapping labels. |
| `specgen.py` | `catalogue.py` | `sections/04-classes.tex` (class specifications, 4.2), `sections/04-trace.tex` (analysis → design tables, 4.3) |
| `erdgen.py` | `effective-schema.json`, `db-descriptions.json` | `figures/design/erd-*.tex`, `sections/04-db-inventory.tex`, `sections/db/*.tex` (table specifications, 4.4) |
| `wireframes.py` | — (labels copied from the React components named in each function) | `figures/design/ui-*.tex`, `thumb-*.tex`, `wireframe-styles.tex` |
| `screenflow.py` | the thumbnails above and `images/*.png/jpg` | `figures/design/screenflow-*.tex`, `screenflow-styles.tex` |
| `patterns.py` | `catalogue.py`, `classgen.py` | `figures/design/pattern-*.tex`, `pattern-styles.tex` |
| `preview.py OUTDIR file.tex ...` | figure files | a PDF and one PNG per figure in OUTDIR, for checking a figure without building the report |

Normal order after a change:

```
python tools/design-model/make_figures.py
python tools/design-model/specgen.py
python tools/design-model/erdgen.py
python tools/design-model/wireframes.py
python tools/design-model/screenflow.py
python tools/design-model/patterns.py
build.cmd
```

`catalogue.py` is the only place to change a design class. The class diagrams, the specification tables, the traceability tables and the pattern diagrams all read it, so they stay consistent with each other.

## Effective database schema

`effective-schema.json` holds the schema as it is after all migrations, not as `schema.sql` alone declares it. To rebuild it after new migrations:

1. In an empty scratch folder, run `npm i @electric-sql/pglite` and copy `apply.mjs` and `introspect.mjs` into it.
2. Run `node apply.mjs <path to aieo-sd>/supabase`. This applies `schema.sql` and then every file in `migrations/` in name order to an in-process PostgreSQL (PGlite with `vector` and `uuid-ossp`). A short prelude creates the Supabase roles, the `auth` schema and `auth.uid()`.
3. Run `node introspect.mjs`. It writes `schema.json`, with the tables, columns, constraints, indexes, functions, triggers, policies and Realtime publication, and prints a count for each. Copy that file here as `effective-schema.json`.

PGlite runs a newer PostgreSQL than Supabase's version 15. The catalogue queries used here only read basic definitions, so the version difference should not change their results.

## Hand-drawn figures

These TikZ files in `figures/design/` have no generator. Edit them directly:

- `package-diagram`, `component-diagram`, `deployment-diagram`, `release-activity`, `process-view`;
- the state machines `sm-*` (Section 3.6);
- `uml-styles` (shared with Chapter 3).
