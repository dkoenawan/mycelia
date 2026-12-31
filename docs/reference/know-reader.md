# Reference: the vault reader

Vault knowledge reaches an agent as **short, cited answers**, never as bulk reads. One reader call
(`mycelia know ask`, and the pipeline's `read` stage) runs in its own context with the four reader
tools below as its only tools, reads as much as a question needs, and returns at most 1,200
characters per answer with the notes it relied on. However large the vault or a note is, the
caller's context only grows by the answer. Built for #51 and #66 as part of #49; the structure it
reads is in [note-format.md](note-format.md) and
[ADR-0011](../adr/0011-note-standard-and-resource-structure.md) (and its #66 amendment) and
[ADR-0012](../adr/0012-parent-in-each-note.md).

## Asking

```bash
npx mycelia know ask "how is a sourdough starter kept between bakes?"
```

prints the answer and then one line per cited note (`- slug (heading)`). Exit codes: 0 answered
with at least one cited note, 1 the vault has nothing on it or the answer was refused, 2 usage,
4 the model is unavailable.

Code bounds the call, not a prompt (`src/notes/application/ask.ts`):

- One provider call, stage `read`, the only stage whose access may be the vault, and only as the
  in-process `know` server's tools (`map`, `find`, `near`, `open`). No Read, Glob, Grep, web or
  any other tool. The Claude Code provider stops the call if its init message offers anything else.
- At most 12 questions a call, 30 turns and 10 minutes.
- Each answer is at most 1,200 characters, with at most 8 citations. Every cited slug must name a
  note the reader's tools could see; an unknown slug, a missing or extra answer, a wrong canary or
  a nonce in the text rejects the whole answer.
- There is no session budget and no per-note cap inside the reader: what keeps a caller's context
  small is that it gets the answer, not the reads.

The ingest pipeline asks one question per planned topic before placing it, and gives the answers
to place and draft as data ([ingest-pipeline.md](ingest-pipeline.md)).

## The reader's tools

Also runnable one call at a time, for a person or a test (`mycelia know map | find | near | open`).

| Command | Returns | Cap (tokens) |
|---|---|---|
| `map [name]` | Without a name: the areas and their subjects, then the subjects in no area yet. With an area, subject or note: what sits directly inside it, with labels of at most 8 words and the number of notes below. No note text | 2,500 |
| `find "words"` | Up to 8 results, one line each: `slug \| path \| description \| matched field`. The path is the broader notes from the area down to the parent. Searches bodies, never returns them | 800 |
| `near slug` | The note's level, `path`, `parent`, `next to it`, `inside it`, `related` (the `related:` slugs) and `link` (wikilinks in the note) | 500 |
| `open slug [heading]` | The note whole, or one section with a heading (up to the 256 KB read limit) | none |

Tokens are characters / 4, counted in Unicode code points. The cap applies to the **final
text**. A reply that had to be cut ends with `[truncated: reply capped at N tokens]`.

```
$ mycelia know near sourdough
sourdough, level 4
path: cooking > baking > bread > sourdough
parent: bread
next to it: loaf-shaping
inside it: feeding-a-sourdough-starter
$ mycelia know find "sourdough"
sourdough | cooking > baking > bread | Bread raised by a wild culture | name
$ mycelia know map cooking
cooking
  baking: Bread, pastry and doughs at home. (12 notes)
no parent yet: 3 notes
```

**Notes with no parent yet** are shown by their folder, as on their hub's list:

- `near` says `parent: (none yet), in the folder baking/bread`. The notes next to it are the others on that hub's list.
- `find` shows the folder (`baking/bread`) in place of the path.
- A path that stops before an area starts with `(no area)`, and the note has no level yet.
- A parent that can't be used is treated as none, and `near` says what is wrong with it.
- `map` ends with the number of notes that have none. Hubs count here, as in `know check`, and not in the other counts.

Projects and `type: feedback` notes are outside the tree. `find`, `near` and `open` still reach them.

A label is the note's `description`, cut to 8 words, or its name when there is none.
`near` and `open` accept an alias in place of the slug. Exit codes: 0 answered, 1 nothing found,
2 usage error.

## Ranking

Lexical, no embeddings. Words are lowercased, stop words dropped and stemmed (plurals, `-ing`,
`-ed`, `-ly`, a final `e`, a doubled consonant), so `baking`, `baked` and `bake` meet. For each
query word a field scores its weight times the word's rarity (`ln(1 + notes / notes containing
the word)`), exact match in full and prefix match (3+ letters) at half. Field weights:
name 6, alias 6, description 3, scope 2, heading 2, body 1. A note's score is scaled by the
square of the share of query words it matches. Ties break by slug.

`test/notes/ranking.test.ts` judges it on 20 plain-words questions over 34 fictional notes: the
expected note must be in the top 3 for at least 90%. The result is printed in the test output.

## Scope and safety

- **In scope:** `30-resources/`, `20-areas/`, `10-projects/`, `.md` notes only. READMEs,
  `attachments/` and `node_modules/` are not notes.
- **Never:** `00-inbox/`, `40-archive/`, `daily/`, `control/`, `.state/`, any hidden folder or
  file. Symlinks are not followed (a symlinked file or folder isn't listed), which keeps every
  read inside the checkout, as in ADR-0006. A note is read up to 256 KB.
- **Results are data.** Slugs, descriptions, labels and headings are cut to one line, with
  control, bidirectional and zero-width characters removed, and capped in length. A line that
  starts like the reader's own `[truncated` is escaped, so a note can't forge it. Note text from `open` has invisible characters removed and the same escaping.
- `map`, `find` and `near` never print body text. `open` is the only command that does.

## As SDK tools

`src/notes/adapters/sdk-tools.ts` serves the four tools in-process (`createSdkMcpServer`), over
the index the call's vault access allows. It was a spike in #51
([findings](../research/know-reader-as-sdk-tools.md)); #65 and #66 made it the reader call's
only tools.

Origin: #51, #54, #65, #66, #115
