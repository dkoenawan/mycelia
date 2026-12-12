# Privacy test

> Origin: #24

`integration/notion/test/privacy.test.ts` runs under `npm run check` and fails if a committed file holds a private value. The repository is public.

## Scope

| Scanned | Not scanned |
|---|---|
| `integration/`, `docs/` (Diataxis pages, ADRs, briefs, findings, trails, research), `README.md` | `docs/sessions/` (historical requirement records that quote the rules as text), `src/`, `control/`, `scripts/` |

## Patterns

| Name | Matches |
|---|---|
| UUID-shaped ID | 8-4-4-4-12 hex, dashes optional |
| Notion key prefix | `secret_` or `ntn_` followed by key characters |
| absolute home path | `/home/<name>`, `/Users/<name>`, `C:\Users\<name>`, not preceded by a path character (so `unix/home/relative` passes) |
| masculine pronoun | the masculine third-person pronouns; the operator is "they" |

## Allow-list

`ALLOWED` holds values that are deliberately public: the fictional test key and one third-party documentation page slug. Add to it only for a value that is not ours, with a comment saying why.

## Tests

- The scan test fails if any scanned file matches a pattern, and asserts that `docs/adr` is in the scanned set.
- The planted-string test proves each pattern fires on a planted value and stays quiet on the allow-listed key and on relative paths.
