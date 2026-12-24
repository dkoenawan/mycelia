# 3. Principles and patterns

**Every capability follows these, within the [constraints](02-problem-and-goals.md#constraints).** Trellis's [principles and patterns](https://github.com/dkoenawan/trellis/blob/main/docs/explanation/solution-design/03-principles-and-patterns.md) apply too.

## Principles

| Principle | What it means | What it rules out |
|---|---|---|
| Less work for the operator | The one rule: information comes to them | Anything kept up by hand |
| Structure comes first | It is decided before a feature relies on it ([D17](08-decisions.md)) | A capture channel with its own filing rules |
| PARA is the frame | What is kept is a project, area, resource or archived. Inbox, goals and daily notes sit beside ([D18](08-decisions.md)) | Filing by source or by tool |
| A gate licenses autonomy | Work lands alone only if a check proves it | Unchecked unattended writes |
| Work writes back | Progress goes into the project or area note, a lesson into resources ([D3](08-decisions.md)) | A correction made twice |
| Failures are pushed | Problems arrive where the operator looks | A log nobody reads |
| Framework only | The repository holds structure, rules and code | An operator's notes or paths |
| Code confines an agent | Code sets what an agent can reach | Trusting an instruction |

## Patterns

| | Pattern | Here |
|---|---|---|
| **P1** | All or nothing | Journal the writes, check, roll back on failure |
| **P2** | Write, then a separate review | A second call reviews each note |
| **P3** | Ask in the inbox | The operator's choices wait as notes, and the run goes on |
| **P4** | Draft, then confirm | Goals and focus count once confirmed |
| **P5** | One unit per run | A job takes the next item by a fixed rule, records it in a ledger, and undoes and records a failure |
