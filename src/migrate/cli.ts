// `mycelia know migrate plan | apply` (#54). Called by the know group.
//
//   plan [--parents]           read the vault, write .state/know/migrate-plan.yaml (the one write)
//   apply [--dry-run] [--only <slug>]
//                              apply the edited plan, one entry at a time, then its area notes
//
// Exit codes: 0 done; 1 an entry was held, blocked or failed (the rest ran); 2 usage, an invalid plan,
// or the ingester can't start; 3 the ingester holds its lock; 4 stopped (model unavailable, or a
// file was edited after an interrupted run). Never runs git add or commit.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { utcDate } from "../lib/dates.ts";
import { buildNames, openWriteSession, readIndex } from "../notes/adapters.ts";
import { CantStart, checkIndex, EXIT as RUN_EXIT, LockHeld, ProviderUnavailable, RunAbort, type AgentProvider, type ResearchPort } from "../notes/index.ts";
import { applyArea, applyEntry, ARCHIVE_NOTES_DIR, type EntryResult } from "./apply.ts";
import { buildPlan, planFile, readPreviousPlan, summarise, writePlan } from "./plan.ts";
import { parsePlan, PLAN_REL, type MigrationPlan, type PlanArea, type PlanEntry } from "./model.ts";
import { buildParentsPlan, entryHash, inOrder, noteOf, notesFor, stepArea, stepParent, summariseParents, type Stepped } from "./parents.ts";

export const EXIT = { ok: 0, entries: 1, usage: 2, locked: RUN_EXIT.locked, stopped: RUN_EXIT.abort } as const;

export const USAGE = [
  "usage: mycelia know migrate <command>",
  `  plan                          propose an action per resource note; writes only ${PLAN_REL}`,
  "  plan --parents                propose a broader note for each note and hub without one, and nothing else",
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
  const { ClaudeCodeProvider } = await import("../notes/claude.ts");
  return new ClaudeCodeProvider();
}

const existingFolders = (root: string): Set<string> => new Set(readIndex(root).folders.map((f) => f.path.replace(/^30-resources\//, "")));

async function cmdPlan(args: string[], deps: MigrateDeps): Promise<number> {
  const parents = args[0] === "--parents";
  if (args.length > (parents ? 1 : 0)) { deps.err("usage: mycelia know migrate plan [--parents]"); return EXIT.usage; }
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
    const input = { root: deps.root, provider: lazy, previous: readPreviousPlan(deps.root), log: (m: string): void => { deps.out(m); } };
    const plan = await (parents ? buildParentsPlan(input) : buildPlan(input));
    const file = await writePlan(deps.root, plan);
    for (const l of parents ? summariseParents(plan) : summarise(plan)) deps.out(l);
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
    // describeStep says what it writes: that depends on the entries before it.
    case "set-parent": break;
    case "move": lines.push(`  move ${e.path} -> 30-resources/${e.to ?? ""}/${e.slug}.md`, "  rewrite the hubs of both folders"); break;
    case "retire":
      lines.push(`  move ${e.path} -> ${archive}`, e.redirect ? `  point links to [[${e.slug}]] at [[${e.redirect}]]` : "  refuse if any note links to it", e.parent ?? e.redirect ? `  notes inside it get the parent [[${e.parent ?? e.redirect ?? ""}]]` : "  notes inside it get its own parent", "  rewrite its folder's hub");
      break;
    default:
      if (e.action === "merge") lines.push(`  read [[${e.merge_into ?? ""}]] and this note, write [[${e.merge_into ?? ""}]] again; point links to [[${e.slug}]] at it`);
      lines.push(
        `  source: ${e.capture !== undefined && e.action !== "merge" ? e.capture : e.path} (model-written text is not shown here)`,
        `  create ${folder}/${e.action === "merge" ? e.merge_into ?? "" : e.slug}.md${e.action === "split" ? " and the other notes the topics need" : ""}`,
        `  move the old note -> ${archive}${e.action === "merge" ? ` and ${ARCHIVE_NOTES_DIR}/${e.merge_into ?? ""}-${date}.md` : ""}`,
        "  rewrite the hubs, add area links, and raise an ask for anything the pipeline can't decide",
      );
      if (e.parent !== undefined) lines.push(e.action === "merge" ? `  notes inside it get the parent [[${e.parent}]]` : `  its parent becomes [[${e.parent}]]`);
      if (e.questions !== undefined) lines.push(...(e.questions.length > 0 ? ["  web search may be sent only these questions:", ...e.questions.map((q) => `    - ${q}`)] : ["  no web search will be sent"]));
  }
  return lines;
}

/** What a set-parent entry or an area step will write, taken in memory after the steps before it. */
function describeStep(s: Stepped, date: string): string[] {
  if (!s.ok) return [`  WOULD BE BLOCKED: ${s.reason}`];
  const { before, after, moves, waiting } = s.step;
  const lines: string[] = [];
  const now = new Set(after.text.split("\n"));
  const old = new Set(before.text.split("\n"));
  for (const l of before.text.split("\n")) if (!now.has(l)) lines.push(`  - ${l.trimEnd()}`);
  for (const l of after.text.split("\n")) if (!old.has(l)) lines.push(`  + ${l.trimEnd()}`);
  if (lines.length > 0) lines.push(`  keep the earlier version in ${ARCHIVE_NOTES_DIR}/${before.slug}-${date}.md`);
  for (const m of moves) lines.push(`  move ${m.from} -> ${m.to}`);
  lines.push(...waiting.map((w) => `  ${w}`));
  if (lines.length === 0) lines.push("  no change");
  else if (before.kind === "resource") lines.push("  rewrite the hub lists it is on");
  return lines;
}

/** The dry run of a plan's parents: each step is taken in memory, so the next one sees it. */
function describeParents(root: string, plan: MigrationPlan, entries: readonly PlanEntry[], areas: readonly PlanArea[], date: string): string[] {
  let notes = notesFor(root, plan);
  const lines: string[] = [];
  const show = (head: string, sha: string, hash: string | null, s: Stepped, done: string): void => {
    const quiet = s.ok && s.step.after.text === s.step.before.text && s.step.moves.length === 0;
    lines.push(head, ...(hash === null || hash === sha || quiet ? describeStep(s, date) : [`  ${done}`]));
    if (s.ok && (hash === sha || hash === null)) notes = s.step.notes;
  };
  for (const e of entries) {
    const n = noteOf(notes, e);
    show(`set-parent ${e.slug} (${e.why})`, e.sha256, n ? entryHash(n) : null, n ? stepParent(notes, n, e) : { ok: false, reason: `${e.path} is gone` }, "the note isn't the one that was planned: applied already, or changed since");
  }
  for (const a of areas) {
    const n = notes.find((x) => x.path === a.path);
    show(`area ${a.slug} (${a.why})`, a.sha256, n ? entryHash(n) : null, stepArea(notes, a), "the area note isn't the one that was planned: applied already, or changed since");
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
  if (only !== undefined && ![...plan.entries, ...plan.areas].some((e) => e.slug === only)) { deps.err(`know migrate: no entry for "${only}" in the plan`); return EXIT.usage; }
  const entries = inOrder(notesFor(deps.root, plan), plan.entries).filter((e) => only === undefined || e.slug === only);
  const areas = plan.areas.filter((a) => only === undefined || a.slug === only);
  const now = deps.now ?? (() => new Date());

  if (dryRun) {
    deps.out(`dry run: nothing is written, nothing is sent to a model (${String(entries.length)} entr${entries.length === 1 ? "y" : "ies"}${areas.length > 0 ? `, ${String(areas.length)} area note(s)` : ""})`);
    for (const b of plan.branches) deps.out(`new branch ${b.path}: a hub is created at 30-resources/${b.path}/${b.path.split("/").pop() ?? ""}.md`);
    for (const e of entries.filter((x) => x.action !== "set-parent")) for (const l of describeEntry(e, utcDate(now()), plan.entries.find((x) => x.slug === e.merge_into))) deps.out(l);
    for (const l of describeParents(deps.root, plan, entries.filter((e) => e.action === "set-parent"), areas, utcDate(now()))) deps.out(l);
    return EXIT.ok;
  }

  const provider = deps.provider ? deps.provider() : await defaultProvider();
  const log = (m: string): void => { deps.out(m); };
  let session;
  try {
    session = await openWriteSession({ root: deps.root, provider, ...(deps.env ? { env: deps.env } : {}), now, log, signals: deps.provider === undefined });
  } catch (e) {
    if (e instanceof CantStart) { deps.err(`know migrate: ${e.message}`); return EXIT.usage; }
    if (e instanceof LockHeld) { deps.err(`know migrate: ${e.message} (the ingester holds its lock). Nothing was changed; wait for it, or pause the capture job.`); return EXIT.locked; }
    if (e instanceof RunAbort) { deps.err(`know migrate: ${e.message}`); return EXIT.stopped; }
    throw e;
  }
  const { ctx } = session;
  if (deps.onApplyStep) ctx.onApplyStep = deps.onApplyStep;
  if (deps.research) ctx.research = deps.research;
  const results: EntryResult[] = [];
  let stopped = false;
  try {
    const env = { ctx, plan, log };
    for (const step of [...entries.map((e) => () => applyEntry(env, e)), ...areas.map((a) => () => applyArea(env, a))]) {
      try {
        session.heartbeat();
        const r = await step();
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
    await session.end({ exit: stopped ? RUN_EXIT.abort : RUN_EXIT.ok, counts: {}, skippedHeld: 0 });
  }
  const n = (s: string): number => results.filter((r) => r.status === s).length;
  deps.out(`know migrate apply: ${String(n("applied"))} applied, ${String(n("already"))} already done, ${String(n("kept"))} kept, ${String(n("held"))} held, ${String(n("blocked"))} blocked, ${String(n("failed"))} failed`);
  const vault = buildNames(deps.root);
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
