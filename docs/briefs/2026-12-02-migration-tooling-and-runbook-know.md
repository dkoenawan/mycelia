---
issue: "#54"
branch: trellis/54-migration-tooling-and-runbook-know
date: 2026-12-02
anchor: "It learns their life through the PARA structure, researches and plans on their behalf, and grows that structure to fit them."
---

# Migrate a flat vault to the new note standard

**Need:** No way to move an existing, shallow, flat vault onto the #49 note standard; the operator would have to rebuild each resource by hand. [issue]
**Who:** The operator, once, when they bring their existing vault under `know` (step 5 of 6 in #49). [issue]
**Why now:** #52/#53 build the pipeline for new notes; old notes stay off-standard and `know check` can't be clean without migration. [issue]

```mermaid
flowchart LR
  subgraph Now
    a1[flat vault] --> a2[hand rebuild, risk of lost notes and broken links]
  end
  subgraph After
    b1[know migrate plan] --> b2[operator edits YAML] --> b3[know migrate apply] --> b4[know check clean]
  end
```

**Success check:**
- On a fictional flat vault, after `apply`, `know check` is clean and no previously resolving link is broken; killing `apply` mid-way and rerunning yields the same vault as an uninterrupted run.
- `plan` twice on an unchanged vault gives the same plan; `apply` refuses while the ingester lock is held.

**Out of scope:** Running against any real vault; new pipeline stages (#52/#53); hubs/check logic beyond invoking them.

**Assumptions:**
- ⚠ The #53 branch (or `main`) provides the ingester lock, journal, checks and rebuild pipeline that `apply` reuses; the issue's "start here" merge may be needed first. No `src/know/` exists on this branch yet. [code: src/]
- Plan format is YAML in gitignored `.state/know/`, one entry per resource, editable by hand.
- Archived old versions get a non-clashing name in `40-archive/` (e.g. a suffix).
- `type: feedback` notes are only ever `move`d, never model-rewritten.
