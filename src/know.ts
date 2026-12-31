// The `know` command group (ADR-0011), called by the `mycelia` dispatcher. It only
// routes, and loads a command's module when that command runs:
//
//   mycelia know ask | map | find | near | open   src/ask
//   mycelia know check | hubs                     src/migrate/notes-cli.ts
//   mycelia know migrate plan | apply             src/migrate/cli.ts (#54)
//
// Exit codes: 0 clean; 1 problems found (check), a hub skipped (hubs), or a read
// that found nothing; 2 usage error; 4 the model is unavailable (ask). `migrate`
// has its own, in src/migrate/cli.ts. Never runs git add or commit.
import type { AskDeps } from "./ask/cli.ts";
import { utcDate } from "./lib/dates.ts";
import { REPO_ROOT } from "./lib/paths.ts";
import type { MigrateDeps } from "./migrate/cli.ts";
import type { CheckDeps } from "./migrate/notes-cli.ts";

const EXIT_USAGE = 2;

export const USAGE = [
  "usage: mycelia know <command>",
  "  check    report problems against the note standard; changes nothing, exits 1 if any",
  "  hubs     rebuild each hub's children list between its markers",
  '  ask "question"        the reader call: a short answer citing the notes it used (uses the model)',
  "  map [name]            areas and subjects, or what sits inside one of them or a note (cap 2,500 tokens)",
  '  find "words"          up to 8 notes, with their path, never their text (cap 800)',
  "  near slug             level, path, parent, next to it, inside it, related, links (cap 500)",
  "  open slug [heading]   one note whole, or one section of it",
  "  migrate plan          propose an action per resource note into .state/know/ (writes nothing else)",
  "  migrate plan --parents   propose a parent for each note and hub without one, into the same file",
  "  migrate apply [--dry-run] [--only <slug>]   apply the edited plan, one entry at a time, then its area notes",
].join("\n");

/** What the group's commands need. The model, the clock and the environment are for tests; the CLI leaves them unset. */
export interface KnowDeps extends AskDeps, CheckDeps, MigrateDeps {}

export function defaultDeps(): KnowDeps {
  return { root: REPO_ROOT, today: () => utcDate(new Date()), out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
}

/** Run one `know` subcommand. Returns the exit code. */
export async function run(args: string[], deps: KnowDeps = defaultDeps()): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "ask": case "map": case "find": case "near": case "open": return (await import("./ask/cli.ts")).run(cmd, rest, deps);
    case "check": case "hubs": return (await import("./migrate/notes-cli.ts")).run(cmd, rest, deps);
    case "migrate": return (await import("./migrate/cli.ts")).run(rest, deps);
    default:
      deps.err(USAGE);
      return EXIT_USAGE;
  }
}
