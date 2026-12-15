---
date: 2026-12-14
type: risk
title: The same mixed material can split into different types from run to run
pr: "#80"
issue: "#73"
---

# The same mixed material can split into different types from run to run

```mermaid
flowchart LR
  m[one mixed note] --> a[run A: 1 explanation, 1 reference, 2 how-tos]
  m --> b[run B: 2 explanations, 2 how-tos]
```

- The plan step is a model call that picks each topic's type; the gate checks sections, not whether the type was the right one.
- A rewrite can turn out differently from a rerun of the same input, so read it before keeping it.
- Nothing yet; tuning from real use is #64.

Evidence: src/know/domain/model.ts:62 · docs/trails/2026-12-15-73-redefine-the-note-standard-atomic.tsv (verify rows) · PR #80
