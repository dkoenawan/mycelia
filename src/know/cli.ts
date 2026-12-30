// The upkeep commands of the `know` group (ADR-0011), called by src/know.ts:
//
//   mycelia know check     report problems against the note standard (changes nothing)
//   mycelia know hubs      rebuild each hub's generated children list
//
// Exit codes: 0 clean; 1 problems found (check) or a hub skipped (hubs); 2 usage error.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildNames, readIndex } from "../notes/adapters.ts";
import { checkIndex } from "./application/check.ts";
import { planHubs } from "./application/hubs.ts";

const EXIT = { ok: 0, problems: 1, usage: 2 } as const;

export interface CheckDeps {
  /** The vault (the repository root). */
  root: string;
  /** Today, YYYY-MM-DD, for new hubs. */
  today: () => string;
  out: (line: string) => void;
  err: (line: string) => void;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function cmdCheck(args: string[], deps: CheckDeps): number {
  if (args.length > 0) { deps.err("usage: mycelia know check"); return EXIT.usage; }
  const index = readIndex(deps.root);
  const vault = buildNames(deps.root);
  const findings = checkIndex(index, { resolves: (t) => vault.resolves(t) });
  for (const f of findings) deps.out(`${f.path}: ${f.code}: ${f.message}`);
  const resources = index.notes.filter((n) => n.kind === "resource").length;
  deps.out(`know check: ${plural(resources, "resource note")}, ${plural(findings.length, "problem")}`);
  return findings.length > 0 ? EXIT.problems : EXIT.ok;
}

function cmdHubs(args: string[], deps: CheckDeps): number {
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

/** Run `check` or `hubs`. Returns the exit code. */
export function run(cmd: "check" | "hubs", args: string[], deps: CheckDeps): Promise<number> {
  return Promise.resolve(cmd === "check" ? cmdCheck(args, deps) : cmdHubs(args, deps));
}
