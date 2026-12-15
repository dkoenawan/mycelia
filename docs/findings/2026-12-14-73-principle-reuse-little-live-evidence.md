---
date: 2026-12-14
type: risk
title: Reusing a principle's explanation has one live run behind it
pr: "#80"
issue: "#73"
---

# Reusing a principle's explanation has one live run behind it

| Checked | Not checked |
|---|---|
| Live: one explanation written, then reused by a second fictional capture | Reuse across many captures on the real vault; the review fixes, which only tests cover |

- Reuse depends on a model naming or picking the same principle; if it doesn't, two explanations of one idea can appear.
- The first live run named a principle with a whole sentence; the plan prompt now asks for one to four words.
- Watch the first real captures for near-duplicate explanations; tuning from real use is #64.

Evidence: docs/trails/2026-12-15-73-explanation-notes.tsv (verify and limit rows) · src/ingest/notes.ts:309 · 2dc907e · PR #80
