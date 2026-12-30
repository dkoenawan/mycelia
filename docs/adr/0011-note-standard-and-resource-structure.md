---
id: "011"
title: Resource notes follow one standard, in a one-parent folder structure with generated hubs
date: 2026-12-01
status: accepted
deciders: [operator]
---

> **Amended (#66, 2026-12-06):** vault reading goes through a reader call, notes are sized by
> topic rather than a token limit, a source's notes are drafted and checked as a set, and held
> work keeps its findings and draft. See [the amendment](#amendment-a-reader-call-and-notes-sized-by-topic-66)
> below; the 2,500-token limit in the outcome is withdrawn.

> **Amended (#73, 2026-12-14):** notes are
> [typed by Diátaxis](#amendment-atomic-notes-typed-by-diátaxis-73); the seven-section standard
> in the outcome is withdrawn.

> **Amended (#111, 2026-12-31):** "The parent is the folder" is replaced by a `parent` link in each
> note ([ADR-0012](0012-parent-in-each-note.md)). The folder levels and limits stay.

## Context

Resource notes are shallow, don't stand alone, overlap, and sit in one flat folder, so an
agent can only bulk-search them (#49). ADR-0006 has the ingester write a short summary with
a few takeaways into `30-resources/`, which suits capture but not a knowledge base. The
operator wants notes a reader can use without the source, one owner per topic, and a map an
agent can read within a budget.

## Decision Drivers

- A note should be complete by itself and own exactly one topic.
- Structure the code can verify, so a nightly agent can't quietly drift it.
- Few links between branches, so the graph stays readable and a read stays bounded.
- Nothing for the operator to maintain by hand that code can generate.

## Considered Options

| Option | Pros | Cons | Why rejected |
|---|---|---|---|
| A: flat folder, tags | No structure to keep | No owner per topic, no bounded read | Doesn't address the problem |
| B: wikilinks everywhere | Rich graph | Branches tangle, reads can't be bounded | Unbounded |
| C: deep tree | Precise | Moves and renames churn links | Costly to maintain |
| D: hubs written by hand | Readable | Drifts from the children | Violates the one rule |
| **E (chosen): one parent per note (the folder), wikilinks within an L1, `related:` slugs between L1s, generated hubs** | Verifiable, bounded, graph stays clustered | Needs a checker and a generator | — chosen |

## Decision Outcome

Chosen option: **E**.

- **Structure.** `30-resources/<L1 subject>/[<L2 topic>/]<note>.md`. The parent is the
  folder. No deeper than L2; an L2 holds at most 20 notes. A note may sit directly under an
  L1 until about three share a topic. A note that fits no branch is filed unfiled in the
  resources root, with an ask proposing a branch. New L1 or L2 folders are operator
  decisions.
- **Links.** Wikilinks inside one L1. Between L1s, `related:` frontmatter with plain slugs.
- **Note standard.** Frontmatter gains `scope` (required), `related` and `aliases`
  (optional) and a `hub` type. A resource note has the sections What it is, Why it matters,
  How it works, How to apply, Worked example, Limits and Sources, and is at most 2,500
  tokens. Format and the exact checks: [note-format.md](../reference/note-format.md).
- **Code.** `src/know/` reads the vault from disk on every call. `mycelia know check`
  reports violations and exits non-zero. `mycelia know hubs` regenerates only the text
  between markers in each hub, from the children's `description` lines. Scope and known gaps
  stay the operator's.
- **Overlap** is flagged by lexical similarity (Jaccard of word sets, threshold 0.5). It is a
  hint for the operator, not a verdict; no embeddings.

**Amends ADR-0006.** The ingester's note shape (a summary of at most 3,000 characters and 7
takeaways, saying only what the source says) is superseded for resource notes by this
standard. The ingester now writes this shape, into these paths (#52): [ingest-pipeline.md](../reference/ingest-pipeline.md).
ADR-0006's journal, rollback, ledger and gate are unchanged and still govern writes.

## Consequences

- **Now easier:** one owner per topic; a bounded map; overlap and gaps visible.
- **Now harder:** a note must be written to the full standard; filing needs a branch.
- **New constraints:** `know check` is the gate for resource notes; hubs are edited only
  outside their markers; `VaultIndex` ignores `node_modules`, so its files never take
  vault names.

## Amendment: a reader call, and notes sized by topic (#66)

Date: 2026-12-06. Folds in #65.

### Evidence

A real `know migrate apply` showed the 2,500-token limit discarding good work:

- A rebuilt note's body was 1,866 tokens. The `## Sources` list that code renders added 608 and the
  frontmatter 163, so the file was 2,639 tokens. The drafter can only shorten the body, so all three
  attempts failed the size check, the review never ran, and the entry was recorded as
  `review-failed`. Most entries of that run failed this way.
- A source with two topics: the main note passed on its third attempt and was frozen, still holding
  part of its sibling's topic. The sibling then failed the overlap check against it three times
  (similarity 0.65), and could never pass, because only the frozen note could change.
- A held migrate entry kept only its hold reason. The findings and the drafts were dropped, and no
  inbox ask was written.

The limit was a guess. It was sized so one `know open` (cap 2,500) returned a whole note and a
session (12,000 tokens, 5 opens) read about five. Its real job was to stop an agent's context
filling with vault text. A separate reader protects that context without limiting the knowledge.

### Decision

- **Vault reading is a reader call.** A pipeline call that needs vault knowledge doesn't get vault
  tools. Code first asks the reader: one provider call (stage `read`) in its own context whose only
  tools are `know map | find | near | open`, served in-process (`src/know/adapters/sdk-tools.ts`).
  It returns short answers, each citing the notes it relied on. Code caps each answer's length,
  checks that every cited slug is a note, and passes the answers to plan-driven calls as data.
  What is bounded is what comes back (the answer cap) and the reader's own spend (turns and a
  timeout), not note size and not each tool reply. A note whose exact text a call needs (the owner
  of a fold) is read by code and passed in. People and agents outside the pipeline use the same
  reader through `mycelia know ask "<question>"`. The session budget (12,000 tokens, 5 opens) and
  `--session` are withdrawn; `map`, `find` and `near` keep their result-count caps.
- **Tool access is a type.** A provider request carries one `Access`: `none`, `vault` (allowed
  only for the `read` stage) or `web` (allowed only for the `search` stage). A request with both
  can't be written, so the isolation rule of the ADR-0006 amendment ("no call has both vault tools
  and web tools") holds by construction; every provider also checks the stage table. Plan, place,
  draft, fold and review have no tools. Raw `Read`, `Glob` and `Grep` are offered to no call.
- **Notes are sized by topic.** A note is one topic, complete. `know check`, the draft gate and
  the fold have no token limit, and `know migrate plan` no longer proposes a split for length;
  several notes come from the plan step finding several topics. The 256 KB read limit
  (ADR-0006) stays as a guard against runaway files.
- **A source's notes are a set.** The plan gives each topic what it covers and what it leaves to
  the others. Every topic is drafted, each draft is gated and reviewed, then the set is checked
  together. An overlap between two of them is revised in the note it sits in (the one whose draft
  is closer to the other's planned topic), with the other's scope as its boundary. Nothing is
  accepted until the whole set passes, and the revision limit applies to the set.
- **Holds keep their work.** A set that still fails holds as `check-failed` when the code gate
  failed and `review-failed` when the review did. `know migrate apply` writes the same inbox ask a
  held capture gets, with the findings, keeps the last drafts beside it, and records the findings
  in the ledger. A held entry is skipped until its ask is deleted.

### Consequences

- **Now easier:** long, complete notes land; a two-topic source can't deadlock on its own first
  note; the operator sees why an entry was held and what was drafted.
- **Now harder:** one more model call per capture that has notes to read (the reader); no note
  length is enforced, so a runaway note is caught by review, not by a number.
- **Revisit** if reviews often report content the reader should have found (`missing-content`
  about notes the vault holds), or if the reader's cost per capture passes the draft's.

## Amendment: atomic notes typed by Diátaxis (#73)

Date: 2026-12-14.

### Evidence

One template for every note, topped up with added background, made notes that mixed all four
Diátaxis types and were mostly not the operator's words. A complete 15-line capture became a
95-line note with six "added background" entries. A 62-line note became 153 lines, really three
notes, and lost the operator's own context to a generic stand-in.

### Decision

- **A note is atomic and has one type**: tutorial, how-to, reference or explanation, each with its
  own required and optional sections and no others. `concept` is renamed explanation. The table is
  [note-format.md](../reference/note-format.md#types-and-their-sections); code holds it once
  (`KIND_SECTIONS` in `src/know/domain/model.ts`), read by `know check`, the draft schema and the
  renderer. The seven-section standard above is withdrawn.
- **The plan step picks the type**, because splitting by topic and by type is one decision. Two
  notes of different types on one subject are not an overlap.
- **Don't over-split.** Shared first principles make one explanation note; a second how-to exists
  only where the steps differ; a small variation is a line.
- **No added background.** The drafter and fold write only what the sources say, and keep their
  context. The substance floor (1,200 characters) is gone, since it forced padding. Research for
  thin captures (ADR-0006 amendment) is **off by default**; its isolation rules are unchanged
  when it is switched on.
- **No compatibility rules for old notes.** `know check` reports a note written before the types,
  and `know migrate` proposes its rewrite.

### Consequences

- **Now easier:** short notes in the operator's words; a reader opens the one type they need.
- **Now harder:** every note from the old standard is reported by `know check` until migrated; a
  thin capture makes a thin note; one subject may be several linked notes.
- **Revisit** if notes are split so finely that the operator merges them by hand, or if thin
  notes turn out to need the research that is now off.

## Amendment: one explanation note per first principle (#73)

Atomic how-tos lost the reasons behind their steps: the first run dropped a how-to's "why" along
with the padding. Decision, on the operator's request:

- A first principle a how-to rests on has one shared explanation note. The how-to declares it in
  `principles:`; links run both ways.
- Reuse comes first, then the capture, then light research. This is the one place research may
  add to a note for a capture that isn't thin, and only when research is on.
- With no material, the link stays open. `know check` accepts an unresolved link only when
  `principles:` declares it, so a mistyped link is still reported.

Cost: up to two more drafts and reviews per capture, and research calls for each new principle.
[Rules](../reference/ingest-pipeline.md#shared-principles).

## Revisit Conditions

- If the overlap check flags more than a third of pairs the operator judges distinct, or
  misses duplicates the operator finds by hand, move to a better similarity measure.
- If the 20-note L2 limit or the L2 depth limit forces the operator to restructure more than
  once a quarter.
