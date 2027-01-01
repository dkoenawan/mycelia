# Reference: `mycelia know migrate`

Moves a flat `30-resources/` onto the [note standard](note-format.md) (#54), and sets the [parent](note-format.md#parent) of existing notes (#116). The procedure is
the [how-to](../how-to/migrate-resources.md); this page is the rules.

```bash
npx mycelia know migrate plan
npx mycelia know migrate plan --parents
npx mycelia know migrate apply [--dry-run] [--only <slug>]
```

Both kinds of plan are the same file, `.state/know/migrate-plan.yaml` (gitignored), so making one replaces the
other. Apply a plan before you make the next.

- [plan](#plan)
- [plan --parents](#plan---parents)
- [The plan file](#the-plan-file)
- [apply](#apply)
- [apply: parents and area notes](#apply-parents-and-area-notes)

## plan

Reads every resource note (not hubs) and writes the plan file. One entry per note, in a fixed order, from rules over the notes, first match wins:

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
share a name with the area note. Its hub gets the area as its parent. A branch named for a project has no
`parent:` in the plan, and `apply` refuses the plan until you name an area. Rewrite, merge and split-from-the-note entries carry
`questions:`, the only text a model may send to a web search. With research off (the default) the
list is empty and no model call is made. They are proposed by one model call
that sees the note and has no tools, screened by code (email, address, URL with credentials, path,
the block list in `control/research.local.yaml`), and reused while the note's hash is unchanged,
so a second `plan` on an unchanged vault is byte-identical and makes no model call.

## plan --parents

Writes a plan with only parents (#116). There is one `set-parent` entry for each `type: resource` note and `type: hub` page
with no parent that can be used, and one step for each area note to tidy. A `type: feedback` note gets none.

- **One model call suggests the parents.** It has no tools. It sees names, folders, descriptions, scopes, the parents
  already set and the areas, never a note's text.
- **Code checks each suggestion** against the [parent rules](note-format.md#parent): the note exists, it may be a parent, there is no loop,
  and the note stays in its subject. What fails is asked for once more, with the reason.
- **Nothing is guessed.** A note that still has no parent that can be used is a `keep` entry, and the summary names it with the reason.
- A folder without a hub is named, because a hub that doesn't exist can't be a parent. Run `know hubs` first.
- **Planning again** keeps each parent in the plan, edited or not, while that note is unchanged, and asks the model only about the
  rest. An entry you set to `keep` stays `keep`. `unlink`, `to` and the area steps are worked out again.

## The plan file

```yaml
version: 2
entries:
  - slug: sourdough
    path: 30-resources/baking/sourdough.md
    sha256: <64 hex digits>
    action: set-parent
    why: "[[bread]]: sourdough is one kind of bread"
    parent: bread
    to: baking/bread
    unlink: [cooking]
    left_alone: ["More on [[cooking]] in the area note."]
areas:
  - slug: cooking
    path: 20-areas/cooking.md
    sha256: <64 hex digits>
    why: an area lists its subjects, and each note is reached through its parents
    link: [baking]
    unlink: [sourdough]
```

| Field | Meaning |
|---|---|
| `version` | 2. A version 1 plan is refused: run `plan` again |
| `sha256` | The note as it was planned. A hub's leaves out its generated list, so filing another note doesn't block it |
| `parent` | On `set-parent`: the broader note's name. On `rebuild`, `rewrite` and `split`: a new parent, otherwise the note keeps its own. On `retire` and `merge`: where the notes inside this one go. On a branch: what its hub sits under, required |
| `to` | On `set-parent`, only shown, when the note changes folder. `parent` decides, and a `to` that doesn't match it is refused |
| `unlink` | The plain link lines to take out: under `## Related` in a note, or in the resources list of an area note |
| `link` | An area's subject hubs to add to its resources list |
| `left_alone` | Every other mention found. For you to read: nothing changes them |

A hub can only have a `set-parent` or `keep` entry.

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
- **Parents.** A rebuild, rewrite, merge or split keeps the note's [parent](note-format.md#parent), or takes the one in the plan, and every
  note it makes gets it. The note isn't linked to its own area again. A new branch's hub gets the branch's `parent`, and its area
  gets a line for it.
- **Children.** When a note is retired, the notes inside it go to the entry's `parent`, else to its `redirect`, else to the retired note's own
  parent. When it is merged, they go to the entry's `parent`, else to the merged note's own parent, else to `merge_into`. A retire with
  children and nowhere to put them is refused. Any other link to a retired note still needs a `redirect`. An entry is rolled back when it would leave a note
  with a parent that can't be used, or outside its parent's folder. A note without a parent is never a
  reason to refuse.
- No links are written into other notes: a [shared principle](ingest-pipeline.md#shared-principles) the old note
  explains becomes its own explanation note, and one an existing note owns is only linked from the rewrite.
- Recorded in the ingest ledger as item `migrate:<slug>` with the plan's hash, its action and its parent; an
  entry already recorded with the same three is skipped, which is what makes a rerun
  safe. A note an earlier run only moved keeps its bytes, so a later rebuild or rewrite of it still
  runs (#81).
- A path is written once per entry: a redirect's link rewrite is folded into the hub or backlink
  write the entry already makes to that file (#82). A rollback checks each write against what the
  undos after it leave, so a journal that writes one file twice still rolls back (#83).

## apply: parents and area notes

`set-parent` entries run from the top of the tree down, whatever their order in the file, and then the area steps. Each is one transaction
with the same journal, check and rollback.

**An entry** writes the `parent` line, takes out the exact `unlink` lines, and changes no other byte of the note. A new `parent` line goes at
the end of the frontmatter. It also:

- moves the note to its parent's folder. The notes below it that are filed with it go along in the same transaction, and keep their bytes
- files an unfiled note. A wikilink it has to another subject is then a `cross-branch` finding in `know check`
- rebuilds the hub lists it affects
- keeps the earlier version in `40-archive/notes/<slug>-<date>.md`, byte for byte

**An area step** adds `- [[hub]]` for each subject hub whose parent is the area, and takes out the listed plain lines. It keeps the earlier
version in the same way.

**What goes.** A line goes only when it is exactly `- [[name]]`, with nothing nested under it, and only when the note's path reaches that
area by then. Otherwise it stays, and the result says so. A later `apply` of the same plan takes it out once the path reaches the area.

**Refused, nothing written:** the note or area changed since the plan, the parent can't be used, `to` doesn't match the parent, or
the parent is in another subject, because links on both sides would have to change.

An entry that is done is skipped, so a second `apply` changes nothing, and applying one entry first doesn't block the rest. A note put back
to its planned text counts as not done.

## Options and exit codes

`--dry-run` prints each entry's writes and each rewrite's questions, takes no lock, and calls no
model. For a parent it prints each line that comes and goes, each move and each entry that would be refused. `--only <slug>` applies one entry, or one area step. Exit codes: 0 done, 1 an entry held, blocked or failed, 2
usage, an invalid plan or the ingester can't start, 3 lock held, 4 stopped (model unavailable, or
a file edited after an interrupted run).

Origin: #54, #73, #116
