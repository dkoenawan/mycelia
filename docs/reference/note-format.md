# Reference: the note standard and the resources structure

The format of a note in `30-resources/`, the folder structure around it, and what
`mycelia know check` enforces. The decision is in
[ADR-0011](../adr/0011-note-standard-and-resource-structure.md), and for parents in
[ADR-0012](../adr/0012-parent-in-each-note.md). The frontmatter every note
carries is defined in [CLAUDE.md](../../CLAUDE.md); this page adds what resource notes need.

## Frontmatter

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | Kebab-case slug. Must equal the filename stem. Unique across the vault |
| `description` | yes | One line. Hubs list it, so it must make sense out of context |
| `type` | yes | `resource` for a knowledge note, `hub` for a branch hub. The other types are in CLAUDE.md |
| `created`, `updated` | yes | `YYYY-MM-DD` |
| `scope` | yes (resources and hubs) | One line: what the note covers, and what it leaves out with the slug that owns that |
| `kind` | yes (resources) | The note's one Diátaxis type: `tutorial`, `how-to`, `reference` or `explanation` (see [Types](#types-and-their-sections)) |
| `principles` | no | Slugs of the shared explanation notes this note rests on ([Shared principles](#shared-principles)). The ingester writes it |
| `parent` | yes (resources and hubs) | The one broader note it sits inside, as `"[[slug]]"` ([Parent](#parent)) |
| `related` | no | A list of plain slugs (`[bread-crumb]`, not `[[bread-crumb]]`) for notes in other branches |
| `aliases` | no | Other names the note answers to. A `[[alias]]` resolves to it |

## Structure

```
30-resources/
  README.md
  attachments/            not a subject; files only
  <subject>/              L1: a subject
    <subject>.md          hub (type: hub), same name as its folder
    <topic>/              L2: optional. At most 20 notes
      <topic>.md          hub
      <note>.md
    <note>.md             a note may sit under an L1 until about three share a topic
```

- Folders are storage. A note's place among other notes is its [parent](#parent).
- Folders go no deeper than L2. Deeper is a `depth` problem.
- A note directly in `30-resources/` is unfiled: it is kept and reported until it has a
  branch. Creating an L1 or L2 folder is the operator's decision: through a plan, or by approving a
  draft that adds [a new subject page](capture.md#new-subject-pages).
- **Links.** Use `[[wikilinks]]` inside one L1 branch. Between branches use `related:`, so
  branches don't touch in the graph. A wikilink from one L1 into another is a
  `cross-branch` problem. Links to areas and projects are fine anywhere.

## Parent

```yaml
parent: "[[bread]]"
```

Every `type: resource` and `type: hub` note names the one broader note it sits inside. The parents
lead up to an area note, which is level 1, such as
cooking > baking > bread > sourdough > feeding-a-sourdough-starter.

- It is one link, in quotes, to one file name: no list, folder, heading or label, and not an alias.
  Without the brackets Obsidian draws no link.
- A parent is an area note, a hub or a resource note. Never a project, a `type: feedback` note or
  the note itself.
- The path, the level and the children are worked out on each read. Never write them in a note.
- A `type: feedback` note instructs Claude. It needs no parent and is on no hub's list.

The parent decides the folder:

| Note | Parent | Folder |
|---|---|---|
| Subject hub | An area | Its own, directly in `30-resources/` |
| Topic hub | Its subject's hub, or a note in that subject | Its own, inside the subject's |
| Resource note | A hub or a resource note, never an area | The same folder as its parent |
| Under a note that is unfiled | That note | Unfiled too |

An area note links the subjects in it, not every note below them.

**A capture's draft names the parent of each new note**, and [the operator can change it](capture.md#change-a-parent).
**Existing notes and hubs get one through [a plan](../how-to/migrate-resources.md#set-parents-on-existing-notes).** Until
then they are reported, but they never stop a capture or a migration.

## Atomic notes

A `type: resource` note is atomic:

- **One topic, understandable on its own.** A reader doesn't need the source beside it.
- **Links out to deeper context** instead of carrying it. A how-to links to the explanation
  behind it (`[[wikilinks]]` in the same branch, `related:` across branches) and doesn't copy it.
- **One Diátaxis type**, with only that type's sections.
- **The operator's own context stays.** Their machine, files, names and "this VM" are kept as
  written, not swapped for a generic example.
- **No padding.** A note says what its capture says. It gets no added background, filled-in
  steps, invented examples or open questions. A short capture makes a short note.

### Shared principles

When a how-to (or tutorial) rests on a first principle, such as how browning works, the reasons
live in **one explanation note per principle**, not one per how-to. The how-to keeps the goal,
steps and variations.

- The how-to lists the explanation's slug in `principles:` and links it. The explanation lists the
  how-tos that use it under `## Related`. Across L1 branches both sides use `related:` instead.
- While no note explains the principle, the how-to keeps an open `[[slug]]` under `## Related`.
  `know check` accepts an unresolved link only when `principles:` declares it.

**Don't over-split.** The vault shouldn't become a million tiny files:

- Shared first principles go in one explanation note (how heat and timing work under a grill).
- Separate how-to notes exist only where the steps really differ.
- A small variation (fish rather than prawns) is a line, or a `## Variations` section, in one note.
- A sentence of why inside a step, or a value a step needs, stays in the how-to. It isn't a note.

Length alone never splits a note. There is no token budget and no minimum length; only the
256 KB read limit applies (ADR-0006).

## Types and their sections

| `kind` | For | Required `##` sections | Optional `##` sections |
|---|---|---|---|
| `tutorial` | A lesson a beginner follows to learn by doing | What you will learn, Steps | Before you start, Where to go next |
| `how-to` | The steps to one goal, for someone who knows why | Goal, Steps | Before you start, Variations, If it goes wrong |
| `reference` | Facts to look up: tables, values, precedence, commands | Facts | Examples |
| `explanation` | What something is, and how or why it works | What it is, How it works | Why it matters, Limits |

A note renders them in reading order: "Before you start" comes before "Steps", and "Why it
matters" before "How it works". Every type also has `## Sources`, which says what the note rests on, and may have `## Related`.
Any other `##` heading is a `sections` problem: content of another type belongs in its own note.
`###` sub-headings inside a section are free.

A note an existing note was **folded into** keeps every earlier line (the ingester checks), may
gain lines and its own type's sections, and has its earlier version in `40-archive/notes/`.

### Notes written before the types

A note with no `kind`, or `kind: concept` (now `explanation`), was written to the old
seven-section template. `know check` reports each one once, under `frontmatter`, without listing
its sections. An old `how-to` or `reference` note is reported under `sections`.
[`mycelia know migrate plan`](know-migrate.md) proposes a rewrite for them; nothing is changed
until you apply a plan. Until then the ingester can still fold into them.

A hub has `## Scope`, `## Children` and `## Known gaps`. The text between its
`<!-- know:children:start -->` and `<!-- know:children:end -->` markers is generated by
`mycelia know hubs` from the `description` lines of the notes [inside the hub](#mycelia-know-hubs). Scope and known gaps belong to
the operator. Name gaps; never pad over them.

## Example note

These are two notes on one subject, `30-resources/baking/sourdough-starter.md` and
`30-resources/baking/feeding-a-sourdough-starter.md`. The branch and facts are fictional.

````markdown
---
name: sourdough-starter
description: What a sourdough starter is and why feeding it changes how fast it peaks.
type: resource
kind: explanation
created: 2026-12-01
updated: 2026-12-01
parent: "[[baking]]"
scope: Covers what a starter is and how it works. Leaves out the feeding steps (see [[feeding-a-sourdough-starter]]) and flour chemistry (see flour-basics).
related: [flour-basics]
aliases: [levain]
---

## What it is

A culture of wild yeast and bacteria living in flour and water, used in place of commercial yeast.

## How it works

Yeast eats the sugars released from flour and gives off gas. The bacteria make acids. Feeding
resets the food supply, and the ratio of old starter to fresh flour sets how fast it peaks.

## Related

- [[feeding-a-sourdough-starter]]

## Sources

- Original capture: my kitchen notes.
````

````markdown
---
name: feeding-a-sourdough-starter
description: The steps I follow to feed my starter and to tell when it is ready.
type: resource
kind: how-to
created: 2026-12-01
updated: 2026-12-01
parent: "[[sourdough-starter]]"
scope: Covers feeding a starter. Leaves out how it works (see [[sourdough-starter]]).
---

## Goal

A doubled, domed starter, ready to use.

## Steps

1. Discard all but 20 g.
2. Add 100 g flour and 100 g water.
3. Use it when it has doubled, about 6 hours in my kitchen.

## Variations

In the fridge, feed it weekly instead of daily.

## Related

- [[sourdough-starter]]

## Sources

- Original capture: my kitchen notes.
````

## Example hub

This is `30-resources/baking/baking.md`, after `mycelia know hubs`.

````markdown
---
name: baking
description: Hub for the baking branch.
type: hub
created: 2026-12-01
updated: 2026-12-01
parent: "[[cooking]]"
scope: Covers bread and the cultures that leaven it. Leaves out pastry (see the pastry branch) and cooking in general.
---

# baking

## Scope

Covers bread and the cultures that leaven it. Leaves out pastry (see the pastry branch) and
cooking in general.

## Children

<!-- know:children:start -->
- [[sourdough-starter]] — What a sourdough starter is and why feeding it changes how fast it peaks.
<!-- know:children:end -->

## Known gaps

- No note yet on loaf shaping.
````

## `mycelia know check`

Report only. It reads `30-resources/`, `20-areas/` and `10-projects/` from disk on every
call, changes nothing, and exits 1 if it prints any problem. The standard applies to
resources; areas and projects count only as link targets and for slug uniqueness.

| Code | Problem |
|---|---|
| `frontmatter` | No or unreadable frontmatter, a missing required field (`kind` on a resource), an unknown `kind`, `name` not equal to the filename, an unknown `type`, or a malformed `aliases` |
| `scope` | No `scope` |
| `sections` | A required section of the note's type is missing, another `##` section is present, or a hub's markers are missing |
| `link` | A `[[wikilink]]` that doesn't resolve, unless the note declares it in `principles:` |
| `related` | A `related` slug that doesn't resolve, or one written as a wikilink |
| `cross-branch` | A wikilink from one L1 branch into another |
| `duplicate` | One slug used by more than one note, in resources, areas or projects |
| `overlap` | Two notes likely cover one topic. Each note's name, description and scope are reduced to a set of words (three letters or more, minus common ones). The pair is flagged when the Jaccard similarity of the two sets is at least **0.5**. Hubs aren't compared, and neither are two notes of different types |
| `parent` | The `parent` is badly written, names no note or more than one, isn't allowed there, or makes a loop. Every note of the loop is reported |
| `no-parent` | A resource note or hub names no parent |
| `no-area` | The path of parents stops before an area. The note where it stops has its own `parent` or `no-parent` line |
| `folder` | The note isn't in the folder its parent gives it |
| `depth` | A folder deeper than L2 |
| `crowded` | An L2 with more than 20 notes (hubs and READMEs aren't counted) |
| `unfiled` | A note directly in `30-resources/` |

`README.md` files and `attachments/` folders are ignored. Each line is
`<path>: <code>: <message>`.

## `mycelia know hubs`

Writes one hub per L1 and L2 folder at `<folder>/<folder name>.md`.

- A missing hub is created from a scaffold. It has no `scope:` yet, so `know check` asks the
  operator to write one. It has no `parent` either, until a plan sets one.
- An existing hub has only the text between its markers replaced. The list is sorted by slug, one
  `- [[slug]] — description` line each. It holds the notes and hubs that name this hub as
  `parent`, wherever they are filed, and those in the folder with no usable parent yet
  (its notes and its sub-folder hubs). A note whose parent is another note is not on it.
- A hub without markers is reported as skipped and left alone, and the command exits 1.
- Running it twice gives identical bytes. It never changes `updated:`.

Origin: #50, #52, #73, #115
