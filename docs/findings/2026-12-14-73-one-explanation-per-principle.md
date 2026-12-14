---
date: 2026-12-14
type: decision
title: A how-to's reasons live in one shared explanation note per first principle
pr: "#80"
issue: "#73"
---

# A how-to's reasons live in one shared explanation note per first principle

```mermaid
flowchart LR
  p[principle a how-to rests on] --> r{explanation exists?}
  r -- yes --> u[reuse, fold in new material]
  r -- no --> m{capture or research material?}
  m -- yes --> w[write it, then draft and review]
  m -- no --> o[open link, declared in principles:]
```

- Links run both ways, and `know check` accepts an unresolved link only when `principles:` declares it.
- With research on, every new explanation is researched, thin capture or not, so research can add to a note where it otherwise wouldn't.
- Each capture can cost up to two more drafts and reviews. `migrate` writes no back-links into existing notes.

Evidence: src/ingest/principles.ts:1 · src/ingest/notes.ts:299 · docs/adr/0011-note-standard-and-resource-structure.md (amendment) · d7bf298 · PR #80
