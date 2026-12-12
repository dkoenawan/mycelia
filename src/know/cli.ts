// The `know` command group: the composition root (ADR-0011). Called by the
// `mycelia` dispatcher:
//
//   mycelia know check     report problems against the note standard (changes nothing)
//   mycelia know hubs      rebuild each hub's generated children list
//   mycelia know migrate plan | apply   move a flat vault onto the note standard (#54)
//   mycelia know ask "question"   the reader call (#66): a short answer citing the notes it used
//   mycelia know map [l1] | find "words" | near slug | open slug [heading]
//                          the reader's tools, one call each (#51)
//
// Exit codes: 0 clean; 1 problems found (check), a hub skipped (hubs), or a read
// that found nothing; 2 usage error; 4 the model is unavailable (ask). Never runs git add or commit.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AgentItemError, ProviderUnavailable, type AgentProvider } from "../ingest/agent/provider.ts";
import type { ResearchPort } from "../ingest/research.ts";
import { VaultIndex } from "../ingest/vault.ts";
import { REPO_ROOT } from "../lib/paths.ts";
import { utcDate } from "../lib/dates.ts";
import { readIndex } from "./adapters/disk.ts";
import { vaultAccessAt } from "../ingest/targets.ts";
import { askVault } from "./application/ask.ts";
import { KnowReader } from "./application/reader.ts";
import { checkIndex } from "./application/check.ts";
import { planHubs } from "./application/hubs.ts";

export const EXIT = { ok: 0, problems: 1, usage: 2, stopped: 4 } as const;

export const USAGE = [
  "usage: mycelia know <command>",
  "  check    report problems against the note standard; changes nothing, exits 1 if any",
  "  hubs     rebuild each hub's children list between its markers",
  '  ask "question"        the reader call: a short answer citing the notes it used (uses the model)',
  "  map [l1]              subjects and topics, labels only (cap 2,500 tokens)",
  '  find "words"          up to 8 notes, never their text (cap 500)',
  "  near slug             parent, siblings or children, related, links (cap 500)",
  "  open slug [heading]   one note whole, or one section of it",
  "  migrate plan          propose an action per resource note into .state/know/ (writes nothing else)",
  "  migrate apply [--dry-run] [--only <slug>]   apply the edited plan, one entry at a time",
].join("\n");

export interface KnowDeps {
  /** The vault (the repository root). */
  root: string;
  /** Today, YYYY-MM-DD, for new hubs. */
  today: () => string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** `ask` and `migrate` (#54, #66): the model, the clock and the environment. Tests inject fakes; the CLI leaves them unset. */
  provider?: (() => AgentProvider) | undefined;
  now?: (() => Date) | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  onApplyStep?: ((i: number) => Promise<void> | void) | undefined;
  research?: ResearchPort | undefined;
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

function cmdRead(cmd: "map" | "find" | "near" | "open", args: string[], deps: KnowDeps): number {
  const reader = new KnowReader(readIndex(deps.root));
  const reply =
    cmd === "map" ? reader.map(args[0]) :
    cmd === "find" ? reader.find(args.join(" ")) :
    cmd === "near" ? reader.near(args[0] ?? "") :
    reader.open(args[0] ?? "", args.slice(1).join(" "));
  deps.out(reply.text);
  return reply.kind === "ok" ? EXIT.ok : reply.kind === "usage" ? EXIT.usage : EXIT.problems;
}

async function cmdAsk(args: string[], deps: KnowDeps): Promise<number> {
  const question = args.join(" ").trim();
  if (question === "") { deps.err('usage: mycelia know ask "question"'); return EXIT.usage; }
  try {
    const provider = deps.provider ? deps.provider() : new (await import("../ingest/agent/claude-code.ts")).ClaudeCodeProvider();
    const r = await askVault(provider, vaultAccessAt(deps.root), [{ id: "q", text: question }]);
    const a = r.answers[0];
    deps.out(a?.answer ?? "(no answer)");
    for (const c of a?.cites ?? []) deps.out(`- ${c.slug}${c.heading ? ` (${c.heading})` : ""}`);
    return a && a.cites.length > 0 ? EXIT.ok : EXIT.problems;
  } catch (e) {
    if (e instanceof ProviderUnavailable) { deps.err(`know ask: the model is unavailable (${e.message})`); return EXIT.stopped; }
    if (e instanceof AgentItemError) { deps.err(`know ask: ${e.message}`); return EXIT.problems; }
    throw e;
  }
}

/** Run one `know` subcommand. Returns the exit code. */
export function run(args: string[], deps: KnowDeps = defaultDeps()): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "check": return Promise.resolve(cmdCheck(rest, deps));
    case "hubs": return Promise.resolve(cmdHubs(rest, deps));
    case "ask": return cmdAsk(rest, deps);
    case "map": case "find": case "near": case "open": return Promise.resolve(cmdRead(cmd, rest, deps));
    case "migrate": return import("../migrate/cli.ts").then((m) => m.run(rest, deps));
    default:
      deps.err(USAGE);
      return Promise.resolve(EXIT.usage);
  }
}
