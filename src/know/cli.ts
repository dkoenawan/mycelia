// The `know` command group: the composition root (ADR-0011). Called by the
// `mycelia` dispatcher:
//
//   mycelia know check     report problems against the note standard (changes nothing)
//   mycelia know hubs      rebuild each hub's generated children list
//   mycelia know migrate plan | apply   move a flat vault onto the note standard (#54)
//   mycelia know map [l1] | find "words" | near slug | open slug [heading]
//                          the bounded reader (#51); --session <id> keeps the budget across calls
//
// Exit codes: 0 clean; 1 problems found (check), a hub skipped (hubs), or a read
// that found nothing or hit the session limit; 2 usage error. Never runs git add or commit.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentProvider } from "../ingest/agent/provider.ts";
import type { ResearchPort } from "../ingest/research.ts";
import { VaultIndex } from "../ingest/vault.ts";
import { REPO_ROOT } from "../lib/paths.ts";
import { utcDate } from "../lib/dates.ts";
import { readIndex } from "./adapters/disk.ts";
import { loadSession, logMiss, saveSession, SESSION_ID } from "./adapters/session-store.ts";
import { KnowReader, newSession } from "./application/reader.ts";
import { checkIndex } from "./application/check.ts";
import { planHubs } from "./application/hubs.ts";

export const EXIT = { ok: 0, problems: 1, usage: 2 } as const;

export const USAGE = [
  "usage: mycelia know <command>",
  "  check    report problems against the note standard; changes nothing, exits 1 if any",
  "  hubs     rebuild each hub's children list between its markers",
  "  map [l1]              subjects and topics, labels only (cap 2,500 tokens)",
  '  find "words"          up to 8 notes, never their text (cap 500)',
  "  near slug             parent, siblings or children, related, links (cap 500)",
  "  open slug [heading]   one note, or its outline and first section (cap 2,500)",
  "  migrate plan          propose an action per resource note into .state/know/ (writes nothing else)",
  "  migrate apply [--dry-run] [--only <slug>]   apply the edited plan, one entry at a time",
  "  The four readers share a session budget of 12,000 tokens and 5 opens.",
  "  --session <id> (or MYCELIA_KNOW_SESSION) keeps it across calls; without one each call starts fresh.",
].join("\n");

export interface KnowDeps {
  /** The vault (the repository root). */
  root: string;
  /** Today, YYYY-MM-DD, for new hubs. */
  today: () => string;
  /** Session id for the reader's budget, or undefined for a one-call session. */
  session?: string | undefined;
  out: (line: string) => void;
  err: (line: string) => void;
  /** `migrate` only (#54): the model, the clock and the environment. Tests inject fakes; the CLI leaves them unset. */
  provider?: (() => AgentProvider) | undefined;
  now?: (() => Date) | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  onApplyStep?: ((i: number) => Promise<void> | void) | undefined;
  research?: ResearchPort | undefined;
}

export function defaultDeps(): KnowDeps {
  return { root: REPO_ROOT, today: () => utcDate(new Date()), session: process.env["MYCELIA_KNOW_SESSION"] || undefined, out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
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
  let id = deps.session;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--session") { id = args[++i]; if (id === undefined) { deps.err(USAGE); return EXIT.usage; } }
    else if (a.startsWith("--session=")) id = a.slice("--session=".length);
    else rest.push(a);
  }
  if (id !== undefined && !SESSION_ID.test(id)) { deps.err("know: a session id is letters, digits, . _ - and at most 64 characters"); return EXIT.usage; }
  const session = id === undefined ? newSession() : loadSession(deps.root, id);
  const reader = new KnowReader(readIndex(deps.root), session, (c, arg) => { logMiss(deps.root, id ?? "none", c, arg); });
  const reply =
    cmd === "map" ? reader.map(rest[0]) :
    cmd === "find" ? reader.find(rest.join(" ")) :
    cmd === "near" ? reader.near(rest[0] ?? "") :
    reader.open(rest[0] ?? "", rest.slice(1).join(" "));
  if (id !== undefined) saveSession(deps.root, id, session);
  deps.out(reply.text);
  return reply.kind === "ok" ? EXIT.ok : reply.kind === "usage" ? EXIT.usage : EXIT.problems;
}

/** Run one `know` subcommand. Returns the exit code. */
export function run(args: string[], deps: KnowDeps = defaultDeps()): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "check": return Promise.resolve(cmdCheck(rest, deps));
    case "hubs": return Promise.resolve(cmdHubs(rest, deps));
    case "map": case "find": case "near": case "open": return Promise.resolve(cmdRead(cmd, rest, deps));
    case "migrate": return import("../migrate/cli.ts").then((m) => m.run(rest, deps));
    default:
      deps.err(USAGE);
      return Promise.resolve(EXIT.usage);
  }
}
