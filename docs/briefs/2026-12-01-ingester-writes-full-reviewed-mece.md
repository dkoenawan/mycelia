---
issue: #52
branch: trellis/52-ingester-writes-full-reviewed-mece
date: 2026-12-01
anchor: "research it into cited resources" (Mission); "Everything lands in plain Markdown behind machine-checkable gates"
---

# Ingester writes full, reviewed notes, not summaries

**Need:** The ingester turns a capture into a summary-and-takeaways note, not a note worth keeping (what it is, how it works, a worked example, limits, sources). [issue] [code: src/ingest/system-prompt.txt, src/ingest/check.ts]
**Who:** The operator, whose inbox captures (folder, Notion phone capture) become thin, overlapping, source-dependent notes they must re-read the source to use. [issue]
**Why now:** Later steps in #49 (#53 research, folds) build on this pipeline; thin notes would pollute the resource tree they grow.

```mermaid
flowchart LR
  subgraph Now
    a1[capture] --> a2[one agent call: summary + takeaways]
  end
  subgraph After
    b1[capture] --> b2[plan topics, max 5] --> b3[overlap lookup] --> b4[draft] --> b5[separate review] --> b6{pass in 2 revisions?}
    b6 -- yes --> b7[all notes land together]
    b6 -- no --> b8[hold as ask with findings]
  end
```

**Success check:**
- Fake-provider tests pass for: single topic, several topics, overlap, too thin, no branch, hostile source text, reviewer rejecting twice, crash between notes. A few-line restatement of the source fails the gate.
- `know check` is clean on every note written, and the Notion capture tests still pass with one capture producing several notes.

**Out of scope:** Real web research (only a research port with a fake; thin captures are held until #53), and folding overlap into existing notes (#53).

**Assumptions:**
- ⚠ #51's work (reader tools, `know find/open/hubs`, the #49 note standard) is present on the branch after the ff-merge; if absent, the smallest missing piece comes first.
- The ADR-0006 injection layers (canary, nonces, sanitising, no egress, write-set check, rollback) extend unchanged to the review call and to multi-note atomic landing.
- Per-kind rules for dropping sections (concept, how-to, reference) are decided in code and documented, not asked.
- Read/Glob/Grep stay unless #51's spike allows reader tools; the PR will say which.
