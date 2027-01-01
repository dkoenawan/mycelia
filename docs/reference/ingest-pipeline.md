# Reference: the ingest pipeline

How one capture becomes a draft of complete notes, and how an approved draft is filed (#52, #53, #96).
The commands and states around it are in [capture](capture.md). The decision to write to the note
standard is [ADR-0011](../adr/0011-note-standard-and-resource-structure.md). The injection
layers, journal, rollback and ledger are unchanged from
[ADR-0006](../adr/0006-inbox-capture-ingestion.md). The note format is
[note-format.md](note-format.md).

## Steps

Each model step is a separate call through the provider seam, and each answer is validated in
code before it is used (`src/notes/application/stages.ts`). The orchestration is `src/notes/application/compose.ts`.

| # | Step | Who | Sees | Output |
|---|---|---|---|---|
| 1 | **Plan** | model, no tools | the capture and fetched pages only | One to five notes, each one topic of one **type** (tutorial, how-to, reference, explanation), with a title, a scope and the questions it answers. Says whether the material is thin |
| 2 | **Research** (thin only, **off by default**) | code, with a **search** call that has only web search | screened questions, nothing else | Page URLs; the guarded fetcher reads them |
| 3 | **Overlap** | code | the vault index | For each topic, the closest existing notes (the `know find` ranking) |
| 3b | **Read** | model, only the know reader's tools, its own context | the vault, one question per topic | A cited answer of at most 1,200 characters per topic: what the vault says, and which notes own the topic and its neighbours ([know-reader](know-reader.md)) |
| 4 | **Place** | model, **no tools** | the reader's answers, the hubs and their paths, the closest notes | Per topic: **standalone, fold or widen** with a one-line reason, a [parent](#placement) (or none), any new subject page, up to three areas or projects, up to five neighbouring notes |
| 4b | **Principles** | code, research, draft, review | per principle the how-tos rest on | Explanation reused, written, or left as an open link ([below](#shared-principles)) |
| 5a | **Draft** (standalone, widen) | model, **no tools** | the capture, the reader's answer on its topic, the neighbours' and siblings' scopes, the path above it, research pages | A note of its type: description, scope, that type's sections only, aliases |
| 5b | **Fold** (fold) | model, **no tools** | the owner note whole (read by code), the capture, research pages | The owner's whole body with the new lines added, contradictions, a scope and `related` |
| 6 | **Gate** | code | the rendered note, or the folded note | `know check`, which holds each note to its type's sections (for a fold, only what it adds); the additive check for folds. No length floor. Parents are checked at step 4 and again when the draft is filed |
| 7 | **Review** | model, **no tools**, a separate call | the source, the draft or the added lines, neighbours' scopes | Findings against the standard: unsupported claims, missing content, mixed types, reliance on the source, overlap, contradiction, scope |
| 8 | **Revise** | model | the draft and its findings | A new full draft or body. At most twice |

A capture's new notes are drafted and checked **as one set** (#66): each draft is gated on its own
against the vault, then the set is checked together. When two siblings overlap (`know check`'s
overlap rule, which never pairs two different types), the broader one is revised with the other's scope as its boundary, and both if the
same pair overlaps again. A note that passed review stays passed unless the set check reopens it.
Nothing is accepted until every note of the set passes, and the two revisions are the set's.
Folds run per owner after the set.

Only the read stage sees the vault, and only through the know tools; only the search stage sees
the web (ADR-0006 amendment, ADR-0011 amendment). Each call's access is one value checked against
a stage table, so no call can have both. Every other call has no tools.

## Shared principles

The plan step names up to two first principles the capture's how-tos or tutorials rest on, apart
from its topics. Each gets one explanation note, handled before the how-tos are drafted so they
leave the reasons to it (#73).

1. **Reuse first.** The reader is asked which explanation covers it, and place may name that
   note, or an open link another note already declares. Code also reuses an explanation whose
   slug is the principle's name. Only what the capture newly says is folded in, by the fold rules.
2. **Otherwise write it**, from the capture, then from research when research is on (thin or
   not; one topic's limits). A capture that says nothing about it, with no pages, gets no note.
3. **Otherwise an open link.** The how-to still declares and links the slug. A later capture that
   writes the note lists every how-to that waited for it; a how-to in another L1 branch has its
   open `[[slug]]` moved to `related:`.

The explanation is drafted, gated and reviewed on its own, so it never holds or fails the capture.
If it doesn't pass, the link stays open, and when the capture had something to say a
`principle` ask carries the findings. Links are written by code (`src/notes/domain/principles.ts`). An
existing note that only gains a link is not archived; the post-apply check verifies its exact text.
Research pages for a principle are listed only on its explanation. The ledger records each
principle's `outcome` and the `linked` notes. A migration writes no links into other notes: a
principle the old note explains becomes its own explanation note.

## Rules the code enforces

- **One topic, one note, at most five per capture.** A sixth topic fails the plan.
- **Fragment or thing (#53).** Before drafting, place decides one and records why (the ledger's
  `scopes`). **Standalone**: complete and specific in itself (a recipe, a named tool, a procedure
  with a clear end), its own note. **Fold**: a fragment of a topic a note owns, added to that
  note. **Widen**: a fragment whose topic has no note, a note on the broader concept with the
  fragment as part of it, one level up only ("toasting a bun" becomes "toasting and finishing
  bread", never "cooking"). The widened title may not be an existing note's; code refuses it, and
  the reviewer fails a note that is wider than one level or drops the fragment.
- **A fold stays within one type (#73).** A `fold` into a note of another type is turned by code
  into its own note beside that one, linked to it.
- **A fold is additive.** The model returns the owner's body; **code builds the frontmatter**
  (only `updated`, `scope` and `related` change), checks that every existing line survives
  unchanged and in order (blank lines aside), sanitises each added line (no links, HTML or
  headings it owns), and appends the capture to `## Sources`. The earlier version is kept as
  `40-archive/notes/<slug>-<date>.md`, renamed so the vault keeps unique names. The post-apply
  check re-verifies exact text, additivity and the archived copy. A fold is never made into a
  `type: feedback` note, and one capture folds into a given note once.
- **Folds that become an ask** (the capture is still ingested and archived, the owner untouched):
  a **contradiction** (from the fold call or the reviewer), a feedback owner, a second fold into the same owner, or a fold that failed
  the check or review after two revisions (**overlap**). Each is
  `00-inbox/<date>-ask-<kind>-<owner>.md` and holds what to decide.
- **A note says what its capture says (#73).** The drafter and fold add no background, inferred
  step or invented example, and keep the capture's own context. A short capture makes a short
  note: there is no length floor and no token budget. After the first draft and two revisions
  still failing, the capture is held with an ask carrying the last findings and the last draft of
  each note that didn't pass, and the ledger record carries the findings. The reason is
  `check-failed` when only the code gate failed (`know check`, a sibling overlap) and
  `review-failed` when a review did.
- **Atomic, without over-splitting.** Material that mixes types makes one note per type, where
  each can be looked up on its own. A small variation is a line in one note
  ([note-format.md](note-format.md#atomic-notes)).
- **Research is off by default (#73).** With `enabled: true` in the config, a capture the plan
  marks thin is researched (as is a new [principle explanation](#shared-principles)): code
  researches it (`src/notes/adapters/research.ts`), per topic:
  1. Each question is **screened** first. One with an email address, an IP address, a URL with
     credentials, a filesystem path or a term of the block list is dropped and logged by reason
     (never the text), and costs no search.
  2. At most **3 searches**. Each is its own call with web search and no vault, given one
     question; it returns up to five URLs, validated as http(s) without credentials.
  3. At most **4 pages**, read by the guarded fetcher (GET only, private addresses refused), not
     by the model. **One round**, no follow-up searches, and a **180 s** limit per topic.
  4. Pages are untrusted data, wrapped and defanged like the capture. The draft cites them in
     `## Sources`. Anything contested needs two reliable sources, and disagreement between
     sources is stated (draft and review prompts).
  Limits and the block list are in `control/research.local.yaml`
  ([example](../../control/research.example.yaml)); absent means the defaults, with
  research off.
- **Thin, with no research pages** (the default). The note is written from the capture alone and
  is short. The capture is **held** (`ingest_reason: thin`, listing the plan's questions) only
  when even that note fails review after two revisions.
- **Placement.** The model names a parent, and code works out the folder ([below](#placement)).
- **Links.** Code decides. A neighbour in the same L1 branch is a wikilink (in `## Related` and
  in `scope:`); one in another branch, or any neighbour of an unfiled note, is a plain slug in
  `related:`. Model text can't add a live wikilink, heading or URL (the sanitiser).
- **Areas and projects** are linked both ways, apart from the area the note's own path starts at.
  A capture that names none is still written.
- **Traceable.** `## Sources` lists the capture and any research pages the note was written
  from.
- **Hubs.** `know hubs` runs for the touched folder in the same transaction: only the generated
  list between the markers changes. A new subject page is written with its list.
- **Types.** The plan step picks each note's `kind`. The draft schema holds only that type's
  sections, so another type's section can't be written
  ([note-format.md](note-format.md#types-and-their-sections)).

## Placement

The model names one parent for each new note: a hub or note that exists, another topic of the same
capture, or a new subject page under an area. Code resolves those names, checks them with the tree
(`src/notes/application/place.ts`, `src/notes/domain/tree.ts`) and derives the folder and the path.
It never guesses a parent.

| The answer | What code does |
|---|---|
| A parent that doesn't exist, isn't allowed, or makes a loop. A page with a taken name, or not under an area | Asks once more with the problems listed. Still wrong: the capture fails, and counts as a failed try |
| A parent under another area than the capture names, or none although it names one | Asks once more. Then keeps the answer, for the operator to see |
| No parent, with no area named | Files the note in `30-resources/` with one ask (`00-inbox/<date>-ask-branch-<slug>.md`) |
| A new page that no note sits under | Leaves it out |

- A parent must be in a folder at most two levels deep, and a hub needs the markers of its list.
- A [shared explanation](#shared-principles) goes under the page the model names, otherwise under the
  first hub above the how-to. Never under the how-to. With no such hub it is unfiled, with an ask.
- A note that a capture is folded into keeps its parent.
- The draft keeps each note's parent, its path as shown, and what it says apart from its place. So
  [another parent](capture.md#change-a-parent) is worked out without the model (`src/notes/application/reparent.ts`).

## The pause for review

The pipeline stops with every change of one capture worked out and checked, and keeps it as a draft
(`src/capture/adapters/drafts.ts`). No note is touched. A run writes only its draft, the ledger, its block in the
day's note, the list of drafts in `00-inbox/` and, when a capture is held, its ask. When the operator approves that draft, it is filed as one transaction:

- The draft holds the new notes and the new text of any note it folds into, with what that
  note said when it was drafted. If the capture or such a note changed, a new note's name is taken, a new note's path
  is no longer the one shown, or a folder, area or project is gone, the draft is removed, the ledger records `stale`, and the next run drafts the capture again.
- Hubs, back-links and side asks are worked out when the draft is filed, so filing one draft doesn't
  make the others out of date.
- A dropped capture goes to the archive and the ledger records `dropped`.

## One transaction

When a draft is filed, all notes of one capture, any new subject page with its folder, their hubs, the area and project back-links, any side asks and the
archive move are one journalled transaction. The post-apply check runs `know check` over the
vault and fails the item on any problem in a path it wrote (the expected `unfiled` finding of a
deliberately unfiled note is allowed). It also fails on any new `parent`, `folder` or `no-parent` problem, apart from
`no-parent` on an unfiled note with an ask. `no-area`, and problems the notes had before, never fail it. It then re-checks sources, links, exact back-link diffs and
the write set. Any failure rolls every file back together, and takes a new folder away again.

## Containment (ADR-0006, kept)

Canary and block nonces per call; untrusted blocks with defanged markers; validators reject
nonces and canaries in text; the sanitiser renders model text inert; no egress from the agent;
write-set check; hash-guarded rollback. No call has Read, Glob or Grep (#66): the reader call's
tools are the in-process know server's, which only serve notes inside the vault's resources,
areas and projects (hidden, excluded and symlinked paths never appear), and the provider stops a
call whose init message offers any other tool or MCP server.

## Limits and ledger

- At most 10 items are drafted per run, and no new item after 40 minutes, as before.
- Outcomes in the ledger: `drafted` (with the draft's code), `ingested` (filed), `stale`, `dropped`,
  `held`, `failed` and `recovered` (an interrupted run was undone).
- Per call: plan 3 turns / 5 min, search 4 / 90 s, read 30 / 10 min, place 20 / 10 min, fold 20 / 15 min, draft
  20 / 15 min, review 3 / 10 min (`STAGE_LIMITS`).
- A capture's ledger records carry, on `drafted`, what drafting took, and on `ingested`, what was
  filed: `usage` summed over every call, search calls included
  (tokens, cost, `calls`), `stageCalls`, `resources` (every note), `pages` (new subject pages), `asksRaised`, `scopes` (the
  decision and reason per topic), `folds` and `foldArchives`, and `research`: `searches`, `pages`,
  `pagesFailed`, `queriesDropped` with `droppedReasons`, `rounds` (always 1) and `timedOut`.

## Migration (#54)

`mycelia know migrate apply` runs this pipeline on notes that already exist, in the same lock,
journal and ledger (items are `migrate:<slug>`): see [know-migrate](know-migrate.md). The pipeline
differs only by `ComposeInput.migrate`: the plan's branch is used and the first note keeps the old
name, a `fold` decision fails the entry, and `removed` notes are left out of the index and of the
reader's view so a note isn't judged against its own earlier version. After a rollback at session start the vault index is
rebuilt, because it was built before the rollback undid files.

## Model choice

Every call goes through `ClaudeCodeProvider`, which passes `options.model` to the SDK. The model
is `resolveModel`: the constructor's `model` option, then `ANTHROPIC_MODEL`, then `sonnet`
(`DEFAULT_MODEL`); a blank value counts as unset. The SDK's own default can need usage credits the
plan lacks, so the ingester never falls back to it. A `credits_required` refusal says to set
`ANTHROPIC_MODEL` to a model the plan covers.

## What isn't verified

The web-search route is the Claude Code provider's `WebSearch` tool, offered alone to the search
call (`WEB_TOOLS` in `src/notes/adapters/claude-code.ts`) and capped at one search per call by the
tool-policy hook. It has **not** been run against a live model: this was built unattended with no
model access, so tests use the fake provider. If the search call can't run (the tool is missing or
refused), it fails as an item error, research returns nothing, and the note is written from the
capture alone. The guard that no call has both tool sets is a
code check, not a provider setting, so it holds either way.

Origin: #52, #53, #54, #61, #73
