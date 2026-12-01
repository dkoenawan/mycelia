# Reference: the ingest pipeline

How one capture becomes complete notes (#52, part of #49). The decision to write to the note
standard is [ADR-0011](../adr/0011-note-standard-and-resource-structure.md). The injection
layers, journal, rollback and ledger are unchanged from
[ADR-0006](../adr/0006-inbox-capture-ingestion.md). The note format is
[note-format.md](note-format.md).

## Steps

Each model step is a separate call through the provider seam, and each answer is validated in
code before it is used (`src/ingest/stages.ts`). The orchestration is `src/ingest/notes.ts`.

| # | Step | Who | Sees | Output |
|---|---|---|---|---|
| 1 | **Plan** | model, no tools | the capture and fetched pages only | One to five topics, each with a title, a scope and the questions a coherent note must answer. Says whether the material is too thin |
| 2 | **Overlap** | code | the vault index | For each topic, the closest existing notes (the `know find` ranking) |
| 3 | **Place** | model, read-only vault tools | the vault, the branch list, the closest notes | Per topic: new or already owned, a kind, an existing branch (or none), up to three areas or projects, up to five neighbouring notes |
| 4 | **Draft** | model, read-only vault tools | the capture, the neighbours' scopes, the branch | A full note: description, scope, six sections, aliases, and every claim added beyond the source |
| 5 | **Gate** | code | the rendered note | `know check` on the note, plus a substance floor |
| 6 | **Review** | model, **no tools**, a separate call | the source, the draft, neighbours' scopes | Findings against the standard: unsupported claims, missing content, reliance on the source, overlap |
| 7 | **Revise** | model | the draft and its findings | A new full draft. At most twice |

Steps 4 to 7 run per note. The plan sees no vault because its questions will reach the web when
research lands (#53). Placement and drafting see the vault and never the web.

## Rules the code enforces

- **One topic, one note, at most five per capture.** A sixth topic fails the plan.
- **Already owned.** If a topic's owner exists, no second note is written. The capture is still
  ingested and archived, and one ask holds the proposed addition
  (`00-inbox/<date>-ask-overlap-<owner>.md`, section "Proposed addition"). #53 turns that into a
  fold. The owner is never edited.
- **Never a lite note.** The gate fails a note whose sections hold fewer than 1,200 characters
  in all, or any section under 60. After the first draft and two revisions still failing, the
  capture is held with an ask carrying the last findings (`ingest_reason: review-failed`).
  `know check` problems count as findings.
- **Too thin.** If the plan says the material can't carry a coherent note, the pipeline calls the
  research port (`src/ingest/research.ts`). Until #53 there is no real one, so the capture is held
  with an ask listing the questions (`ingest_reason: thin`). A fake port exists for tests.
- **Placement.** The model picks an existing L1 or L2 branch that has a hub with its markers;
  code validates it. It never creates a folder. Nothing suitable: the note is filed unfiled in
  `30-resources/` and one ask proposes a branch (`00-inbox/<date>-ask-branch-<slug>.md`).
- **Links.** Code decides. A neighbour in the same L1 branch is a wikilink (in `## Related` and
  in `scope:`); one in another branch, or any neighbour of an unfiled note, is a plain slug in
  `related:`. Model text can't add a live wikilink, heading or URL (the sanitiser).
- **Areas and projects** are linked as before, but a capture with none is still written when it
  has a place in the resource tree.
- **Traceable.** Claims the source doesn't carry are listed by the draft as background and
  rendered in `## Sources` as "Added background, not from the source".
- **Hubs.** `know hubs` runs for the touched branch in the same transaction: only the generated
  list between the markers changes.
- **Kinds.** The model picks `concept`, `how-to` or `reference`. The kind decides which sections
  may be dropped (note-format.md, Kinds).

## One transaction

All notes of one capture, their hubs, the area and project back-links, any side asks and the
archive move are one journalled transaction. The post-apply check runs `know check` over the
vault and fails the item on any problem in a path it wrote (the expected `unfiled` finding of a
deliberately unfiled note is allowed), then re-checks sources, links, exact back-link diffs and
the write set. Any failure rolls every file back together.

## Containment (ADR-0006, kept)

Canary and block nonces per call; untrusted blocks with defanged markers; validators reject
nonces and canaries in text; the sanitiser renders model text inert; no egress from the agent;
write-set check; hash-guarded rollback. The review call gets the same treatment, and has no tools.
The place and draft calls keep the `Read`, `Glob` and `Grep` policy of ADR-0006: the know reader
tools (#51's spike) were not swapped in, because that needs the provider's init-message guard
and hook changed and a live run was not possible here.

## Limits and ledger

- At most 10 items per run, and no new item after 40 minutes, as before.
- Per call: plan 3 turns / 5 min, place 20 / 10 min, draft 20 / 15 min, review 3 / 10 min
  (`STAGE_LIMITS`).
- Each item's ledger record carries `usage` summed over every call (tokens, cost, `calls`),
  `stageCalls`, `resources` (every note), and `asksRaised`.

Origin: #52
