---
issue: "#50"
branch: trellis/50-note-standard-and-option-e
date: 2026-11-30
anchor: "researches it into cited resources ... Everything lands in plain Markdown behind machine-checkable gates."
---

# Note standard and option E structure for resources

**Need:** Resource notes have no standard (scope, size, ownership), so nothing detects overlap, oversize, broken links or misfiled notes. [issue] [user: #49]
**Also:** `VaultIndex` walks `node_modules`, so stray `.md` files (e.g. `HISTORY.md`) make names ambiguous and new notes get a `-2` suffix. [issue]
**Who:** The operator, and the ingester and later readers (#51-#55), which build on this structure. Hit on every new note and every agent read.
**Why now:** #51-#55 stack on this branch; without the standard and `know check` gate, full-note ingestion would grow an unchecked, overlapping flat vault.

```mermaid
flowchart LR
  subgraph Now
    a1[flat 30-resources] --> a2[no scope, no checks, node_modules walked]
  end
  subgraph After
    b1[L1 / L2 folders + scope + hubs] --> b2[know check gates, hubs generated]
  end
```

**Success check:**
- `mycelia know check` on a temp vault with a note at every level (root, L1, L2, too deep) reports exactly the documented problems and exits non-zero; each check has a failing and a passing fixture.
- `mycelia know hubs` run twice yields identical bytes and preserves operator text; `30-resources/attachments/` is not an L1; `npm run check` is green.

**Out of scope:** Bounded reader (#51), ingester changes (#52+), migration of real vaults, `know add/move/rename`, embeddings.

**Assumptions:**
- ⚠ Lexical overlap similarity (threshold documented in the reference) is good enough as a report-only signal; false positives are tolerable because it never blocks.
- ADR-0011 amends ADR-0006 only where option E needs it; no other ADR is reopened.
- Tokens are estimated as characters ÷ 4; the 2,500 cap is a report, not a hard write block, in this issue.
- Fixtures are fictional temp vaults; no real vault content is read.
