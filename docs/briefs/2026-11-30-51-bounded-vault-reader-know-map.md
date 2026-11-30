---
issue: "#51"
branch: trellis/51-bounded-vault-reader-know-map
date: 2026-11-30
anchor: "It learns their life through the PARA structure, researches and plans on their behalf, and grows that structure to fit them."
---

# Bounded vault reader for agents (know map/find/near/open)

**Need:** Agents have no map of the resources and no read budget; they bulk-search the vault with Read/Glob/Grep, so cost and exposure are unbounded. [issue] [code: src/ingest/ has no reader, only writer/check modules]
**Who:** The ingester and later agents (#52, #53) that must find the owning note before writing or folding; the operator pays in tokens and review.
**Why now:** #52 and #53 depend on a bounded read path, and on the spike's answer about SDK tools replacing Read/Glob/Grep. [issue]

```mermaid
flowchart LR
  subgraph Now
    a1[agent] --> a2[Read/Glob/Grep over whole vault]
  end
  subgraph After
    b1[agent] --> b2[map / find / near / open, capped and budgeted] --> b3[in-scope notes only]
  end
```

**Success check:**
- Property-style tests: no reply exceeds its token cap (huge notes, long descriptions, Unicode); body text never appears in `map`, `find` or `near`.
- 20 fictional questions over at least 30 fictional notes: the expected note is in the top 3 for at least 90% (result recorded in the PR either way).

**Out of scope:** Writes, embeddings, `know add/move/rename`, migration, ingester changes (#52+).

**Assumptions:**
- ⚠ The spike (`createSdkMcpServer` in-process tools) may show they can't fully replace Read/Glob/Grep in the ingester's provider; the result is recorded either way and gates #52.
- Builds on #50's branch (note standard, `know check`); if absent, the smallest missing piece is done first. [issue]
- Scope is resources, areas and projects only; inbox, archive, daily, `control/`, `.state/` and hidden folders are excluded, following ADR-0006 path/symlink rules. [issue]
- Tokens are estimated as characters ÷ 4; session budget is 12,000 tokens and 5 opens, with misses logged to `.state/know/`. [issue]
- Fixtures are fictional temporary vaults, never real or in-checkout vault content. [issue]
