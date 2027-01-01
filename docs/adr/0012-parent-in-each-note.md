---
id: "012"
title: A note names its parent, and the parents lead up to an area
date: 2026-12-31
status: accepted
deciders: [operator]
---

> Replaces one rule of [ADR-0011](0011-note-standard-and-resource-structure.md): "the parent is the
> folder". The rest of ADR-0011 stands.

## Context

ADR-0011 made the folder a note's only parent, and folders stop at two levels. In a chain such as
cooking > baking > bread > sourdough > feeding a starter, baking and bread can be folders, and the
two notes below them are then filed as equals. Nothing ties the subject to its area, and nobody can
go from a broad idea down to the detail.

The problem statement and the design are agreed on [#111](https://github.com/dkoenawan/mycelia/issues/111).

## Decision Drivers

- Six levels have to work as well as two.
- Code can check it, as with every other rule about notes.
- Reads stay bounded.
- Nothing is stored that code can work out.
- Plain Markdown that Obsidian draws without a plugin.

## Considered Options

| Option | Pros | Cons | Why rejected |
|---|---|---|---|
| **One `parent` link in each note's frontmatter (chosen)** | Any depth, and Obsidian draws the link | Every note needs one, so old notes have to be upgraded | — chosen |
| The folder stays the parent | Nothing to change | Two levels only, and no tie to an area | Doesn't solve the problem |
| Deeper folders | The file tree shows the levels | Every move renames folders | ADR-0011 rejected a deep tree for this, and that still holds |

## Decision Outcome

Chosen option: **one `parent` link in each note**, because it takes any depth and code can still check it.

- Every `type: resource` and `type: hub` note names one broader note: `parent: "[[slug]]"`. The
  parents lead up to an area note, which is level 1.
- The path, the level and the children are worked out on each read and never stored. One module does
  it, `src/notes/domain/tree.ts`.
- Folders stay as storage, two levels at most. The parent decides the folder.
- A `type: feedback` note instructs Claude. It needs no parent and is on no hub's list.
- `know check` reports `parent`, `no-parent`, `no-area` and `folder`.

The exact rules are in the [note format](../reference/note-format.md#parent).

It was built in three steps. The first ([#115](https://github.com/dkoenawan/mycelia/issues/115)) reads,
checks and shows parents. The second ([#116](https://github.com/dkoenawan/mycelia/issues/116)) sets them on
existing notes [through a plan](../how-to/migrate-resources.md#set-parents-on-existing-notes). The third
([#117](https://github.com/dkoenawan/mycelia/issues/117)) drafts each new note of a capture under a
parent, and refuses to file one whose parent is wrong. A note that had no parent before never stops a
capture or a migration.

## Consequences

- **Now easier:** a lookup shows the way from the area to the note, and what is next to it and inside it.
- **Now harder:** each note carries one more required field, and moving a note means changing its parent too.
- **New constraints:** only `src/notes/domain/tree.ts` works out a parent. Everything else asks it.
- An older version of Mycelia ignores `parent`, and its hub lists go back to folders when rebuilt.

## Revisit Conditions

(Proposed.) If the operator often wants one note in two places, so that one parent forces a wrong choice.
