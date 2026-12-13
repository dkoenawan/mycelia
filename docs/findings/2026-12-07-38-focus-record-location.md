---
date: 2026-12-07
type: decision
title: Confirmed quarterly focus lives in 01-vision beside the year goals
pr: "#70"
issue: "#38"
---

# Confirmed quarterly focus lives in 01-vision beside the year goals

```mermaid
flowchart LR
  A[focus draft] --> B[00-inbox/year-qN-focus.md] --> C[focus confirm] --> D[01-vision/year-qN-focus.md] --> E[currentFocus]
```

- The brief's ⚠ assumption (where the record lives) is settled as a `01-vision/` sibling of the year-goals note, read through `currentFocus()`.
- `confirm` rejects a missing goal or a focus line with no target. Nothing defaults silently.
- The #39, #40 and #41 runners should read the record only through `currentFocus()`.

Evidence: src/focus/cli.ts · src/focus/model.ts · docs/trails/2026-12-08-38-quarterly-focus-choose-which-goals.tsv (design row)
