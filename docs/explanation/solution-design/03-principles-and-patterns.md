# 3. Principles and patterns

**Every capability follows these, within the [constraints](02-problem-and-goals.md#constraints).** Trellis's [principles and patterns](https://github.com/dkoenawan/trellis/blob/main/docs/explanation/solution-design/03-principles-and-patterns.md) apply too.

## Principles

| Principle | What it means | What it rules out |
|---|---|---|
| Less work for the operator | The one rule: information comes to them | Anything kept up by hand |
| Structure comes first | It is decided before a feature relies on it ([D17](08-decisions.md)) | A capture channel with its own filing rules |
| A gate licenses autonomy | Work lands alone only if a check proves it | Unchecked unattended writes |
| Work writes back | Progress goes into the project or area note, a lesson into resources ([D3](08-decisions.md)) | A correction made twice |
| Failures are pushed | Problems arrive where the operator looks | A log nobody reads |
| Framework only | The repository holds structure, rules and code | An operator's notes or paths |
| Code confines an agent | Code sets what an agent can reach | Trusting an instruction |

## Patterns

**These known ideas shape the second brain.** None of them picks a tool.

| | Pattern | The idea | Here |
|---|---|---|---|
| **P1** | [PARA](https://fortelabs.com/blog/para/) | File by use: projects, areas, resources, archives | The frame for everything kept. Inbox, goals and daily notes sit beside it ([D18](08-decisions.md)) |
| **P2** | Knowledge graph | Notes are points and links are lines, as in Obsidian's graph | Notes link inside a branch, and more sparingly between branches. Agents read one step at a time |
| **P3** | Information architecture | One planned structure decides where knowledge sits and how it is found | **Open.** The first version is a tree: each note names one parent, up to an area ([D27](08-decisions.md)), with a hub page per branch ([D11](08-decisions.md)) |
| **P4** | Atomic notes | One note holds one topic | Each topic has one owning note |
| **P5** | [Diátaxis](https://diataxis.fr) | Tutorial, how-to, reference and explanation stay apart | Each resource note has one type |
| **P6** | Mandala Chart | One goal in the centre, with pillars and actions around it | Each main goal of the year |
