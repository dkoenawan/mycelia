# How-to: migrate a flat vault to the note standard

Goal: move the notes in `30-resources/` onto the [note standard](../reference/note-format.md) and
the branch structure, rebuilding the shallow ones. You run it yourself, on your own vault, and
you decide every entry before anything is written. Commands run from the root of the checkout.
The reference for the plan file and the rules is [know-migrate](../reference/know-migrate.md).

Before you start: you need a model that is signed in (the same one the ingester uses) and about
an hour for a vault of a few dozen notes. The vault folders are gitignored and `apply` never runs
git, so git is no backup; copy the vault folders somewhere first if you want one.
`40-archive/notes/` also keeps the earlier version of every note `apply` changes.

- [1. Update the checkout](#1-update-the-checkout)
- [2. Pause the capture jobs](#2-pause-the-capture-jobs)
- [3. Plan](#3-plan)
- [4. Edit the plan](#4-edit-the-plan)
- [5. Dry-run](#5-dry-run)
- [6. Apply one entry, and look](#6-apply-one-entry-and-look)
- [7. Apply the rest](#7-apply-the-rest)
- [8. Rebuild the hubs and check](#8-rebuild-the-hubs-and-check)
- [9. Resume the capture jobs](#9-resume-the-capture-jobs)

Notes already on the standard, and only the parents missing? Go to [set parents on existing notes](#set-parents-on-existing-notes).

## 1. Update the checkout

```bash
git checkout main && git pull --ff-only
npm ci
```

Good: both exit 0, and `npx mycelia know` lists `migrate plan` and `migrate apply`.
If not: a failed pull means local commits on `main`. Don't migrate from a checkout that has
diverged; sort that out first.

## 2. Pause the capture jobs

`apply` takes the ingester's lock, so it refuses to start while a capture run is in progress.
It can't stop a run from starting between your steps, so pause the schedules: find every job in
`control/estate.local.yaml` that runs `capture draft` or `ingest-inbox`
(the Notion pull only saves captures, so it can stay), then `crontab -e` and put a `#` in front of each of their lines. Note the lines
you changed, you put them back in step 9.

Good: `crontab -l` shows those lines commented out. If a run is in progress, wait for it to end.

## 3. Plan

```bash
npx mycelia know migrate plan
```

Good: it prints a count per action and `wrote .state/know/migrate-plan.yaml`. It writes nothing
else. With research switched on (it is off by default) it asks the model, for a rewrite, for research questions, from the note's own text, with no
web and no vault tools; they are written into the plan. Run it again and the plan is identical,
with no model call, because questions are reused while a note's hash is unchanged.

If not:
- `the model is unavailable`: nothing was written. If it mentions `credits_required`, your
  model needs usage credits (the ingester defaults to `sonnet`): put
  `ANTHROPIC_MODEL=<a model your plan covers>` in front of the command here and in steps 6 and 7. If it says you aren't logged in, sign in (`claude`).
  Otherwise it is a usage limit: wait for it to reset. Then run the command again.
- A note you expected is missing: only notes under `30-resources/` that aren't hubs are planned.

## 4. Edit the plan

Open `.state/know/migrate-plan.yaml`. Each entry has an `action` and a `why`:

| Action | What apply does | Model? |
|---|---|---|
| `rebuild` | Writes the note again from its archived capture (`capture:`), keeping its name. | yes |
| `rewrite` | No capture exists, so the note is the source. Writes it again, keeping its name. | yes |
| `move` | Moves the note into the branch in `to:`. Same bytes. | no |
| `merge` | `merge_into:` names the note that owns the topic; it is rewritten with this note as an added source, and links to this one are pointed at it. | yes |
| `split` | One note becomes several. The first keeps the name. | yes |
| `retire` | Moves the note to `40-archive/notes/`. Refuses while any note links to it, unless `redirect:` names a slug to point them at. Notes inside it get its own parent, or the one in `parent:`. | no |
| `keep` | Nothing. | no |

Things to do while you read:

- **Branches.** `branches:` lists new folders the plan wants, each with the hub's `description`,
  `scope` and `parent`: the area a subject sits under, or a topic's subject. A new subject or topic folder is your decision: rename, merge or drop one by
  editing `to:` on the entries and the `branches:` list together. A branch can't share a name
  with an existing note (a hub is named for its folder), which is why area branches end in `-notes`.
- **Research questions.** A rewrite, merge or split from the note itself lists `questions:`.
  Those, and only those, are sent to a web search, because a hand-written note can hold a machine
  detail (an address, a path, a name). Delete any you don't want sent; an empty list sends nothing.
  `questions_dropped` counts the ones the screen already refused.
- **Corrections.** A `type: feedback` note is only ever moved or kept. If you set it to rewrite,
  apply refuses that entry.
- **Don't edit `sha256`.** It is how apply knows the note is the one you planned.

Good: the file is valid YAML and every `to:` names a branch that exists or is listed under
`branches:`. If not, step 5 lists every problem at once.

## 5. Dry-run

```bash
npx mycelia know migrate apply --dry-run
```

Good: it prints every entry with what it will write: the files moved, created and archived, the
hubs rewritten, and each rewrite's questions. It changes nothing and calls no model. The text of
a rebuilt or rewritten note isn't shown, because the model writes it.

If not: `the plan has N problem(s)` lists each one by entry. Fix them in the plan and run it again.

## 6. Apply one entry, and look

Pick a rebuild or rewrite entry, since those exercise the model:

```bash
npx mycelia know migrate apply --only <slug>
```

Good: `ok rebuild <slug>: applied`, then `know check afterwards`. Open the new note and the
earlier version in `40-archive/notes/<slug>-<date>.md` side by side. The new note should be
complete on its own, keep its name, and every link that pointed at it still resolves.

If not:
- `HELD ... see 00-inbox/<date>-migrate-<slug>.md`: the notes didn't pass the check or review
  after two revisions. The note is
  untouched. The ask lists the findings and holds the last drafts: add what the note lacks to the
  source (the capture, or the note itself, then `plan` again), or change its action, then delete
  the ask.
- `another note owns "..."`: the topic belongs to a note that exists. Change the entry to `merge` or `retire`.
- `BLOCKED ... changed after the plan was made`: you edited the note; run `plan` again.
- `BLOCKED ... links to [[x]]`: set `redirect:` or leave the note.

## 7. Apply the rest

```bash
npx mycelia know migrate apply
```

Good: every entry reads `ok`, and the last lines are `N applied, ... 0 held, 0 blocked, 0 failed`.
Entries run in a fixed order: retires, moves, then the model's work, then merges.

It is safe to stop (Ctrl-C, or the machine going away) and run it again. An entry that was cut
off is rolled back when the next run starts, finished entries are skipped, and the final vault is
the one an uninterrupted run gives. If the rerun reports `files changed since the interrupted
run`, you edited a file the cut-off entry touched; put it back or finish the edit, then run again.
Exit codes: 0 done, 1 some entry held, blocked or failed (the rest ran), 2 the plan or the setup is
wrong, 3 the ingester holds its lock (wait, or do step 2), 4 stopped.

## 8. Rebuild the hubs and check

```bash
npx mycelia know hubs
npx mycelia know check
```

Good: nothing is left but `no-parent` and `no-area` lines. [Set the parents](#set-parents-on-existing-notes) next.

If not, the usual findings after a migration:
- `scope` on a `type: feedback` note: it was never rewritten; add one `scope:` line by hand.
- `overlap`: two notes still cover one topic; make one a `merge` entry and run steps 3 to 7 for it.
- `unfiled`: the note named no area, so it had no branch; add `to:` in the plan.
- `link` or `cross-branch`: edit the link by hand; across branches use `related:`.

## 9. Resume the capture jobs

Take the `#` off the crontab lines from step 2.

Good: `crontab -l` shows them again. From here the ingester writes every new note to the same
standard, so there is nothing more to migrate. Run `know hubs` once more after the next capture
run if a hub looks stale.

## Set parents on existing notes

Goal: each note and hub names the one broader note it sits inside, up to an area. Do steps 1 and 2 first, and step 9 after. Apply or drop
any other plan before you start, because this one replaces the file.

1. **Make sure each folder has a hub:** `npx mycelia know hubs`. A hub that doesn't exist can't be a parent.

2. **Plan:** `npx mycelia know migrate plan --parents`

   Good: it prints how many parents it will set and `wrote .state/know/migrate-plan.yaml`, and changes no note. The model sees names,
   folders, descriptions and scopes, never a note's text. Notes it found no parent for are listed by name.

3. **Edit** `.state/know/migrate-plan.yaml`:
   - **Another parent:** change `parent:`. If the entry has a `to:`, delete that line, since the parent decides the folder.
   - **Not this one:** set `action: keep`.
   - **One that was left without a parent:** change `keep` to `set-parent` and add `parent: <name>`. Or leave it.
   - **Keep a link to the area:** delete the name from `unlink:`.
   - `left_alone:` lists links inside sentences. Nothing changes them, so edit those notes yourself after you apply, if you want to.

   You can run step 2 again at any time. It keeps your parents for notes that haven't changed.

4. **Dry-run:** `npx mycelia know migrate apply --dry-run`

   Good: each entry shows the lines that come (`+`) and go (`-`) and any move, and none says `WOULD BE BLOCKED`.

5. **Apply one, and look:** `npx mycelia know migrate apply --only <slug>`, then `npx mycelia know near <slug>`. Start with a subject's hub.

6. **Apply the rest:** `npx mycelia know migrate apply`. It goes from the top of the tree down, then tidies the area notes. It is safe to
   stop and run again.

7. **Check:** `npx mycelia know check`. No `parent` or `folder` lines are left, and `no-parent` only for the notes you kept.

If not:
- `BLOCKED ... changed after the plan was made`: you or a capture edited the note. Run step 2 again, then apply.
- `a move to another subject isn't supported`: choose a parent in the note's own subject.
- `... stays: the note's path doesn't reach that area`: a note above it has no parent yet. Give that one a parent and apply again.

**To undo one note:** its earlier version is `40-archive/notes/<slug>-<date>.md`. Copy that text over the note, and move the note back if
the entry moved it (the archived file doesn't say from where: the plan's `path:` does). An area note goes back the same way. Then run `npx mycelia know hubs`.

Origin: #54, #73, #116
