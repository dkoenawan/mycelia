# 2. Problem, goals and constraints

**What the operator learns is scattered over many tools and forgotten.** The same goes for their projects and responsibilities, because keeping it all in order is a job in itself (proposed). Mycelia takes that work off them.

PARA (projects, areas, resources, archives) is the frame, with a vision above it, an inbox in front and a harness beneath ([the picture](04-functional-capabilities.md)). G1 is agreed. The other rows are suggestions.

| Part | What is wrong today | | Goal | How to check it |
|---|---|---|---|---|
| **Resources** | What they learn from books, videos and social media has no structure and is forgotten | **G1** | What they learned is easy to find again | Ask about something learned a month ago, and the answer cites its note (proposed) |
| **Projects** | Nothing links a project to the areas it serves, or notices what it lacks | **G2** | A project gets what it needs to finish | One gets gaps, research and a plan without a prompt for each step (proposed) |
| **Areas** | An area note starts empty, and little builds up in it | **G3** | Each area gathers what is known about that part of life | Each area gained a linked note in the last quarter (proposed) |
| **Archives** | A finished project leaves no record of what it achieved | **G4** | What is finished is out of the way with its history | Each finished project is archived with its outcome (proposed) |
| **Vision** | The vault grows from what is captured, not from what matters | **G5** | The year's goals and the quarter's focus steer the work | Every plan names a goal in focus (proposed) |
| **Inbox** | Filing is work | **G6** | The operator only decides and trims | A week of captures ends as linked notes, with only questions left (proposed) |
| **Harness** | Unwatched agents fail quietly or drift | **G7** | The model helps the operator grow, under control, and failures reach them | A broken job shows in the inbox within a day (proposed) |

It will not:

- act outside the vault without the operator's decision
- grow every area evenly: goals and focus decide
- commit an operator's notes, jobs or paths, or need a fork per instance
- use a database or a proprietary store
- depend on Obsidian plugins
- run agents that advance the operator's code projects, which is left to [Trellis](https://github.com/dkoenawan/trellis) ([D15](08-decisions.md))
- ship a terminal app (proposed, [D16](08-decisions.md))

## Constraints

| | Constraint |
|---|---|
| **C1** | No cost beyond the operator's Claude subscription. An API key stays optional |
| **C2** | Reviewing what Mycelia does takes the operator at most one hour a week for now. It may grow |
| **C3** | It runs on Linux, macOS and Windows under WSL, with Node.js 22.18 or later and go-task |
| **C4** | The framework's repository is public, so nothing of an operator's goes into it |
| **C5** | The vault is plain Markdown that can be read without Mycelia |
