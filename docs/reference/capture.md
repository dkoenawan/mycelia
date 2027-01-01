# Capture

What `mycelia capture` does, and what becomes of a capture. Why it works this way is in [how capture works](../explanation/capture.md). To set it up, see [capture from a Claude project](../how-to/capture-from-a-claude-project.md).

Code: `src/capture/`. The drafting itself is [the ingest pipeline](ingest-pipeline.md).

## Commands

Run from the top folder of the vault, as `npx mycelia capture <command>`.

| Command | Does |
|---|---|
| `save --title T [--link URL] [--keep-link URL] [--area SLUG] [--channel C] [--id ID]` | Saves a capture. Its text comes from standard input |
| `status [<id>] [--json]` | Lists what is waiting, ready for review or stuck, or shows one capture in full |
| `revise <id> --title T [--link URL] [--keep-link URL] [--area SLUG]` | Replaces the whole capture with the text on standard input, and drafts it again. Links and the area must be given again, or they are lost |
| `revise <id> --as-is` | Drafts it again without a change |
| `set-parent <id>@<draft> --note NAME --parent NAME` | Puts a new note of a draft [under another note](#change-a-parent), and prints the new draft code |
| `decide [--approve <id>@<draft>] [--drop <id>] [--reason R]` | Files the exact drafts named, or drops captures. Both can be repeated |
| `draft [--preflight]` | Drafts what is waiting, up to 10 a run. This is the scheduled job. `--preflight` only checks that it can run |

| Option | Meaning |
|---|---|
| `--link` | A web page the capture is about. Drafting opens it only when the capture has under 50 words of its own |
| `--keep-link` | A link to keep without opening it, such as a video or a page behind a sign-in |
| `--area` | The slug of an existing note in `20-areas/` or `10-projects/`. An unknown one is reported and left out |
| `--channel` | A label for where it came from, such as `claude-project`. The default is `terminal` |
| `--id` | The channel's own ID. Saving the same ID again changes nothing. Without one, the same content is the same capture |

`task ingest-inbox` and `task ingest-inbox:preflight` are older names for `draft` and `draft --preflight`.

## Exit codes

| Code | `save`, `status`, `revise`, `set-parent`, `decide` | `draft` |
|---|---|---|
| 0 | Done, or recorded for the next drafting run | Done, nothing to do, or another run is busy |
| 1 | Refused, wholly or in part | An item failed its check and was rolled back. The others were processed |
| 2 | Wrong usage, no text given, the capture folder is missing, or a path Mycelia writes isn't ignored by git. For `decide`, also no areas or projects | Can't start: the capture folder is missing, an output path isn't ignored by git, there are no areas or projects, or Claude Code is missing or logged out |
| 3 | An unexpected failure | An unexpected failure |
| 4 | `decide` only: an interrupted run couldn't be rolled back | Stopped early: Claude or the network failed, or an interrupted run couldn't be rolled back. The remaining captures stay waiting |

When nothing is waiting, `draft` exits 0 before it checks Claude Code, so a lost login shows only at the next capture. `draft --preflight` always checks it.

## States

| State | Meaning | What can happen next |
|---|---|---|
| `waiting` | Saved, not drafted yet | `draft` drafts it. It can be revised or dropped |
| `ready` | A draft waits for review. Nothing has been filed | Approve that draft, change a parent in it, revise or drop it |
| `landed` | Approved, and its notes are filed | Nothing. Save a new capture to add more |
| `dropped` | Filed nowhere. The capture is in the archive | Nothing. Save it again to bring it back |
| `stuck` | It could not be drafted, and one ask in `00-inbox/` says why | Revise or drop it, or do what the ask says |

## Where a new note goes

`status` shows a `path:` for each new note, from its area down to the note, and marks a new page:

```
    new page food-preservation, a new subject with its own folder: Keeping food for later.
      path: cooking > food-preservation
      scope: Covers keeping food. Leaves out recipes.
    new note pickling-cucumbers in food-preservation: How to pickle cucumbers.
      path: cooking > food-preservation > pickling-cucumbers
```

The [parent](note-format.md#parent) is chosen when the capture is drafted:

- **Something fits:** the closest broader hub or note. It can be another new note of the same capture.
- **The capture names areas:** a parent under one of them comes first. Every other area or project it names is linked under `## Related`, both ways. The area that the note's own path starts at is not listed there.
- **No area is known and nothing fits:** the note is filed in `30-resources/` without a parent, and an ask in `00-inbox/` says so. Its path is shown as `no parent yet`.

A path that stops before an area is allowed, so captures work on notes that have no parents yet.

### New subject pages

When the area is known but nothing under it fits, the draft adds a subject page: a [hub](note-format.md#example-hub) with its own folder, a description and a scope. One approval files the page and its notes, and links the page from its area. Its name can't be the name of any other note or area.

### Change a parent

```
mycelia capture set-parent <id>@<draft> --note read-models --parent cqrs
```

It calls no model and changes no sentence. What can change: the parent, the folder, the folders of draft notes below it, whether a link to another note is a `[[wikilink]]` or in `related:`, and the area lines under `## Related`. A new page that is left empty is dropped.

It makes a new draft. Only the new code can be approved. The parent can be in another area than the one the capture named. `--note` can also be a new page, and its parent must then be an area. Refused, with the reason: an unknown capture or note, an old draft code, a parent that doesn't exist or [isn't allowed](note-format.md#parent), and a loop. While a drafting run is busy it is refused too: try again in a few minutes.

## From capture to filed note

The Claude project and Notion differ only in steps 1, 2 and 10. Everything between is the same code.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/capture-flow-dark.svg">
  <img alt="The Claude project's brief and the Notion pull's row both become a capture, which is saved once. The drafting job picks it up, the model plans, writes and reviews, and the run stops with a draft. The operator decides. An approved draft is checked again and then filed whole or not at all, and the channel hears the outcome. A change, or a draft that is out of date, goes back to the drafting job." src="drawings/capture-flow-light.svg">
</picture>

| Step | What happens | Code |
|---|---|---|
| **1a** | The Claude project writes a brief of what the operator said to keep. This is an instruction to Claude, not code | [`plugin/skills/capture`](../../plugin/skills/capture/SKILL.md) |
| **1b** | The Notion pull reads a row | [`source-inbox.ts`](../../integration/notion/src/adapters/notion/source-inbox.ts) |
| **2a** | `save` takes the brief, or text from a terminal | [`capture/cli.ts`](../../src/capture/cli.ts) |
| **2b** | The row becomes a capture of the same shape | [`capture-core.ts`](../../integration/notion/src/adapters/core/capture-core.ts) |
| **3** | The capture is saved. One that is already known is not saved again | [`use-cases.ts`](../../src/capture/application/use-cases.ts) |
| **4** | The drafting job applies decisions made while it was busy, then takes up what is waiting | [`use-cases.ts`](../../src/capture/application/use-cases.ts), [`run.ts`](../../src/capture/application/run.ts) |
| **5** | The model plans, names a parent for each note, writes and reviews. Code checks each parent and works out the folder. [The ingest pipeline](ingest-pipeline.md) has the detail | [`compose.ts`](../../src/notes/application/compose.ts), [`place.ts`](../../src/notes/application/place.ts) |
| **6** | The run stops and keeps the draft. No note has changed | [`process.ts`](../../src/capture/application/process.ts), [`drafts.ts`](../../src/capture/adapters/drafts.ts) |
| **7** | The operator approves, changes or drops it. A change goes back to step 4. Another parent gives a new draft at once. A dropped capture goes to the archive | [`use-cases.ts`](../../src/capture/application/use-cases.ts), [`reparent.ts`](../../src/notes/application/reparent.ts) |
| **8** | An approval of any other draft is refused. A draft that no longer fits goes back to step 4 | [`engine.ts`](../../src/capture/adapters/engine.ts), [`draft.ts`](../../src/capture/application/draft.ts) |
| **9** | The notes are written and checked. Any problem puts every file back | [`process.ts`](../../src/capture/application/process.ts), [`transact.ts`](../../src/notes/application/transact.ts) |
| **10** | The command's reply tells the Claude project what was filed. Notion's row is updated at its next pull | [`capture/cli.ts`](../../src/capture/cli.ts), [`pull-inbox.ts`](../../integration/notion/src/application/pull-inbox.ts) |

## Rules the code enforces

- **Only an approval files a note.** It names one exact draft, as `<id>@<draft>`. An approval of any other draft is refused.
- **A draft that no longer fits is never filed.** The capture is drafted again for a new review if it changed, if a note the draft would change has changed since, if a note with its name now exists, if its folder, area or project is gone, or if the path of a new note is no longer the one the draft showed. An edit to the text of a parent doesn't count.
- **A new note with a wrong parent is never filed.** One that is badly written, missing, not allowed, in a loop or in another folder puts every file back. What was wrong with other notes before doesn't count.
- **A draft made by a version without parents** is not filed. The capture is drafted again and needs a new approval.
- **Two drafts can wait on the same topic without seeing each other.** Once the first is filed, the second may be drafted again. That also happens when both add the same subject page: the second then finds it.
- **A decision made during a drafting run is recorded**, and takes effect during that run or with the next one. `revise` is refused instead: try again in a few minutes.
- **A revised capture keeps its earlier text** in `40-archive/capture/<id>-earlier.md`, with a number added if there is one already.
- **A drafting run with nothing to do** calls no model and writes nothing.

## Files

Git ignores all of them.

| Path | Holds |
|---|---|
| `00-inbox/capture/<id>.md` | A capture, until it lands or is dropped. The ID is `<channel>-<title>-<key>` |
| `00-inbox/captures-to-review.md` | The list of drafts waiting for review. It updates itself, and goes when nothing waits |
| `40-archive/capture/` | Captures that landed or were dropped, earlier texts of revised ones, and settled asks |
| `40-archive/notes/` | Earlier versions of notes that a capture was added to |
| `daily/YYYY-MM-DD.md` | A block for each run that drafted, filed or dropped something |
| `.state/capture/drafts/` | The drafts |
| `.state/capture/decisions/` | Decisions recorded while a run was busy |
| `.state/ingest-inbox/ledger.jsonl` | What happened to each capture, and when each run started and ended |

A `.md` or `.txt` file put into `00-inbox/capture/` by hand is a capture too. Its ID is its filename, without `.md`.

## The drafting job

Schedule `draft` every 15 minutes and register it, like the `capture-draft` job in `control/estate.example.yaml`. `task doctor` fails when the registry has a Notion pull and no drafting job.
