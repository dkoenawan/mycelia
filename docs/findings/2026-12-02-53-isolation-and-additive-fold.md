---
date: 2026-12-02
type: decision
title: Isolation is enforced in code per call, and folds are additive by construction
pr: "#59"
issue: "#53"
---

# Isolation is enforced in code per call, and folds are additive by construction

| Rule | Enforced by |
|---|---|
| No call has vault and web tools | `maxWebSearches` request field plus `assertIsolated()` in every provider |
| Fold keeps every original line in order | `checkAdditive` in code; the model returns only the body |
| Earlier version kept | copy in `40-archive/notes/` |

- Blocked queries (email, IP, path, credentialed URL, block-list term) are dropped; only the reason is logged.
- "Widen one level only" is prompt plus reviewer, not code.

Evidence: src/ingest/fold.ts · src/ingest/research.ts · docs/trails/2026-12-02-53-light-research-and-folding-expand.tsv
