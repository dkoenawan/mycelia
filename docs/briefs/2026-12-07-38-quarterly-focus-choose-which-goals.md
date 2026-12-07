---
issue: #38
branch: trellis/38-quarterly-focus-choose-which-goals
date: 2026-12-07
anchor: "Yearly goals ... and quarterly focus and retros steer where that effort goes."
---

# Quarterly focus: which goals are active, maintained or paused

**Need:** Every pillar and secondary goal needs an explicit per-quarter status (focus, maintain, paused) plus a target for focus items. None exists today, so effort spreads evenly and uneven progress reads as failure. [issue] [code: no focus handling under `src/goals/`]
**Who:** The operator at the start of each quarter. Other runners (#39, #40, #41) read the result to steer effort. [issue]
**Why now:** #39, #40 and #41 are blocked on it, and the "Even growth" non-goal has no mechanism behind it. [issue]

```mermaid
flowchart LR
  subgraph Now
    a1[Year goals signed off] --> a2[No quarter choice: effort even]
  end
  subgraph After
    b1[Year goals signed off] --> b2[Agent drafts focus proposal] --> b3[Operator confirms in 00-inbox] --> b4[Confirmed record runners can read]
  end
```

**Success check:**
- After confirmation, a record for the quarter exists in which every pillar and secondary goal has one of focus, maintain or paused, and each focus item has a quarter target.
- A paused goal is shown as paused in every output and is never reported as a failure or gap.

**Out of scope:** Retro generation (#41) and in-quarter guidance (#39, #40). The draft uses the goals alone until a retro exists.

**Assumptions:**
- ⚠ The confirmed record is a committed or local Markdown note with frontmatter, in the style of the year-goals note, so runners parse it without a database. Where it lives is unconfirmed (a `01-vision/` sibling, or a new location).
- The draft is made by a `mycelia goals` subcommand, following the existing goals CLI and its sign-off pattern.
- A goal missing from the record is a validation error, not an implicit "maintain".
- The pillar and secondary-goal list comes from the signed-off year-goals note (#36).
