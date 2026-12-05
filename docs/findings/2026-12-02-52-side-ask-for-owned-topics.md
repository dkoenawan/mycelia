---
date: 2026-12-02
type: decision
title: An already-owned topic raises a side ask and the capture is still ingested
pr: "#58"
issue: "#52"
---

# An already-owned topic raises a side ask and the capture is still ingested

```mermaid
flowchart LR
  C[capture] --> O{overlap lookup}
  O -- new topic --> N[full note]
  O -- owned --> A[side ask with proposed addition]
  A --> R[capture archived]
  N --> R
```

- A side ask is not an ingest item and not a hold state, so it never blocks re-ingest.
- #53 folds the proposed addition into the owning note.
- The no-branch hold is gone: such notes file unfiled in the resources root with one branch ask.

Evidence: src/ingest/asks.ts (renderSideAsk) · docs/trails/2026-12-02-52-ingester-writes-full-reviewed-mece.tsv
