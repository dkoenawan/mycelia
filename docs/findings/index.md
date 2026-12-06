# Findings

> Built by `skills/close/scripts/findings-index.sh`. Don't edit by hand.

**4** decision · **6** risk · **0** learning · **0** trellis

| Date | Type | Finding | PR |
|---|---|---|---|
| 2026-12-06 | risk | [goals session --continue drops Cadence and Notes; ask 3 not wired into ingest](2026-12-06-37-continue-drops-cadence-notes.md) | "#69" |
| 2026-12-06 | decision | [Chart cells get ids from slugs of their text, links live in the note files](2026-12-06-37-cell-ids-from-slugs.md) | "#69" |
| 2026-12-03 | risk | [know migrate is verified only on a fictional vault with a fake model](2026-12-03-54-migrate-unverified-on-real-vault.md) | "#60" |
| 2026-12-02 | risk | [Substance-gate thresholds and the new prompts are untested against a real model](2026-12-02-52-gate-thresholds-unmeasured.md) | "#58" |
| 2026-12-02 | risk | [Live WebSearch under the SDK isolation is unverified; research may silently fall back](2026-12-02-53-live-websearch-unverified.md) | "#59" |
| 2026-12-02 | decision | [Isolation is enforced in code per call, and folds are additive by construction](2026-12-02-53-isolation-and-additive-fold.md) | "#59" |
| 2026-12-02 | decision | [An already-owned topic raises a side ask and the capture is still ingested](2026-12-02-52-side-ask-for-owned-topics.md) | "#58" |
| 2026-11-30 | risk | [SDK-tool replacement for Read/Glob/Grep is tested in-process only](2026-11-30-51-bounded-vault-reader-know-map.md) | #57 |
| 2026-11-30 | risk | [Overlap threshold of 0.5 is a guess and any overlap fails know check](2026-11-30-50-note-standard-and-option-e.md) | #56 |
| 2026-11-30 | decision | [Read budget is per session id; without one every CLI call is a fresh budget](2026-11-30-51-session-budget-semantics.md) | #57 |
