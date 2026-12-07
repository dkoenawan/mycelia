# Reference: the quarterly focus

Each quarter, every pillar and secondary goal of the year's signed-off goals gets a status:
`focus`, `maintain` or `paused`. A `focus` line also gets a quarter target. **Paused is a
choice, not a failure**: no feature may report a paused goal as behind or failed.

Code: `src/focus/`. Run from the repository root as `npx mycelia focus …`. Origin: #38.

## Files

| File | What it is |
|---|---|
| `00-inbox/<year>-q<n>-focus.md` | The agent's proposal, `status: draft`. The operator edits and confirms it here |
| `01-vision/<year>-q<n>-focus.md` | The quarter's **confirmed focus**, `status: confirmed`. Other runners read this one |

Both are vault content and gitignored. `draft` refuses to write a path `git check-ignore` doesn't report as ignored.

## Layout

```markdown
## Pillars

- focus: Run a marathon > Endurance — target: 3 runs a week
- maintain: Run a marathon > Strength

## Secondary goals

- paused: Read 24 books
```

A pillar is written `<main goal centre> > <pillar name>`, a secondary goal as its text, both as in the year's goals.

## Commands

| Command | Does | Exit codes |
|---|---|---|
| `focus draft <year>-q<n>` | Proposes the quarter's focus from the year's signed-off goals. Statuses and targets carry over from the previous quarter's confirmed focus; with none, everything is `maintain`. Refuses over an existing draft | 0 saved · 1 refused · 2 usage or path not gitignored |
| `focus confirm <year>-q<n>` | Checks the inbox draft against the year's goals and, with no errors, writes it to `01-vision/` as `confirmed` and removes the draft | 0 confirmed · 1 refused, nothing changed |
| `focus show <year>-q<n>` | Prints the confirmed focus, one line per goal | 0 · 1 none confirmed |

Errors: a goal with no status, with more than one, or that isn't in the year's goals; a `focus` line with no target; a quarter that doesn't match the file. A quarter with nothing in focus is a warning.

The previous quarter's retro (#41) doesn't exist yet, so the proposal comes from the goals and the previous focus alone.

## Reading the focus from code

`currentFocus(root, { year, q })` in `src/focus/cli.ts` returns `{ none: false, focus }` or `{ none: true, reason }`. It reads only the confirmed note in `01-vision/`; drafts are never returned. Each entry is `{ label, status, target }`.
