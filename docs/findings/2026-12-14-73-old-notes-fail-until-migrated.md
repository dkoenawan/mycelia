---
date: 2026-12-14
type: decision
title: Old-template notes fail know check until migrated
pr: "#80"
issue: "#73"
---

# Old-template notes fail know check until migrated

| Note | `know check` |
|---|---|
| Has one of the four types and only its sections | passes this rule |
| No `kind`, `kind: concept`, or the old seven sections | fails until rewritten |

- There is no compatibility rule, unlike the brief: old how-to and reference notes share the new type names, so a partial fallback can't work.
- Every existing note needs `know migrate plan` and `apply`. The check only reports, and ingest gates only new findings.
- Migrate after merging. `migrate` refuses an entry whose topic another note already owns.

Evidence: src/know/application/check.ts:100 · docs/reference/note-format.md · docs/trails/2026-12-15-73-redefine-the-note-standard-atomic.tsv (assumption row) · PR #80
