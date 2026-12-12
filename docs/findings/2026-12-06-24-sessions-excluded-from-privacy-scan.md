---
date: 2026-12-06
type: risk
title: docs/sessions/ is public but not covered by the privacy scan
pr: none
issue: #24
---

# docs/sessions/ is public but not covered by the privacy scan

| Scanned | Excluded |
|---|---|
| `integration/`, rest of `docs/`, `README.md` | `docs/sessions/` (13 files) |

- The folder quotes the pronoun rule as text, so scanning it fails on its own examples. The run saw no real leaks there, but it is public.
- A real leak added under `docs/sessions/` would pass the gate.
- Fix later: scan it with the pronoun pattern off, or split the quoted examples.

Evidence: integration/notion/test/privacy.test.ts:43-47 · trail row `assumption`
