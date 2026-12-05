---
date: 2026-12-03
type: risk
title: know migrate is verified only on a fictional vault with a fake model
pr: "#60"
issue: "#54"
---

# know migrate is verified only on a fictional vault with a fake model

| Verified | Not verified |
|---|---|
| 460 tests; end to end on a fictional flat vault; SIGKILL at 7 operations reruns to the same vault; plan twice is byte-identical | live model, real vault, live WebSearch for rewrites, URL fetch for thin rebuilds |

- Substance-floor thresholds from #52 are still unmeasured, so a real rewrite may be held more or less often than the fixtures suggest.
- Run `plan`, read it, and use `apply --dry-run` and `--only <slug>` on one note first.

Evidence: docs/trails/2026-12-03-54-migration-tooling-and-runbook-know.tsv (verify, gap rows) · test/migrate/apply.test.ts
