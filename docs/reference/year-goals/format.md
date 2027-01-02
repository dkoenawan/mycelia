# Reference: the year-goals note

A year-goals note holds one year's goals: one or more **main goals**, each drafted as a
Mandala Chart (a centre goal, up to 8 pillars that serve it, and up to 8 actions per
pillar), a short list of **secondary goals**, the **areas** each one touches, a sign-off
**status** and a dated **changes** section. Each year has one such note. It's plain
Markdown with the vault's frontmatter, so it reads as text in any Markdown preview, with no
mycelia or Obsidian plugins.

- **Template:** [`template.md`](template.md), a valid note with placeholder text. Copy it,
  or [talk it through with Claude](../../how-to/set-the-years-goals.md), which writes the draft for you.
- **Example:** [`example-2027-goals.md`](example-2027-goals.md), a complete signed-off note:
  2 main goals (8 and 3 pillars, one pillar with 8 actions), 2 secondary goals and 1 change.
  It uses only the default areas from `control/areas.example.yaml`, so validating it in a
  vault without one of those areas gives a warning.

Code: `src/goals/` (`domain/` parses and validates; `application/` holds the use cases).
Commands: `npx mycelia goals …` (see [Commands](#commands)).

## Files

| File | What it is | Written by |
|---|---|---|
| `00-inbox/<year>-goals.md` | The draft for the year, `status: draft`. In the inbox root, so it's never ingested | `mycelia goals save-draft`, run for the operator by the goals skill or `goals session`, or the operator |
| `01-vision/<year>-goals.md` | The year's **current goals**, `status: signed-off` | `mycelia goals sign-off` only |
| `40-archive/vision/<year>-goals-replaced-<date>.md` | A signed-off note replaced by a later sign-off on `<date>`, byte for byte as it was. Its `name:` keeps the original `<year>-goals`, an accepted exception for archived goals | `mycelia goals sign-off` |

All three are vault content and gitignored. The commands refuse to write a path that
`git check-ignore` doesn't report as ignored. Nothing here writes to `20-areas/`: the area
names are only read.

A year's **current goals** are its `01-vision/<year>-goals.md` with `status: signed-off`.
Until that exists, downstream agents see no goals for the year, whatever drafts exist.

## Frontmatter

| Key | Required | Value |
|---|---|---|
| `name` | yes (vault convention) | `<year>-goals`, the file name's stem |
| `description` | yes (vault convention) | One line |
| `type` | yes (vault convention) | `vision` |
| `year` | yes | A four-digit year, such as `2027` |
| `status` | yes | `draft` or `signed-off` |
| `signed_off` | set at sign-off | The sign-off date, `YYYY-MM-DD` |
| `created`, `updated` | yes (vault convention) | `YYYY-MM-DD` |

Only `year` and `status` are checked by the validator. The rest follow the vault's note
format (`CLAUDE.md`).

## Layout

Headings and lists. The headings below are recognised by their prefix (case doesn't
matter). Everything else is extra content (see [Extra content](#extra-content)).

```markdown
## Main goal: <centre goal>

### Pillar: <pillar>

Areas: [[<area>]], [[<area>]]

- <action>
- <action>

## Secondary goals

- <goal> Areas: [[<area>]]
- <goal>

## Changes

- YYYY-MM-DD: <what changed>
```

| Element | Written as | Rules |
|---|---|---|
| Main goal | `## Main goal: <centre goal>`, a level-2 heading | One or more, in note order. The text after the colon is the chart's centre goal |
| Pillar | `### Pillar: <name>`, a level-3 heading under a main goal | Up to 8 per main goal (the chart's 8). A partly filled chart is valid |
| Areas touched | `Areas: [[a]], [[b]]`, a line under a pillar's heading | Zero or more `[[wikilinks]]` to `20-areas/` notes. `[[a\|alias]]` and `[[a#heading]]` count as `a`. They mark where knowledge accumulates and put nothing into the area notes |
| Action | `- <action>`, a top-level list item under a pillar | Up to 8 per pillar. A pillar may have none yet. May end in `Cadence: <how often>` and `Notes: [[a]], [[b]]`, in that order (see [Traceability](#traceability-to-the-vault)) |
| Pillar notes | `Notes: [[a]], [[b]]`, a line under a pillar's heading | Zero or more links to the notes that serve the pillar |
| Secondary goal | `- <goal> Areas: [[a]]`, a top-level list item under `## Secondary goals` | Zero or more. One line each, with no chart. The `Areas:` part is optional |
| Change | `- YYYY-MM-DD: <text>`, a top-level list item under `## Changes` | Zero or more. Free text, for example a goal achieved early or abandoned. Read oldest first, whatever order they're written in |

A goal worth charting is a main goal. Anything lighter is a secondary goal. More than 3
main goals is allowed but strongly discouraged.

### Extra content

Content the format doesn't define stays in place, gets no error, and doesn't change what's
read. That includes a breakdown of a goal into sub-goals or quarterly goals, paragraphs,
nested list items, code blocks and other headings. The rules:

- A `#` heading, or a `##` heading other than the three above, ends the section it's in.
- Under a main goal, a heading of level 3 or deeper that isn't `### Pillar:` ends the pillar,
  so list items under it aren't actions. Under `## Secondary goals` or `## Changes`, any
  sub-heading ends what's read there.
- Nested (indented) list items are never actions, secondary goals or changes.
- List items under a main goal but before its first pillar aren't actions.

A mistyped prefix, such as `## Main gaol: …`, is read as extra content, so the goal drops
out silently. `mycelia goals validate` prints a summary of what it found, so check that the
counts are what you expect.

## Traceability to the vault

A chart cell is a pillar or an action. Each has a stable id made from slugs of its text:
`<pillar>` or `<pillar>/<action>`, such as `endurance/run-four-times-a-week`. A slug keeps
letters and digits of any script, lowercased (`持久力/毎週走る` is a valid id); Latin accents are
dropped. Renaming the text changes the id, and `goals links` then flags the notes still naming
the old one. The id doesn't include the main goal, so give pillars distinct names across main
goals: two cells with one id are an error.

- **Cell to notes:** `Notes: [[slug]]` on the pillar line or at the end of an action lists
  the projects (`10-projects/`), area notes (`20-areas/`) and resources (`30-resources/`)
  that serve it. `Cadence: weekly` marks a **recurring** action: a recurring cell, not a
  routine in an area note.
- **Note to cell:** the note names its cells in frontmatter: `serves: ["2027/endurance"]`
  (`<year>/<cell id>`, one entry per cell).
- `Cadence:` and `Notes:` are read from the note's text. A draft that `save-draft`
  re-renders from its JSON doesn't carry them, so add them to the signed-off note.

| Command | Does | Exit codes |
|---|---|---|
| `goals trace <year>` | Lists every cell of the year's current goals | 0 · 1 no current goals · 2 usage |
| `goals trace <year> --cell <id>` | Lists the cell's projects, area notes and resources, from either side of the link, and the links that point at nothing | as above; 1 also for an unknown cell |
| `goals trace <year> --note <slug>` | Lists the cells a note serves, from either side | as above |
| `goals trace <year> --areas a,b` | Lists the cells of pillars touching those areas: the cells to propose for a project linked to them. A proposal only | as above |
| `goals links <year>` | Checks every cell link against the vault | 0 no errors · 1 errors · 2 usage |

`goals links` reports an **error** for a `Notes:` link to a note that doesn't exist, for a
`serves:` entry naming a cell the year doesn't have, for two or more cells with the same id
(such as a pillar of the same name under two main goals), and for a pillar or action with no
letter or digit, which gets no id. It reports a **warning** for a link only one side states.
`goals trace --cell` refuses an id that more than one cell shares. Code: `src/goals/domain/trace.ts`
(pure), `src/goals/adapters/catalog.ts`; `trace()` and `checkCellLinks()` in the use cases.

## Errors and warnings

The validator reports **errors**, which reject the note, only for content that makes it
unreadable as a year-goals note. Every rule about how you structure your goals is a
**warning**, which never rejects it. Each finding names where it is: `frontmatter: <key>`,
`body`, or `line <n>` with the goal and pillar it's under.

| Severity | When |
|---|---|
| error | The frontmatter is missing or unparseable |
| error | `year` is missing or isn't a four-digit year (for example `27`) |
| error | `status` is missing or isn't `draft` or `signed-off` |
| error | There's no goal at all: no main goal and no secondary goal |
| error | A main goal, pillar, action or secondary goal has empty text |
| error | A changes entry has no date, a date that isn't a valid `YYYY-MM-DD` date (for example `2027-13-01`), or no description |
| warning | More than 3 main goals: above the recommended 3. Consider turning some into pillars, sub-goals or secondary goals |
| warning | A main goal has more than 8 pillars, or a pillar more than 8 actions: above the chart's 8 |
| warning | A main goal has no pillars: consider making it a secondary goal |
| warning | A pillar or secondary goal names an area with no note in `20-areas/` |

## Commands

Run from the repository root, as `npx mycelia goals …`, `npm run mycelia -- goals …`, or
`mycelia goals …` after `npm link`.

| Command | Does | Exit codes |
|---|---|---|
| `goals show <year>` | Prints what is saved for the year as JSON (see [below](#what-show-prints)): the draft if there is one, otherwise the signed-off goals, otherwise `none`. Changes nothing | 0 printed · 1 refused: the note has errors, is for another year or is in the wrong state · 2 usage error |
| `goals validate <path>` | Checks one note: prints each error and warning with its location, then a summary of the goals found | 0 no errors (warnings allowed) · 1 errors · 2 usage error or unreadable file |
| `goals session <year> [--continue]` | Checks that Claude Code is installed and logged in, then starts the goal-setting conversation. The agent can't write anything except through `save-draft` for that year (read-only commands inside the repo are allowed), which it runs after each agreed step, so stopping early keeps what was agreed. Refuses if the year already has a draft in the inbox, unless `--continue` is given, which starts from that draft and rewrites it. When the conversation ends, it validates the draft and prints the sign-off command | 0 a valid draft was written · 1 no draft, or a draft with errors · 2 can't start: bad year, Claude Code missing or logged out, a draft exists without `--continue`, or an output path isn't gitignored. Nothing was changed |
| `goals save-draft <year> [<json>]` | Writes the draft `00-inbox/<year>-goals.md` from a structured draft, given as the one argument or on stdin (see below). Keeps the existing draft's `created` date | 0 saved · 1 refused, nothing changed: invalid JSON or shape, no goal at all, or the inbox file for the year isn't a draft · 2 usage error, or an output path isn't gitignored |
| `goals save-draft <year> --over <code>` | The same, from JSON on stdin, but only over the draft that has that code. `--over none` is for a year with no draft yet. Then prints what `show` prints. The draft is read again just before it is written over | as above · 3 the draft isn't the one with that code, nothing changed |
| `goals trace`, `goals links` | Cell to vault traceability, see [Traceability](#traceability-to-the-vault) | |
| `goals sign-off <year> [--draft <code>]` | Validates the year's inbox draft, prints any warnings, and on no errors makes it the year's current goals: sets `status: signed-off`, `signed_off` and `updated` to today, and moves it to `01-vision/`. If the year already has current goals, the earlier note moves unchanged to `40-archive/vision/`, its changes entries are carried over, and one dated entry records the update. With `--draft`, signs off only the draft that has that code, read again just before it is moved | 0 signed off · 1 refused, nothing changed: no draft, errors, not a draft, or a different year in its frontmatter · 2 usage error, or an output path isn't gitignored · 3 the draft isn't the one with that code, nothing changed |

Sign-off writes in this order: the new note to a temporary file in `01-vision/`, a copy of
the earlier note to the archive, the temporary file renamed into place, then the inbox draft
removed. The earlier note is always either current or archived, and re-running sign-off
after a crash is safe.

### The structured draft

```json
{
  "mainGoals": [
    {
      "centre": "Run a marathon under 3:30",
      "pillars": [
        { "name": "Endurance", "areas": ["health"], "actions": ["Run four times a week"] }
      ]
    }
  ],
  "secondaryGoals": [
    { "text": "Read 24 books", "areas": ["personal-growth"] }
  ]
}
```

`pillars`, `areas`, `actions` and `secondaryGoals` may be left out or empty. Every text is
one line. Area names are slugs, written with or without `[[ ]]`.

### What `show` prints

```json
{
  "year": 2027,
  "state": "draft",
  "code": "3f9a1c20b7de",
  "mainGoals": [
    { "centre": "Grow vegetables",
      "pillars": [ { "name": "Planting", "areas": ["home-environment"], "actions": ["Draw a bed plan"] } ] }
  ],
  "secondaryGoals": [ { "text": "Learn to bake bread", "areas": [] } ],
  "notOnChart": ["Draw a bed plan: Cadence: weekly"],
  "replaces": { "signedOff": "2026-12-20", "notOnChart": [] },
  "warnings": [],
  "knownAreas": ["career", "home-environment"]
}
```

| Field | Holds |
|---|---|
| `state` | `none`, `draft` or `signed-off` |
| `code` | The first 12 characters of the SHA-256 of the whole draft note, so any edit changes it. Null unless the state is `draft` |
| `mainGoals`, `secondaryGoals` | The goals, in the shape `save-draft` takes |
| `notOnChart` | What the note holds beyond goals, pillars, actions and areas, in note order: a cadence, linked notes, an area link's alias or heading, the operator's own text and, in a draft, its changes entries. A save drops these, a sign-off keeps them. Frontmatter isn't listed |
| `replaces` | Null unless a note is already in `01-vision/` beside the draft. What a sign-off would archive: its sign-off date, and what it holds beyond the chart. Its changes entries aren't listed, since they are carried over |
| `warnings` | The validator's warnings, as `<where>: <message>` |
| `knownAreas` | The names of the notes in `20-areas/` |

Inside a text, `<`, `>` and `&` are written as `\u003c`, `\u003e` and `\u0026`. It is the same JSON, and it can then be pasted into a page, or sent in a message that escapes those characters, without changing a goal. `save-draft` reads them either way.

## Reading the goals from code

Downstream features read a year's goals through the application layer, never by reading
files themselves:

- `currentGoals(year, { vault })` in `src/goals/application/use-cases.ts` returns
  `{ none: false, goals }` with the parsed note, or `{ none: true, reason }`. It reads only
  `01-vision/<year>-goals.md`. It returns none, with a reason, when that file is missing,
  has errors, isn't `status: signed-off`, or names a different year. Drafts in the inbox
  are never returned.
- `goals` is a `YearGoals` (`src/goals/domain/model.ts`): `year`, `status`, `signedOff`
  (the sign-off date or null), `mainGoals` in note order (each a `centre` and its
  `pillars`, each pillar a `name`, its `areas` and its `actions`), `secondaryGoals` (each
  a `text` and its `areas`) and `changes` (each a `date` and `text`, oldest first).
- `parse(text)` and `validate(text, knownAreas)` in `src/goals/domain/` are pure.
  `validate` returns diagnostics `{ severity, where, message }`. Pass `null` for
  `knownAreas` to skip the area check.

## Related

- How it works and why: [year goals](../../explanation/year-goals/overview.md)
- The command these run under: [`mycelia`](../mycelia-command.md)
- Decisions: [ADR-0009](../../adr/0009-interactive-goal-setting-session-outside-the-agent-provider-seam.md)
  (the session), [ADR-0010](../../adr/0010-taskfile-install-only-and-the-mycelia-command.md)
  (the `mycelia` command)

Origin: #36, #37, #122
