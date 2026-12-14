# Findings

> Built by `skills/close/scripts/findings-index.sh`. Don't edit by hand.

**7** decision · **12** risk · **1** learning · **0** trellis

| Date | Type | Finding | PR |
|---|---|---|---|
| 2026-12-14 | risk | [The same mixed material can split into different types from run to run](2026-12-14-73-type-choice-varies.md) | "#80" |
| 2026-12-14 | risk | [Reusing a principle's explanation has one live run behind it](2026-12-14-73-principle-reuse-little-live-evidence.md) | "#80" |
| 2026-12-14 | risk | [Research for thin captures is now off, on an unconfirmed reading of the issue](2026-12-14-73-research-off-by-default.md) | "#80" |
| 2026-12-14 | decision | [Old-template notes fail know check until migrated](2026-12-14-73-old-notes-fail-until-migrated.md) | "#80" |
| 2026-12-14 | decision | [A how-to's reasons live in one shared explanation note per first principle](2026-12-14-73-one-explanation-per-principle.md) | "#80" |
| 2026-12-08 | risk | [The bare alias "sonnet" as options.model is unverified against a live SDK call](2026-12-08-61-sonnet-alias-live-unverified.md) | "#71" |
| 2026-12-07 | risk | [Focus draft is a carry-over, not a judgment, until the retro exists](2026-12-07-38-draft-is-deterministic.md) | "#70" |
| 2026-12-07 | decision | [Confirmed quarterly focus lives in 01-vision beside the year goals](2026-12-07-38-focus-record-location.md) | "#70" |
| 2026-12-06 | risk | [goals session --continue drops Cadence and Notes; ask 3 not wired into ingest](2026-12-06-37-continue-drops-cadence-notes.md) | "#69" |
| 2026-12-06 | risk | [docs/sessions/ is public but not covered by the privacy scan](2026-12-06-24-sessions-excluded-from-privacy-scan.md) | none |
| 2026-12-06 | learning | [A home-path regex needs a lookbehind to avoid prose false positives](2026-12-06-24-home-path-needs-lookbehind.md) | none |
| 2026-12-06 | decision | [Chart cells get ids from slugs of their text, links live in the note files](2026-12-06-37-cell-ids-from-slugs.md) | "#69" |
| 2026-12-03 | risk | [know migrate is verified only on a fictional vault with a fake model](2026-12-03-54-migrate-unverified-on-real-vault.md) | "#60" |
| 2026-12-02 | risk | [Substance-gate thresholds and the new prompts are untested against a real model](2026-12-02-52-gate-thresholds-unmeasured.md) | "#58" |
| 2026-12-02 | risk | [Live WebSearch under the SDK isolation is unverified; research may silently fall back](2026-12-02-53-live-websearch-unverified.md) | "#59" |
| 2026-12-02 | decision | [Isolation is enforced in code per call, and folds are additive by construction](2026-12-02-53-isolation-and-additive-fold.md) | "#59" |
| 2026-12-02 | decision | [An already-owned topic raises a side ask and the capture is still ingested](2026-12-02-52-side-ask-for-owned-topics.md) | "#58" |
| 2026-11-30 | risk | [SDK-tool replacement for Read/Glob/Grep is tested in-process only](2026-11-30-51-bounded-vault-reader-know-map.md) | #57 |
| 2026-11-30 | risk | [Overlap threshold of 0.5 is a guess and any overlap fails know check](2026-11-30-50-note-standard-and-option-e.md) | #56 |
| 2026-11-30 | decision | [Read budget is per session id; without one every CLI call is a fresh budget](2026-11-30-51-session-budget-semantics.md) | #57 |
