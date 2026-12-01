---
date: 2026-12-02
type: risk
title: Live WebSearch under the SDK isolation is unverified; research may silently fall back
pr: "#59"
issue: "#53"
---

# Live WebSearch under the SDK isolation is unverified

```mermaid
flowchart LR
  Q[screened query] --> S{WebSearch offered alone}
  S -- works --> P[pages read by guarded fetcher]
  S -- missing or refused --> F[capture URLs + marked background]
```

- Only the fake provider ran; `tools: [WebSearch]` with a one-search hook is untested live.
- If it fails, notes are drafted as marked background with an Open questions section, not held.
- No direct test of the post-apply fold check (text, additivity, archived copy) beyond crash rollback.

Evidence: docs/trails/2026-12-02-53-light-research-and-folding-expand.tsv (gap row) · src/ingest/research.ts
