---
date: 2026-11-30
type: decision
title: Read budget is per session id; without one every CLI call is a fresh budget
pr: #57
issue: "#51"
---

# Read budget is per session id; without one every CLI call is a fresh budget

| Choice | Effect |
|---|---|
| `--session` / `MYCELIA_KNOW_SESSION` | 12,000 tokens, 5 opens shared across calls |
| no session id | each call gets its own one-call budget, so nothing is bounded across calls |
| reply charged at final size | retry loops on misses drain the budget |

- Callers (#52, #53) must always pass a session id, or the budget does nothing.
- Tokens are estimated as chars ÷ 4; a note over the cap returns an outline and sections re-open by heading at one open each.

Evidence: docs/trails/2026-12-01-51-bounded-vault-reader-know-map.tsv (assumption rows) · docs/reference/know-reader.md
