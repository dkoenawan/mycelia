# 2. Problem, goals and constraints

**The operator learns a lot from books, videos and social media, then forgets it, because it has no structure and is hard to reach.** Notes spread over several tools make it worse. A second brain that needs constant input is more work than it saves, and unwatched agents fail quietly.

G5 comes first. G1 to G4 are suggestions.

| | Goal | How to check it |
|---|---|---|
| **G5** | What the operator learned is structured and easy to find again | Ask about something learned a month ago, and the answer cites its note (proposed) |
| **G1** | A capture becomes a linked note without the operator filing it | A week of captures ends up as linked notes, with only questions left to answer (proposed) |
| **G2** | The year's goals and the quarter's focus steer the work | Every plan or piece of research names a goal in focus (proposed) |
| **G3** | The vault grows where a goal needs it, and the operator only trims | One project gets gaps, research and a plan without a prompt for each step (proposed) |
| **G4** | Failures reach the operator | A broken scheduled job shows in the inbox within a day (proposed) |

It will not:

- act outside the vault without the operator's decision
- grow every area evenly: goals and focus decide
- commit an operator's notes, jobs or paths, or need a fork per instance
- use a database or a proprietary store
- depend on Obsidian plugins
- run agents that advance the operator's code projects, which is left to [Trellis](https://github.com/dkoenawan/trellis), which builds software ([D15](08-decisions.md))
- ship a terminal app (proposed, [D16](08-decisions.md))

## Constraints

| | Constraint |
|---|---|
| **C1** | No cost beyond the operator's Claude subscription. An API key stays optional |
| **C2** | Reviewing what Mycelia does takes the operator at most one hour a week for now. It may grow |
| **C3** | It runs on Linux, macOS and Windows under WSL, with Node.js 22.18 or later and go-task |
| **C4** | The framework's repository is public, so nothing of an operator's goes into it |
| **C5** | The vault is plain Markdown that can be read without Mycelia |
