---
id: "011"
title: Resource notes follow one standard, in a one-parent folder structure with generated hubs
date: 2026-12-01
status: accepted
deciders: [operator]
---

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

## Revisit Conditions

- If the overlap check flags more than a third of pairs the operator judges distinct, or
  misses duplicates the operator finds by hand, move to a better similarity measure.
- If the 20-note L2 limit or the L2 depth limit forces the operator to restructure more than
  once a quarter.
