// The `know` command group: the composition root (ADR-0011). Called by the
// `mycelia` dispatcher:
//
//   mycelia know check     report problems against the note standard (changes nothing)
//   mycelia know hubs      rebuild each hub's generated children list
//
// Exit codes: 0 clean; 1 problems found (check) or a hub skipped (hubs);
// 2 usage error. Never runs git add or commit.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { VaultIndex } from "../ingest/vault.ts";
import { REPO_ROOT } from "../lib/paths.ts";
import { utcDate } from "../lib/dates.ts";
import { readIndex } from "./adapters/disk.ts";
import { checkIndex } from "./application/check.ts";
import { planHubs } from "./application/hubs.ts";

export const EXIT = { ok: 0, problems: 1, usage: 2 } as const;

export const USAGE = [
  "usage: mycelia know <command>",
  "  check    report problems against the note standard; changes nothing, exits 1 if any",
  "  hubs     rebuild each hub's children list between its markers",
].join("\n");

export interface KnowDeps {
  /** The vault (the repository root). */
  root: string;
  /** Today, YYYY-MM-DD, for new hubs. */
  today: () => string;
  out: (line: string) => void;
  err: (line: string) => void;
}

export function defaultDeps(): KnowDeps {
  return { root: REPO_ROOT, today: () => utcDate(new Date()), out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function cmdCheck(args: string[], deps: KnowDeps): number {
  if (args.length > 0) { deps.err("usage: mycelia know check"); return EXIT.usage; }
  const index = readIndex(deps.root);
  const vault = VaultIndex.build(deps.root);
  const findings = checkIndex(index, { resolves: (t) => vault.resolves(t) });
  for (const f of findings) deps.out(`${f.path}: ${f.code}: ${f.message}`);
  const resources = index.notes.filter((n) => n.kind === "resource").length;
  deps.out(`know check: ${plural(resources, "resource note")}, ${plural(findings.length, "problem")}`);
  return findings.length > 0 ? EXIT.problems : EXIT.ok;
}

function cmdHubs(args: string[], deps: KnowDeps): number {
  if (args.length > 0) { deps.err("usage: mycelia know hubs"); return EXIT.usage; }
  const index = readIndex(deps.root);
  const read = (rel: string): string | null => {
    try { return readFileSync(path.join(deps.root, rel), "utf8"); } catch { return null; }
  };
  const writes = planHubs(index, read, deps.today());
  let skipped = 0;
  for (const w of writes) {
    if (w.text !== undefined) {
      const abs = path.join(deps.root, w.path);
      const tmp = `${abs}.tmp`;
      writeFileSync(tmp, w.text);
      renameSync(tmp, abs);
    }
    if (w.action === "skipped") { skipped++; deps.out(`${w.path}: skipped: ${w.reason ?? ""}`); }
    else if (w.action !== "unchanged") deps.out(`${w.path}: ${w.action}`);
  }
  deps.out(`know hubs: ${plural(writes.length, "hub")}, ${writes.filter((w) => w.action === "created").length} created, ${writes.filter((w) => w.action === "updated").length} updated, ${skipped} skipped`);
  return skipped > 0 ? EXIT.problems : EXIT.ok;
}

/** Run one `know` subcommand. Returns the exit code. */
export function run(args: string[], deps: KnowDeps = defaultDeps()): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "check": return Promise.resolve(cmdCheck(rest, deps));
    case "hubs": return Promise.resolve(cmdHubs(rest, deps));
    default:
      deps.err(USAGE);
      return Promise.resolve(EXIT.usage);
  }
}
