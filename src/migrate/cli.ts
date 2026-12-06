// `mycelia know migrate plan | apply` (#54). Called by the know group.
//
//   plan                       read the vault, write .state/know/migrate-plan.yaml (the one write)
//   apply [--dry-run] [--only <slug>]
//                              apply the edited plan, one entry at a time
//
// Exit codes: 0 done; 1 an entry was held, blocked or failed (the rest ran); 2 usage, an invalid plan,
// or the ingester can't start; 3 the ingester holds its lock; 4 stopped (model unavailable, or a
// file was edited after an interrupted run). Never runs git add or commit.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ProviderUnavailable, type AgentProvider } from "../ingest/agent/provider.ts";
import type { ResearchPort } from "../ingest/research.ts";
import { LockHeld } from "../ingest/lock.ts";
import { EXIT as INGEST_EXIT, RunAbort } from "../ingest/run.ts";
import { CantStart, openIngestSession } from "../ingest/session.ts";
import { readIndex } from "../know/adapters/disk.ts";
import { checkIndex } from "../know/application/check.ts";
import { VaultIndex } from "../ingest/vault.ts";
import { utcDate } from "../lib/dates.ts";
import { applyEntry, ARCHIVE_NOTES_DIR, type EntryResult } from "./apply.ts";
import { buildPlan, planFile, readPreviousPlan, summarise, writePlan } from "./plan.ts";
import { parsePlan, PLAN_REL, type MigrationPlan, type PlanEntry } from "./model.ts";

export const EXIT = { ok: 0, entries: 1, usage: 2, locked: INGEST_EXIT.locked, stopped: INGEST_EXIT.abort } as const;

export const USAGE = [
  "usage: mycelia know migrate <command>",
  `  plan                          propose an action per resource note; writes only ${PLAN_REL}`,
  "  apply [--dry-run] [--only <slug>]",
  "                                apply the edited plan one entry at a time; --dry-run prints every write",
].join("\n");

export interface MigrateDeps {
  root: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The model. Only built when something needs it. */
  provider?: (() => AgentProvider) | undefined;
  now?: (() => Date) | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  /** Test seam: runs after each applied operation. */
  onApplyStep?: ((i: number) => Promise<void> | void) | undefined;
  /** Test seam: replaces the web research the session would build. */
  research?: ResearchPort | undefined;
}

async function defaultProvider(): Promise<AgentProvider> {
  const { ClaudeCodeProvider } = await import("../ingest/agent/claude-code.ts");
  return new ClaudeCodeProvider();
}

const existingFolders = (root: string): Set<string> => new Set(readIndex(root).folders.map((f) => f.path.replace(/^30-resources\//, "")));

async function cmdPlan(args: string[], deps: MigrateDeps): Promise<number> {
  if (args.length > 0) { deps.err("usage: mycelia know migrate plan"); return EXIT.usage; }
  let provider: AgentProvider | null = null;
  const lazy: AgentProvider = {
    name: "lazy",
    preflight: () => Promise.resolve(),
    run: async (req) => {
      provider ??= deps.provider ? deps.provider() : await defaultProvider();
      return provider.run(req);
    },
  };
  try {
    const plan = await buildPlan({ root: deps.root, provider: lazy, previous: readPreviousPlan(deps.root), log: (m) => { deps.out(m); } });
    const file = await writePlan(deps.root, plan);
    for (const l of summarise(plan)) deps.out(l);
    deps.out(`wrote ${path.relative(deps.root, file)}; edit it, then \`mycelia know migrate apply --dry-run\``);
    return EXIT.ok;
  } catch (e) {
    if (e instanceof ProviderUnavailable) { deps.err(`know migrate: the model is unavailable (${e.message}); the plan wasn't written`); return EXIT.stopped; }
    throw e;
  }
}

/** What an entry will write, from the plan alone. The text of a rebuilt or rewritten note is the model's, so it isn't shown. */
export function describeEntry(e: PlanEntry, date: string, owner?: PlanEntry): string[] {
  const archive = `${ARCHIVE_NOTES_DIR}/${e.slug}-${date}.md`;
  // A merge writes where its owner will be (moves run first), not where the merged note was.
  const at = e.action === "merge" && owner ? owner : e;
  const folder = at.to !== undefined ? `30-resources/${at.to}` : at.path.split("/").slice(0, -1).join("/");
  const lines = [`${e.action} ${e.slug} (${e.why})`];
  switch (e.action) {
    case "keep": lines.push("  no change"); break;
    case "move": lines.push(`  move ${e.path} -> 30-resources/${e.to ?? ""}/${e.slug}.md`, "  rewrite the hubs of both folders"); break;
    case "retire":
      lines.push(`  move ${e.path} -> ${archive}`, e.redirect ? `  point links to [[${e.slug}]] at [[${e.redirect}]]` : "  refuse if any note links to it", "  rewrite its folder's hub");
      break;
    default:
      if (e.action === "merge") lines.push(`  read [[${e.merge_into ?? ""}]] and this note, write [[${e.merge_into ?? ""}]] again; point links to [[${e.slug}]] at it`);
      lines.push(
        `  source: ${e.capture !== undefined && e.action !== "merge" ? e.capture : e.path} (model-written text is not shown here)`,
        `  create ${folder}/${e.action === "merge" ? e.merge_into ?? "" : e.slug}.md${e.action === "split" ? " and the other notes the topics need" : ""}`,
        `  move the old note -> ${archive}${e.action === "merge" ? ` and ${ARCHIVE_NOTES_DIR}/${e.merge_into ?? ""}-${date}.md` : ""}`,
        "  rewrite the hubs, add area links, and raise an ask for anything the pipeline can't decide",
      );
      if (e.questions !== undefined) lines.push(...(e.questions.length > 0 ? ["  web search may be sent only these questions:", ...e.questions.map((q) => `    - ${q}`)] : ["  no web search will be sent"]));
  }
  return lines;
}

function printResult(r: EntryResult, deps: MigrateDeps): void {
  deps.out(`${r.status === "applied" || r.status === "already" || r.status === "kept" ? "ok" : r.status.toUpperCase()} ${r.action} ${r.slug}: ${r.status === "applied" ? "applied" : r.status}${r.reason ? ` (${r.reason})` : ""}`);
}

async function cmdApply(args: string[], deps: MigrateDeps): Promise<number> {
  let dryRun = false;
  let only: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--dry-run") dryRun = true;
    else if (a === "--only") { only = args[++i]; if (only === undefined) { deps.err(USAGE); return EXIT.usage; } }
    else if (a.startsWith("--only=")) only = a.slice("--only=".length);
    else { deps.err(USAGE); return EXIT.usage; }
  }
  const file = planFile(deps.root);
  if (!existsSync(file)) { deps.err(`know migrate: no plan at ${PLAN_REL}; run \`mycelia know migrate plan\` first`); return EXIT.usage; }
  const parsed = parsePlan(readFileSync(file, "utf8"), existingFolders(deps.root));
  if (!parsed.ok) {
    deps.err(`know migrate: the plan has ${String(parsed.problems.length)} problem(s); nothing was changed:`);
    for (const p of parsed.problems) deps.err(`  ${p}`);
    return EXIT.usage;
  }
  const plan: MigrationPlan = parsed.plan;
  if (only !== undefined && !plan.entries.some((e) => e.slug === only)) { deps.err(`know migrate: no entry for "${only}" in the plan`); return EXIT.usage; }
  const entries = plan.entries.filter((e) => only === undefined || e.slug === only);
  const now = deps.now ?? (() => new Date());

  if (dryRun) {
    deps.out(`dry run: nothing is written, nothing is sent to a model (${String(entries.length)} entr${entries.length === 1 ? "y" : "ies"})`);
    for (const b of plan.branches) deps.out(`new branch ${b.path}: a hub is created at 30-resources/${b.path}/${b.path.split("/").pop() ?? ""}.md`);
    for (const e of entries) for (const l of describeEntry(e, utcDate(now()), plan.entries.find((x) => x.slug === e.merge_into))) deps.out(l);
    return EXIT.ok;
  }

  const provider = deps.provider ? deps.provider() : await defaultProvider();
  const log = (m: string): void => { deps.out(m); };
  let session;
  try {
    session = await openIngestSession({ root: deps.root, provider, ...(deps.env ? { env: deps.env } : {}), now, log, signals: deps.provider === undefined });
  } catch (e) {
    if (e instanceof CantStart) { deps.err(`know migrate: ${e.message}`); return EXIT.usage; }
    if (e instanceof LockHeld) { deps.err(`know migrate: ${e.message} (the ingester holds its lock). Nothing was changed; wait for it, or pause the capture job.`); return EXIT.locked; }
    if (e instanceof RunAbort) { deps.err(`know migrate: ${e.message}`); return EXIT.stopped; }
    throw e;
  }
  const ctx = session.context;
  if (deps.onApplyStep) ctx.onApplyStep = deps.onApplyStep;
  if (deps.research) ctx.research = deps.research;
  const results: EntryResult[] = [];
  let stopped = false;
  try {
    for (const e of entries) {
      try {
        session.heartbeat();
        const r = await applyEntry({ ctx, plan, log }, e);
        results.push(r);
        printResult(r, deps);
      } catch (err) {
        if (err instanceof ProviderUnavailable || err instanceof RunAbort || err instanceof LockHeld) {
          deps.err(`know migrate: stopping (${err.name}): ${err.message}. Rerun \`apply\` to continue.`);
          stopped = true;
          break;
        }
        throw err;
      }
    }
  } finally {
    if (stopped) session.markAborted();
    await session.dispose();
  }
  const n = (s: string): number => results.filter((r) => r.status === s).length;
  deps.out(`know migrate apply: ${String(n("applied"))} applied, ${String(n("already"))} already done, ${String(n("kept"))} kept, ${String(n("held"))} held, ${String(n("blocked"))} blocked, ${String(n("failed"))} failed`);
  const vault = VaultIndex.build(deps.root);
  const findings = checkIndex(readIndex(deps.root), { resolves: (t) => vault.resolves(t) });
  deps.out(`know check afterwards: ${String(findings.length)} problem(s)${findings.length > 0 ? "; run `mycelia know check` to list them" : ""}`);
  if (stopped) return EXIT.stopped;
  return n("held") + n("blocked") + n("failed") > 0 ? EXIT.entries : EXIT.ok;
}

export function run(args: string[], deps: MigrateDeps): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "plan": return cmdPlan(rest, deps);
    case "apply": return cmdApply(rest, deps);
    default:
      deps.err(USAGE);
      return Promise.resolve(EXIT.usage);
  }
}
