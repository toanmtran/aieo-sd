# Sequence diagram generator (Section 3.4)

The analysis-level sequence diagrams in `figures/sequences/` and the text of
`sections/03-sequences.tex` are generated from the files in this folder.

| File | Contents |
| --- | --- |
| `sd_specs.py` | One specification per diagram: lifelines (actor, boundary, control, entity) and messages, written with `call`, `send`, `selfcall`, `create`, `destroy`, `opt`, `alt`, `loop`, `par`, `ref`, `gate` and `note`. |
| `section_text.py` | Captions, explanations, class responsibilities and the reconciliation tables. |
| `sdgen.py` | Layout and TikZ output; checks the BCE interaction rules of L06 (slide 25). |
| `make_section.py` | Writes the figures and the section, and collects each class's operations from the messages it receives. |

To regenerate after editing a specification:

```
python tools/sequence-diagrams/make_section.py .
build.cmd
```

`make_section.py` stops with an error if a diagram breaks a BCE rule, leaves a
lifeline unused or does not fit the page width. Do not edit the generated
`figures/sequences/*.tex` files by hand (`sd-notation.tex` and `legend.tex` are
written by hand).
