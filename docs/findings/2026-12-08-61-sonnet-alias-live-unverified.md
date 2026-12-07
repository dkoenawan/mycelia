---
date: 2026-12-08
type: risk
title: The bare alias "sonnet" as options.model is unverified against a live SDK call
pr: "#71"
issue: "#61"
---

# The bare alias "sonnet" as options.model is unverified against a live SDK call

| Verified | Not verified |
|---|---|
| Order option, env, `sonnet` (unit test); `task check:node` green | The SDK accepting the alias via `options.model` (only the env path was seen working) |
| | Cron stopgap `ANTHROPIC_MODEL=sonnet` removal, a live pull |

- Run one `notion:pull` with `ANTHROPIC_MODEL` unset before dropping the cron stopgap.
- If the alias is refused, change `DEFAULT_MODEL` to a full model id.

Evidence: src/ingest/agent/claude-code.ts:156 · docs/trails/2026-12-08-61-ingester-defaults-to-a-model.tsv (not-done row) · PR #71
