# Reference: the `mycelia` command

`mycelia` is the one entry point for mycelia's runtime commands. Each runtime feature is a
subcommand group of it. Taskfile is for installation only (install, dependencies, area
bootstrap, doctor and the `check:node` gate), so runtime commands aren't Taskfile targets.
See [ADR-0010](../adr/0010-taskfile-install-only-and-the-mycelia-command.md).

## Running it

From the repository root, after `task deps:node`:

| Form | Notes |
|---|---|
| `npx mycelia <group> <command> [args]` | Resolves the repository's own `bin`. No setup |
| `npm run mycelia -- <group> <command> [args]` | The `mycelia` script in `package.json` |
| `mycelia <group> <command> [args]` | After `npm link`, which puts `mycelia` on PATH |
| `node src/mycelia.ts <group> <command> [args]` | The same entry point through Node. Used where an exact command is needed, such as the goal-setting session's permission rule |

## Groups

| Group | Commands | Reference |
|---|---|---|
| `capture` | `save`, `status [<id>]`, `revise <id>`, `set-parent <id>@<draft>`, `decide`, `draft [--preflight]` | [Capture](capture.md) |
| `goals` | `show <year>`, `validate <path>`, `session <year> [--continue]`, `save-draft <year> [<json>]`, `save-draft <year> --over <code>`, `sign-off <year> [--draft <code>]`, `trace <year> […]`, `links <year>` | [Year-goals note format](year-goals/format.md#commands) |
| `focus` | `draft <year>-q<n>`, `confirm <year>-q<n>`, `show <year>-q<n>` | [Quarterly focus](quarterly-focus.md) |
| `know` | `check`, `hubs`, `ask "question"`, `map [name]`, `find "words"`, `near slug`, `open slug [heading]`, `migrate plan [--parents]`, `migrate apply [--dry-run] [--only slug]` | [Note format](note-format.md#mycelia-know-check), [Vault reader](know-reader.md), [Migration](know-migrate.md) |

`mycelia`, `mycelia help`, `mycelia --help` or `mycelia -h` prints the groups.
`mycelia <group>` with no command prints that group's commands.

`task ingest-inbox` and `task ingest-inbox:preflight` are older names for `mycelia capture draft`
and its `--preflight`. `task notion:setup`, `task notion:pull` and `task notion:pull:preflight` aren't
`mycelia` groups. They go when the Notion pull is retired (#78).

## Exit codes

| Code | Meaning |
|---|---|
| The group's own | A group's exit code is passed through unchanged. For `capture`: see [its reference](capture.md#exit-codes). For `goals`: 0 success, 1 refused, 2 usage error or can't start, 3 the draft isn't the one named by `--over` or `--draft`. For `know`: 0 clean, 1 problems found, a hub skipped, or a read or ask that found nothing, 2 usage error, 4 the model is unavailable (`ask`) |
| 2 | Usage error from the dispatcher: no group, `help`, or an unknown group |
| 3 | An unexpected failure in a group (an uncaught error). The stack is printed to stderr, after `mycelia: unexpected failure`, which tells it from a group's own 3 |

## How groups are wired

- **Code.** `src/mycelia.ts` holds `GROUPS`, a map from group name to `{ summary, load }`.
  `load` imports the group's module lazily, so only the named group is loaded. The module
  exports `run(args: string[]): Promise<number>` and returns its exit code rather than
  calling `process.exit`.
- **Tests.** `dispatch(argv, groups?, err?)` is exported, so a group's routing and exit
  codes are tested under `task check:node` without starting a process.
  `test/mycelia.test.ts` covers the dispatcher.

Origin: #36, #50, #51, #95, #122
