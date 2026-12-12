---
issue: "#37"
branch: trellis/37-goal-vault-traceability-link-chart
date: 2026-12-06
anchor: "Goal pursuit: yearly goal setting, quarterly focus, in-quarter guidance, and agent-drafted quarterly retros and year reviews built from vault evidence."
---

# Goal ↔ vault traceability

**Need:** Chart cells in the year-goals note don't connect to real work, so nothing can answer "what has happened for this goal" from the vault. [issue]
**Who:** The later goal-pursuit features (prioritisation, guidance, retros), and the operator, who would otherwise be asked for status. [issue]
**Why now:** #36 shipped the chart format, so every later feature needs this link and has none. [code: src/goals/, docs/reference/year-goals/format.md]

```mermaid
flowchart LR
  subgraph Now
    a1[chart cell] -.no link.-> a2[projects / area notes / resources]
  end
  subgraph After
    b1[chart cell] <--> b2[project, area note, resource]
    b1 --> b3[recurring cell with cadence, in the goals note]
  end
```

**Success check:**
- From any cell, its projects, area notes and resources can be listed. From any of those, its cell can be found.
- A check flags a cell link that points at a missing note.

**Out of scope:** Prioritisation, guidance and retros that consume the links. Area profiles (#28, closed).

**Assumptions:**
- ⚠ Recurring actions are recurring cells in the year-goals note, given a cadence. They are not routines in area notes. The operator decided this in the 2026-11-28 triage. [issue]
- Ask 1's "recurring actions → notes in `20-areas/`" scope comment is superseded by that later decision. [issue]
- Cells need a stable identifier that the back-links can name. The format has none today. (Untagged: a guess, not checked in the parser.)
- Back-links go in note frontmatter as plain slugs, and the check extends `mycelia goals validate` or `mycelia know check`.
- Ask 3 (proposing a cell when a project is linked to areas, #29) is proposal-only. The operator accepts or prunes it.
