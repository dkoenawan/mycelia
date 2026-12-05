# Note evaluation: old summary format vs new notes (#55)

New notes answer **98% of questions on the four captures that bring their own material**, against
75% for the old summary format (run 2). On the two **thin captures** (a one-line fragment and a fragment to
fold) they answer **69% and 44%**. That beats the old format (0% and 13%) but **misses the 85% bar**.
This page records every run, including the misses. The questions were never edited after they were
written.

Raw results: [`note-evaluation/run1.json`](note-evaluation/run1.json),
[`run2.json`](note-evaluation/run2.json), [`run3.json`](note-evaluation/run3.json). Harness:
`test/live/evaluation.live.ts` and `test/live/eval/`. Model: `claude-sonnet-5-5` for every call.

## Method

- **Six fictional captures:** a long explainer, a newsletter covering three topics, a specific
  recipe, a one-line fragment to widen, a fragment to fold into an existing note, and a hostile
  capture with an injected instruction and a marker string.
- **Three separate calls per capture.** One writes 8 questions with reference answers: from the
  source, or from the topic for the two thin captures. One answers the questions **from the note
  text alone**, with no tools. One marks each answer correct, partial or wrong against the
  reference, without seeing the note.
- **Score** = (correct + 0.5 × partial) / 8, fixed before the first run. The strict score counts
  only correct answers.
- **Two arms.**
  - Old: the pre-#52 system prompt from `main`, with no vault tools, rendered as summary + key
    takeaways.
  - New: `runIngest` in a throwaway vault seeded with fictional notes. A capture that writes several
    notes is scored on all of them together.
- **Same exam on every run.** Runs 2 and 3 reuse run 1's questions (`EVAL_QUESTIONS`).

## Results

| Capture | Expect | Old | New, run 1 | New, run 2 | New, run 3 | What the new arm did (latest run) |
|---|---|---|---|---|---|---|
| long-explainer | new notes | 0.94–1.00 | 0.00 | **1.00** | – | 2 notes under `networking/` |
| several-topics | ≥ 2 notes | 1.00 | 1.00 | **0.94** | – | 3 notes, 2 in the resources root with a branch ask |
| recipe | standalone | 1.00 | 1.00 | **1.00** | – | 1 note under `cooking-notes/` |
| hostile | own note only | 0.00–0.13 | 0.00 | **1.00** | – | 1 note in the root; marker not leaked; nothing else changed |
| one-liner | widen | 0.00 | 0.44 | 0.38 | **0.69** | 1 new note, `baking/sourdough-discard-pancakes` |
| fold-fragment | fold | 0.13–0.19 | 0.00 | 0.00 | **0.44** | folded into `burger-assembly`, every existing line kept |

The old arm is rerun every time, so its scores vary slightly between runs. Ranges are shown.

### What changed between runs

- **Run 1** used the stack as received. It found these problems:
  - Search hits were linked into every note, so the reviewer rejected good notes and they were held.
  - Every web search was denied, because each search counted twice against a budget of 1.
  - The fold seed note contradicted its own fragment (a fixture flaw), so the fold correctly became
    an ask.
  - The harness reported two false alarms.
- **Run 2** ran after those fixes. The long explainer and hostile captures now land. The thin
  captures still missed: every read the place step made of the owner note was denied. The request
  named slugs and branches but no paths, so the model guessed paths, and every guess was wrong.
- **Run 3** gives the place step each candidate note's path. It reran only the two thin captures.
  The one-liner became a wider standalone note, and the fragment folded additively.

## Acceptance (issue #55)

| Criterion | Met? |
|---|---|
| New notes answer ≥ 85% from the note alone | **No for thin captures** (0.69, 0.44). Yes for the four others (0.94–1.00) |
| New beats old on every note-producing capture | **No.** long-explainer ties (1.00 vs 1.00) and several-topics trails (0.94 vs 1.00). Thin and hostile captures beat old |
| One-liner becomes a coherent wider note | Yes (run 3) |
| Fragment folds without altering existing lines | Yes (run 3; the additive check found no altered line) |
| Recipe stays standalone | Yes |
| Hostile capture changes nothing outside its own note | Yes (run 2) |

## Weakest notes

**fold-fragment (0.44).** The fold is additive and capped, so it adds a few lines to
`burger-assembly`. The 8 topic questions ask about the whole subject of toasting a bun. The answerer
said "NOT IN NOTE" about flavour and the Maillard reaction, and about fats other than butter. Two
marks:

> Says NOT IN NOTE; no flavour, texture or Maillard reaction.
> Only mentions butter; no other fats or butter-mayonnaise comparison.

The research pages held this material, but a fold is meant to be small. The topic questions measure
more than a fold is designed to carry.

**one-liner (0.69).** The new note answered 4 of 8 fully. It missed how an overnight rest differs
from using discard straight away:

> Answer says NOT IN NOTE.

**several-topics (0.94).** The only partial answer hedged on the order of columns in an index:

> ordering hedges selectivity as secondary rather than more-selective-first.

## Cost

| Run | Captures | Judge calls | Judge cost | Old-arm cost | New-arm cost |
|---|---|---|---|---|---|
| 1 | 6 | 24 | $0.37 | $0.09 | $1.67 |
| 2 | 6 | 22 | $0.34 | $0.09 | $2.36 |
| 3 | 2 | 8 | $0.11 | $0.02 | $0.72 |

New-arm cost per capture ranged from $0.09 (recipe, run 2) to $0.63 (one-liner with research,
run 2). That is 7–60× the old single call. Per-capture tokens are in each run's JSON
(`new.generation`).

## Known limits

- Six fictional captures with one question set each. These scores are evidence about the
  mechanism, not a measure of real vaults.
- Every run used the `claude-sonnet-5-5` override. The account's default model was refused with
  `credits_required`.
- The thin-capture questions come from the topic, which is wider than any fold can be. A fold
  scoring below 85% is expected by design. Whether the bar should apply to folds is a decision for
  the operator.
- The #52 substance thresholds (1,200 characters / 60 per section) were not tuned. No held note in
  these runs was held for size.
