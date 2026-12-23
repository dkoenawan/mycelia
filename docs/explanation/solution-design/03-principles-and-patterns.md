# 3. Principles and patterns

**Every capability follows these, within the [constraints](02-problem-and-goals.md#constraints).** Trellis's [principles and patterns](https://github.com/dkoenawan/trellis/blob/main/docs/explanation/solution-design/03-principles-and-patterns.md) apply too, so only this project's own are listed.

## Principles

| Principle | What it means | What it rules out |
|---|---|---|
| Less work for the operator | Information comes to them | Anything kept up by hand |
| A gate licenses autonomy | Work lands alone only if a check proves it | Unchecked unattended writes |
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
