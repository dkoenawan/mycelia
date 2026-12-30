# Reference: `mycelia know migrate`

Moves a flat `30-resources/` onto the [note standard](note-format.md) (#54). The procedure is
the [how-to](../how-to/migrate-resources.md); this page is the rules.

```bash
npx mycelia know migrate plan
npx mycelia know migrate apply [--dry-run] [--only <slug>]
```

## plan

Reads every resource note (not hubs) and writes one file, `.state/know/migrate-plan.yaml`
(gitignored). One entry per note, in a fixed order, from rules over the notes, first match wins:

1. `type: feedback`: `move` into its branch if it has none, else `keep`. Never a model action.
2. Its text overlaps an earlier note (`know check`'s overlap rule): `merge` into that note.
3. It fails the content rules (frontmatter, scope, sections; a note with no `kind` or `kind: concept` fails here): `rebuild` if its
   `Sources` link to an archived capture under `40-archive/capture/`, `retire` if it has fewer than
   15 words, no capture and nothing links to it, else `rewrite`.
4. Otherwise `move` if it is unfiled and names an area or project, else `keep`.

Length is never a rule: `plan` doesn't propose `split` (#66). A rebuild or rewrite still makes
several notes when the pipeline's plan step finds several topics in the source; set `split` by
hand to require that.

A new branch for an area is `<area>-notes`, because a hub is named for its folder and must not
share a name with the area note. Rewrite, merge and split-from-the-note entries carry
`questions:`, the only text a model may send to a web search. With research off (the default) the
list is empty and no model call is made. They are proposed by one model call
that sees the note and has no tools, screened by code (email, address, URL with credentials, path,
the block list in `control/research.local.yaml`), and reused while the note's hash is unchanged,
so a second `plan` on an unchanged vault is byte-identical and makes no model call.

## apply

Takes the ingester's lock and journal (`.state/ingest-inbox/`), so it refuses (exit 3) while a
capture run holds the lock, and a run cut off at any point is rolled back by the next `apply` or
ingester run. Each entry is one transaction:

- Refused, nothing written: the note's hash differs from the plan, the entry is a model action on a
  `type: feedback` note, a `retire` has inbound links and no `redirect`, or a new branch's hub
  would share a note's name.
- Rebuild, rewrite, merge and split run the #52/#53 pipeline with these changes: the first note
  keeps the old name (links keep resolving), the branch is the plan's, the pipeline may not fold
  into another note (that fails the entry and says which note owns the topic), and research may
  send only the entry's `questions:`.
- Held, the note untouched: the pipeline couldn't make notes that pass (code gate or review, after
  two revisions of the set). The entry writes the ask a held capture gets,
  `00-inbox/<date>-migrate-<slug>.md`, with the last findings and the last draft of each note
  that didn't pass, and its ledger record (`outcome: held`) carries the findings. A rerun the same
  day rewrites that ask. When the entry later lands, its asks move to `40-archive/capture/`.
- The old version goes to `40-archive/notes/<slug>-<date>.md` (`-2`, `-3` if taken), byte for byte.
- Checked before commit, rolled back on any failure: every planned write landed as planned, no link
  that resolved before is broken (wikilinks, `related:` and `parent`), and the new notes pass `know check`.
- **Parents.** A note's [parent](note-format.md#parent) counts as a link to it: retiring the parent needs a
  `redirect`, which then becomes its children's parent. An entry is rolled back when it would leave a note
  with a parent that can't be used, or outside its parent's folder. A note without a parent is never a
  reason to refuse. Setting parents through a plan, and keeping the parent of a note that is rebuilt,
  rewritten, merged into or split, are not built yet ([#116](https://github.com/dkoenawan/mycelia/issues/116)): the new note has none, and the old
  version in the archive still shows it.
- No links are written into other notes: a [shared principle](ingest-pipeline.md#shared-principles) the old note
  explains becomes its own explanation note, and one an existing note owns is only linked from the rewrite.
- Recorded in the ingest ledger as item `migrate:<slug>` with the plan's hash and its action; an
  entry already recorded with the same hash and action is skipped, which is what makes a rerun
  safe. A note an earlier run only moved keeps its bytes, so a later rebuild or rewrite of it still
  runs (#81).
- A path is written once per entry: a redirect's link rewrite is folded into the hub or backlink
  write the entry already makes to that file (#82). A rollback checks each write against what the
  undos after it leave, so a journal that writes one file twice still rolls back (#83).

`--dry-run` prints each entry's writes and each rewrite's questions, takes no lock, and calls no
model. `--only <slug>` applies one entry. Exit codes: 0 done, 1 an entry held, blocked or failed, 2
usage, an invalid plan or the ingester can't start, 3 lock held, 4 stopped (model unavailable, or
a file edited after an interrupted run).

Origin: #54, #73
