---
issue: #53
branch: trellis/53-light-research-and-folding-expand
date: 2026-12-01
anchor: "It learns their life through the PARA structure, researches and plans on their behalf, and grows that structure to fit them."
---

# Expand a one-line capture into a coherent, cited note

**Need:** A one-line capture can't yet become a coherent note: there is no bounded research step, and no rule for whether it stands alone or belongs in an existing note. [issue]
**Who:** The operator, when they drop one line about something they learned and want a finished note without doing the work. [issue]
**Why now:** It's 4 of 6 in #49. Without it, the ingester only files raw fragments, and they pile up in the inbox. [issue]

```mermaid
flowchart LR
  subgraph Now
    a1[one-line capture] --> a2[thin fragment note]
  end
  subgraph After
    b1[one-line capture] --> b2[scope: standalone / fold / widen]
    b2 --> b3[isolated research, no vault access]
    b3 --> b4[cited note, review gate]
  end
```

**Success check:**
- A one-line fixture capture, run with a fake provider, produces a note that passes the review gate. The ledger shows searches, pages, tokens and cost for the item.
- A test shows no call is given both vault and web tools. A blocked query (email, IP, path, credentialed URL, block-list term) is dropped and logged, never sent.

**Out of scope:** Items 5 and 6 of #49, and any real-vault fixtures or runs. [issue]

**Assumptions:**
- ⚠ A provider search tool may not be available under the same isolation. If so, fall back to URLs in the capture plus marked background, and say so in the PR. [issue]
- #52's port and branch exist, or the smallest missing piece gets built first. [issue]
- Fold is additive only: existing lines survive in order, the old version goes to `40-archive/`, and contradictions or a fold over 2,500 tokens become an inbox ask. [issue]
- Per-topic limits (3 searches, 4 pages, one round, a time limit) live in config. Their exact defaults are untagged guesses.
