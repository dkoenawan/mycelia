---
date: 2026-12-06
type: risk
title: goals session --continue drops Cadence and Notes; ask 3 not wired into ingest
pr: "#69"
issue: "#37"
---

# goals session --continue drops Cadence and Notes; ask 3 not wired into ingest

| Gap | Effect |
|---|---|
| `--continue` re-renders the draft from JSON | `Cadence:` and `Notes:` on a draft are lost; add them to the signed-off note |
| Ask 3 (propose a cell for a project linked to areas) | only `goals trace --areas`; project-area linking (#29) doesn't exist in code |

- Fix the first by extending the draft JSON schema when the session starts writing links.
- Wire the second once #29 lands.

Evidence: docs/reference/year-goals/format.md (Traceability) · docs/trails/2026-12-07-37-goal-vault-traceability-link-chart.tsv (limitation, assumption rows)
