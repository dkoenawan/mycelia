---
date: 2026-12-02
type: risk
title: Substance-gate thresholds and the new prompts are untested against a real model
pr: "#58"
issue: "#52"
---

# Substance-gate thresholds and the new prompts are untested against a real model

| Unverified | Why it matters |
|---|---|
| floor of 60 chars/section, 1200 total | guesses; too high holds good captures, too low lets restatements through |
| plan/review calls with no tools, new prompts | only run against the fake provider |

- Run `task test:live` before relying on unattended ingest.
- Tune the floor after the #55 evaluation.

Evidence: src/ingest/notes.ts (gate) · docs/trails/2026-12-02-52-ingester-writes-full-reviewed-mece.tsv (unverified, assumption rows)
