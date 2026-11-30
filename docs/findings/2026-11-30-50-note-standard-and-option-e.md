---
date: 2026-11-30
type: risk
title: Overlap threshold of 0.5 is a guess and any overlap fails know check
pr: #56
issue: #50
---

# Overlap threshold of 0.5 is a guess and any overlap fails know check

```mermaid
flowchart LR
  A[Jaccard of name+description+scope words] -->|>= 0.5| B[overlap finding]
  B --> C[know check exits 1]
```

- Brief's unsettled ⚠: lexical overlap is good enough; no tuning against a real vault was done (temp fixtures only).
- Because every finding exits 1, a false positive blocks a gate that uses `know check`.
- Revisit once real notes exist; consider a warning tier if false positives appear.

Evidence: docs/briefs/2026-11-30-50-note-standard-and-option-e.md · docs/trails/2026-12-01-50-note-standard-and-option-e.tsv (overlap and exit-code rows) · docs/adr/0011-note-standard-and-resource-structure.md
