---
issue: #55
branch: trellis/55-end-to-end-evaluation-and
date: 2026-12-02
anchor: "Everything lands in plain Markdown behind machine-checkable gates."
---

# Prove the new inbox notes are complete and MECE

**Need:** Notes from the #50–#54 stack are unmeasured: nothing shows they answer questions about their source better than the old summary format [issue]. No `test/live/` evaluation or `docs/reference/` report exists yet [issue]. Whether the runbook works as written is untested [issue].
**Who:** The operator, reviewing one PR on Saturday that must stand in for six issues [issue].
**Why now:** Without evidence, the operator reviews the stack on trust, and thin or lossy notes reach the vault unnoticed.

```mermaid
flowchart LR
  subgraph Now
    a1[Stack #50-#54] --> a2[No measure of note quality]
  end
  subgraph After
    b1[Stack #50-#54] --> b2[Live eval: old vs new] --> b3[Report + review PR]
  end
```

**Success check:**
- Live eval (outside `npm run check`) over ≥6 fictional captures reports per-capture old/new scores; new notes answer ≥85% of questions from the note alone and beat old on each note-producing capture, or the PR says otherwise at the top.
- `npm run check` and CI are green; the PR body closes #50–#54, #55 and #13 and names the earlier PRs it replaces.

**Out of scope:** Tuning questions to pass, new dependencies, any vault outside this checkout or its gitignored folders as fixtures.

**Assumptions:**
- ⚠ The #54 branch (or an earlier stack branch) exists on origin and can be fast-forwarded; if not, the missing pieces are built first and the evaluation may be cut, as the issue allows.
- A real provider and credentials are available locally for `test/live/`; otherwise the report states the eval did not run [guess].
- Scoring uses three separate calls (write questions, answer from note, mark), with cost taken from reported token usage [issue].
