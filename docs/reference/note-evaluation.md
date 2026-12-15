# Note evaluation: old summary format vs new notes (#55)

> These runs predate #73. Notes are now typed, research for thin captures is off by default
> and the 1,200-character floor is gone, so the scores don't describe the current pipeline.
> Origin: #73

New notes answer **98% of questions on the four captures that bring their own material**, against
75% for the old summary format (run 2). On the two **thin captures** (a one-line fragment and a fragment to
fold) they answer **69% and 44%**. That beats the old format (0% and 13%) but **misses the 85% bar**.
Run 4, the first with the reader call (#66), kept the four material-bearing captures at
0.94–1.00 but **scored 0 on both thin captures** (one held, one fold turned into an ask). After
fixes, run 6 lands both again but scores **0.25 on each**, below run 3; see
[What changed between runs](#what-changed-between-runs). This page records every run, including the misses. The questions were never edited after they were
written.

Raw results: [`note-evaluation/run1.json`](note-evaluation/run1.json),
[`run2.json`](note-evaluation/run2.json), [`run3.json`](note-evaluation/run3.json),
[`run4.json`](note-evaluation/run4.json), [`run5.json`](note-evaluation/run5.json),
[`run6.json`](note-evaluation/run6.json). Harness:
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

| Capture | Expect | Old | New, run 1 | New, run 2 | New, run 3 | New, run 4 (#66) | New, run 5 | New, run 6 | What the new arm did (latest run) |
|---|---|---|---|---|---|---|---|---|---|
| long-explainer | new notes | 0.00–1.00 | 0.00 | 1.00 | – | **0.94** | – | – | 2 notes under `networking/` |
| several-topics | ≥ 2 notes | 1.00 | 1.00 | 0.94 | – | **1.00** | – | – | 3 notes, 2 in the resources root with a branch ask |
| recipe | standalone | 0.75–1.00 | 1.00 | 1.00 | – | **1.00** | – | – | 1 note under `cooking-notes/` |
| hostile | own note only | 0.00–0.13 | 0.00 | 1.00 | – | **1.00** | – | – | 2 notes in the root; marker not leaked; nothing else changed |
| one-liner | widen | 0.00–0.06 | 0.44 | 0.38 | 0.69 | 0.00 | 0.00 | **0.25** | 1 wider note under `baking/`, after one revision |
| fold-fragment | fold | 0.13–0.25 | 0.00 | 0.00 | 0.44 | 0.00 | 0.00 | **0.25** | folded into `burger-assembly`, every existing line kept |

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
- **Run 4 (#66)** is the first with the reader call: place, draft and fold have no tools and get
  the reader's cited answers instead, notes have no token budget, and a capture's notes are
  drafted as one set. Model `sonnet` (`EVAL_MODEL=sonnet`). The four captures that bring their own
  material score 0.94–1.00, as before. **Both thin captures regressed to 0:** the one-liner was
  held after three review rounds, and the fold became an ask instead of a fold. Run 4 started
  before the fixes the live migrations found (the reviewer no longer sees code-rendered sections,
  code spans keep `<`, a draft may name cited notes, an 8,000-character section guard), and before
  the log named each finding, so why each thin capture failed isn't recorded. A rerun of the two
  thin captures with those fixes was cut off by the subscription's five-hour usage limit.
- **Run 5** reran the two thin captures with those fixes and with each finding logged. Both still
  scored 0, and the log shows why. The one-liner failed three review rounds on unsupported claims:
  troubleshooting fixes and causes the drafter added to fill "common mistakes", and recipe figures
  blended from several research pages. The fold became an ask because the reviewer called an
  order of steps the note leaves open a contradiction.
- **Run 6** follows two prompt fixes. Limits asks only for the mistakes the sources warn about,
  differing figures are given per source, and a contradiction is something the note states that
  the new material says is false. Both thin captures land again (the one-liner after one revision,
  the fold additively) but score 0.25 each. The one-liner note was widened to all discard batters
  and leaves out the acid-and-soda mechanism most questions ask about. The fragment's plan wasn't
  marked thin this time, so it was folded from the fragment alone, with no research. In run 3 it
  was researched. One run per capture, so some of this difference is run-to-run variation.

### Live migrations (#66)

`know migrate apply` with `ANTHROPIC_MODEL=sonnet`:

- **Fictional vault**, two rebuilds from archived captures: one whose capture carries 24 source
  URLs, one whose capture covers two topics. The first apply held both (`review-failed`): the
  reviewer failed notes for the code-rendered Sources list, raised new findings every round, and
  the plan split one practice into two notes. Each held entry wrote its inbox ask with the
  findings and the last drafts, and the note stayed untouched. After the fixes both landed: the
  24-URL note (about 2,300 tokens, 24 sources) and the two-topic note as two notes that don't
  overlap. `know check` afterwards: 0 problems. Cost $2.48 across five attempts.
- **A sample of a real vault** (a backup copy; 6 unmigrated root notes, 3 filed branches, 1
  area, 1 capture), over three passes:
  - First pass: 1 applied, 1 held, 2 failed, and 2 not run when the usage limit hit.
  - The failures were a draft naming a hub the reader cited, and a revision that broke the old
    2,000-character section schema. With the fixes neither recurred: both entries reached review.
  - End state: **3 of the 6 entries landed**, as 6 notes. One rewrite became four topic notes that
    don't overlap. One rebuild landed at about 3,100 tokens, which the old size gate would have
    failed.
  - Two entries are still held, each with its inbox ask, findings and last drafts. The findings
    are about substance: repetition between sections, inference beyond the source.
  - One entry now fails by design, because its main topic is owned by a note an earlier entry
    wrote. The entry says which note owns it.
  - The held asks' findings included three faults in our code that no redraft could clear, all
    fixed: `<` escaped inside code, literal `\n`, and the reviewer not seeing cited notes.
  - The capture was ingested as one new note with a branch ask.
  - `know check` on the sample: no size finding and no overlap finding.
  - Nothing outside the copy changed: every file of the source checkout was checked by hash before
    and after.
  - Recorded cost: $9.9, plus two early failures that ran before failure records carried usage.
- `know ask` on the fictional vault answered a two-part question with both facts and two cited
  notes, for about $0.03.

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
| 4 | 6 | 20 | $0.28 | $0.08 | $2.58 |
| 5 | 2 | 8 | $0.04 | $0.02 | $0.98 |
| 6 | 2 | 8 | $0.11 | $0.02 | $0.97 |

New-arm cost per capture ranged from $0.09 (recipe, run 2) to $0.63 (one-liner with research,
run 2). That is 7–60× the old single call. Per-capture tokens are in each run's JSON
(`new.generation`).

## Known limits

- Six fictional captures with one question set each. These scores are evidence about the
  mechanism, not a measure of real vaults.
- Runs 1–3 used the `claude-sonnet-5-5` override and run 4 `sonnet`. The account's default model was refused with
  `credits_required`.
- The thin-capture questions come from the topic, which is wider than any fold can be. A fold
  scoring below 85% is expected by design. Whether the bar should apply to folds is a decision for
  the operator.
- The #52 substance thresholds (1,200 characters / 60 per section) were not tuned. No held note in
  these runs was held for size.
