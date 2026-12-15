---
date: 2026-12-14
type: risk
title: Research for thin captures is now off, on an unconfirmed reading of the issue
pr: "#80"
issue: "#73"
---

# Research for thin captures is now off, on an unconfirmed reading of the issue

| Read as | If that's wrong |
|---|---|
| "No added background" means nothing beyond the capture, so research is off by default | Thin captures stay short when they could have been filled from cited pages |

- The brief assumed research would stay on (#52); the run chose off and kept the code. The operator hasn't confirmed either.
- A local config that already says `enabled: true` stays on, so installs can differ; there, every new principle explanation is researched too.
- To restore it, set `enabled: true` in `control/research.local.yaml`.

Evidence: src/ingest/research.ts:115 · control/research.example.yaml:9 · docs/briefs/2026-12-14-73-redefine-the-note-standard-atomic.md (⚠) · PR #80
