---
date: 2026-12-06
type: decision
title: Chart cells get ids from slugs of their text, links live in the note files
pr: "#69"
issue: "#37"
---

# Chart cells get ids from slugs of their text, links live in the note files

```mermaid
flowchart LR
  C["cell: pillar or pillar/action"] -- "Notes: [[slug]]" --> N[project / area / resource]
  N -- "serves: [year/cell-id]" --> C
  L[goals links] --> C
  L --> N
```

- The format had no stable cell identifier. The id is `slug(pillar)` or `slug(pillar)/slug(action)`; renaming a cell's text changes its id, and `goals links` flags the stale `serves:` entries.
- Recurring actions are cells with `Cadence:`, not routines in area notes. The model `YearGoals` is unchanged, so no ripple through the existing tests.
- A dangling link is an error; a link only one side states is a warning.

Evidence: src/goals/domain/trace.ts · docs/reference/year-goals/format.md · docs/trails/2026-12-07-37-goal-vault-traceability-link-chart.tsv (design rows)
