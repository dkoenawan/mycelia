---
issue: #61
branch: trellis/61-ingester-defaults-to-a-model
date: 2026-12-07
anchor: none (README anchor not consulted; serves "reduce the operator's workload": unattended jobs must not fail silently)
---

# Ingester inherits an SDK default model the plan doesn't cover

**Need:** `ClaudeCodeProvider` calls the Agent SDK with `settingSources: []` and no `model`, so it gets the SDK default (Fable 5.2, needs usage credits) and every call is refused, surfacing as "rate limit (unknown)". [issue] [code: src/ingest/agent/claude-code.ts:288]
**Who:** The operator, whose nightly `notion:pull` has failed every night since Nov 30; also `src/ingest/cli.ts` and the goals session preflight. [issue]
**Why now:** The pull is dead without the `ANTHROPIC_MODEL=sonnet` cron stopgap, which hides the defect for every other caller. [issue]

```mermaid
flowchart LR
  subgraph Now
    a1[query, no model] --> a2[SDK default Fable 5.2] --> a3[refused: credits_required]
  end
  subgraph After
    b1[resolve model: option, ANTHROPIC_MODEL, sonnet] --> b2[query with options.model] --> b3[call succeeds]
  end
```

**Success check:**
- A unit test pins the order: explicit `model` option, then `ANTHROPIC_MODEL`, then `sonnet`.
- A pull with no `ANTHROPIC_MODEL` set runs on Sonnet, and `task check:node` passes.

**Out of scope:** Making the error message clearer (#55), per-task model routing (the `tier` field), removing the cron stopgap (after deploy).

**Assumptions:**
- ⚠ The bare alias `sonnet` is accepted by the SDK's `options.model` the same way the env var is (the issue verified the env path only).
- An empty `ANTHROPIC_MODEL` is treated as unset.
- All callers go through `ClaudeCodeProvider`, so one change covers them. [issue]
