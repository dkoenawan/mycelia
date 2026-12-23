# 2. Problem, goals and constraints

**A second brain that needs constant input is more work than it saves.** Unwatched scheduled agents fail quietly or drift.

The four goals are suggestions (proposed).

| | Goal | How to check it |
|---|---|---|
| **G1** | A capture becomes a linked note without the operator filing it | A week of captures ends up as notes, and only asks are left to answer (proposed) |
| **G2** | The year's goals and the quarter's focus steer the work | Every plan or piece of research names a goal in focus (proposed) |
| **G3** | The vault grows where a goal needs it, and the operator only trims | One project reaches gaps, research and a plan without the operator starting each step (proposed) |
| **G4** | Failures reach the operator | A broken scheduled job shows in the inbox within a day (proposed) |

It will not:

- act outside the vault without the operator's decision
- grow every area evenly: goals and focus decide
- commit an operator's notes, jobs or paths, or need a fork per instance
- use a database or a proprietary store
- depend on Obsidian plugins
- run agents that advance the operator's code projects, which is left to Trellis (proposed)
- ship a terminal app (proposed)

## Constraints

**The design cannot change these, and every capability works within them.**

| | Constraint |
|---|---|
| **C1** | No cost beyond the operator's Claude subscription. An API key stays optional (proposed) |
| **C2** | Reviewing what Mycelia does takes the operator at most one hour a week (proposed) |
| **C3** | It runs on Linux, macOS and Windows under WSL, with Node.js 22.18 or later and go-task |
| **C4** | The framework's repository is public, so nothing of an operator's goes into it |
| **C5** | The vault is plain Markdown that can be read without Mycelia |
