# Reference: the bounded vault reader

`mycelia know map | find | near | open` read the knowledge index (resources, areas and
projects) through hard caps and a session budget, so an agent can look things up without
bulk-reading the vault. Built for #51 as part of #49; the structure it reads is in
[note-format.md](note-format.md) and [ADR-0011](../adr/0011-note-standard-and-resource-structure.md).

## Commands

| Command | Returns | Cap (tokens) |
|---|---|---|
| `map [l1]` | Subjects (L1) and their topics (L2) with labels of at most 8 words. With a subject, that subject's topics and counts. No note text | 2,500 |
| `find "words"` | Up to 8 results, one line each: `slug \| branch \| description \| matched field`. Searches bodies, never returns them | 500 |
| `near slug` | One hop, typed: `parent`, `sibling` (or `child` for a hub), `related` (the `related:` slugs), `link` (wikilinks in the note) | 500 |
| `open slug [heading]` | The note, or one section with a heading. A note over the cap returns its outline and first section | 2,500 |

Tokens are characters / 4, counted in Unicode code points. The cap applies to the **final
text**, including the budget line. A reply that had to be cut ends with
`[truncated: reply capped at N tokens]`.

A label is the hub's `description`, cut to 8 words, or the folder name when there is no hub.
`near` and `open` accept an alias in place of the slug.

## Session budget

Every reply draws on one budget: **12,000 tokens and 5 opens**. This is enforced in code
(`src/know/application/reader.ts`), not in a prompt.

- Each reply ends with `[budget: N tokens left, M opens left]`.
- `open` on something already opened returns `already opened`, and costs no open. A note and
  a heading of it are separate keys, so reading a section of a note whose outline came back
  costs one more open.
- At the limit (fewer than 40 tokens left, or no opens left) every command replies *"Session
  budget used up … Answer from what you have, or state what is missing."* and appends the
  refused command to `.state/know/misses.jsonl` (`ts`, `session`, `command`, `arg`).
- In the CLI, `--session <id>` (or `MYCELIA_KNOW_SESSION`) keeps the budget across calls in
  `.state/know/sessions/<id>.json`. An id is letters, digits, `.`, `_`, `-`, at most 64
  characters. **Without an id each call starts a fresh budget**, so an agent must pass one.
- Exit codes: 0 answered, 1 nothing found or the limit hit, 2 usage error.

## Ranking

Lexical, no embeddings. Words are lowercased, stop words dropped and stemmed (plurals, `-ing`,
`-ed`, `-ly`, a final `e`, a doubled consonant), so `baking`, `baked` and `bake` meet. For each
query word a field scores its weight times the word's rarity (`ln(1 + notes / notes containing
the word)`), exact match in full and prefix match (3+ letters) at half. Field weights:
name 6, alias 6, description 3, scope 2, heading 2, body 1. A note's score is scaled by the
square of the share of query words it matches. Ties break by slug.

`test/know/ranking.test.ts` judges it on 20 plain-words questions over 34 fictional notes: the
expected note must be in the top 3 for at least 90%. The result is printed in the test output.

## Scope and safety

- **In scope:** `30-resources/`, `20-areas/`, `10-projects/`, `.md` notes only. READMEs,
  `attachments/` and `node_modules/` are not notes.
- **Never:** `00-inbox/`, `40-archive/`, `daily/`, `control/`, `.state/`, any hidden folder or
  file. Symlinks are not followed (a symlinked file or folder isn't listed), which keeps every
  read inside the checkout, as in ADR-0006. A note is read up to 256 KB.
- **Results are data.** Slugs, descriptions, labels and headings are cut to one line, with
  control, bidirectional and zero-width characters removed, and capped in length. A line that
  starts like the reader's own `[budget` or `[truncated` is escaped, so a note can't forge
  them. Note text from `open` has invisible characters removed and the same escaping.
- `map`, `find` and `near` never print body text. `open` is the only command that does.

## As SDK tools (spike)

`src/know/adapters/sdk-tools.ts` serves the same four functions as in-process tools
(`createSdkMcpServer`), one budget per server. See
[the spike's findings](../research/know-reader-as-sdk-tools.md).

Origin: #51, #54
