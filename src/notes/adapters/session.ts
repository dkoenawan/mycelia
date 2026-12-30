// The write session (#21 DES-001, D1): the one way to open a run that writes notes.
// Preflight, lock, run-start, undo of an interrupted run, and run-end. What a run
// does in between belongs to its module: src/capture lands captures, src/migrate
// applies a plan.
import { execFile } from "node:child_process";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { utcDate, utcStamp } from "../../lib/dates.ts";
import { itemStem, ownedAsks, renderAsk } from "../application/asks.ts";
import { CantStart, ProviderNotReady, type AgentProvider, type WriteContext, type WriteSession } from "../application/ports.ts";
import { RunAbort } from "../application/transact.ts";
import { RollbackConflict } from "../domain/change.ts";
import { CAPTURE_DIR, INBOX_DIR, LEDGER_REL, STATE_DIR } from "../domain/layout.ts";
import type { VaultIndex } from "../domain/names.ts";
import { EXIT } from "../domain/record.ts";
import { webPages } from "./fetch.ts";
import { Journal } from "./journal.ts";
import { Ledger } from "./ledger.ts";
import { acquireLock, type Lock } from "./lock.ts";
import { createResearch } from "./research.ts";
import { FlatTargetIndex } from "./targets.ts";
import { buildNames, scanAsks, vaultFiles } from "./vault-files.ts";

const execFileP = promisify(execFile);

/** Paths that must be gitignored before a run writes anything (REQ-034). */
const IGNORE_PROBES = [
  "00-inbox/capture/probe.md", "00-inbox/probe.md", "30-resources/probe.md", "40-archive/capture/probe.md",
  "40-archive/notes/probe.md", ".state/capture/drafts/probe.json", "20-areas/probe.md", "10-projects/probe.md", "daily/probe.md", LEDGER_REL,
];

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function gitIgnoreProbes(root: string): Promise<void> {
  try {
    const { stdout } = await execFileP("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root });
    if (stdout.trim() !== "true") return;
  } catch {
    return; // not a git work tree (or no git): nothing can be tracked
  }
  const tracked: string[] = [];
  for (const probe of IGNORE_PROBES) {
    try {
      await execFileP("git", ["check-ignore", "-q", "--no-index", probe], { cwd: root });
    } catch {
      tracked.push(probe);
    }
  }
  if (tracked.length > 0) {
    throw new CantStart(`these paths aren't gitignored, so the ingester could write a tracked file: ${tracked.join(", ")}. Restore the framework's .gitignore. Nothing was changed.`);
  }
}

export interface Preflight {
  vault: VaultIndex;
  targets: FlatTargetIndex;
}

/** Preflight steps 1-4 (DES-001). Writes nothing. Throws CantStart. */
export async function writePreflight(root: string, provider: AgentProvider): Promise<Preflight> {
  for (const [rel, what] of [[CAPTURE_DIR, "the capture folder"], ["20-areas", "the areas folder"], ["10-projects", "the projects folder"], [INBOX_DIR, "the inbox"]] as const) {
    if (!(await isDir(path.join(root, rel)))) throw new CantStart(`${rel}/ is missing (${what}). Restore it from the framework (git checkout -- ${rel}), then retry. Nothing was changed.`);
  }
  await gitIgnoreProbes(root);
  const vault = buildNames(root);
  const targets = await FlatTargetIndex.load(root, vault);
  if (targets.targets().length === 0) {
    throw new CantStart("no area or project notes to place captures under — run `task bootstrap-areas` (or create one in 20-areas/ or 10-projects/). Nothing was changed.");
  }
  try {
    await provider.preflight();
  } catch (e) {
    if (e instanceof ProviderNotReady) throw new CantStart(e.message);
    throw e;
  }
  return { vault, targets };
}

/** Raise one check-failed ask for an item whose recovery hit operator edits (DES-015). */
async function conflictAsk(root: string, ledger: Ledger, vault: VaultIndex, run: string, runDate: string, item: string, sha: string, files: string[]): Promise<void> {
  const asks = await scanAsks(root);
  if (ownedAsks(item, asks, ledger).length > 0 || asks.some((a) => a.item === item)) return;
  const stem = vault.uniqueStem(`${runDate}-ingest-${itemStem(item)}`);
  const rel = `${INBOX_DIR}/${stem}.md`;
  const content = renderAsk({ stem, created: runDate, updated: runDate, item, sha, details: { reason: "check-failed", interrupted: true, lastFailure: `these files changed after the interrupted run: ${files.join(", ")}` } });
  const fh = await open(path.join(root, rel), "wx");
  try {
    await fh.writeFile(content);
  } finally {
    await fh.close();
  }
  await ledger.append({ event: "item", run, item, sha256: sha, outcome: "held", reason: "check-failed", ask: rel });
}

export interface SessionOptions {
  root: string;
  provider: AgentProvider;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  log?: (msg: string) => void;
  /** A lock the caller already holds. The session uses it and never releases it. */
  lock?: Lock;
  /** A preflight the caller already ran before taking the lock. */
  preflight?: Preflight;
  /** Install SIGINT/SIGTERM handlers that release a lock the session took itself. */
  signals?: boolean;
}

/**
 * Open a session: preflight (unless given), lock (unless given), run-start,
 * recovery. Throws CantStart, LockHeld, or RunAbort when recovery hit operator
 * edits (after raising its ask and writing run-end).
 */
export async function openWriteSession(o: SessionOptions): Promise<WriteSession> {
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  const env = o.env ?? process.env;
  const started = now();
  const run = utcStamp(started);
  const runDate = utcDate(started);
  const pre = o.preflight ?? (await writePreflight(o.root, o.provider));
  const preflightMs = now().getTime() - started.getTime();
  if (!o.preflight) for (const w of pre.targets.warnings) log(`WARN: ${w}`);
  const stateDir = path.join(o.root, STATE_DIR);
  const ownsLock = !o.lock;
  const lock = o.lock ?? (await acquireLock(stateDir, started, log));
  let onSignal: ((sig: NodeJS.Signals) => void) | null = null;
  if (o.signals && ownsLock) {
    onSignal = (sig) => {
      lock.release();
      process.exit(sig === "SIGINT" ? 130 : 143);
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }
  const ledger = new Ledger(path.join(o.root, LEDGER_REL));
  const journal = new Journal(o.root, stateDir);
  const ctx: WriteContext = {
    root: o.root, run, runDate, files: vaultFiles(o.root), vault: pre.vault, targets: pre.targets, asks: [], ledger, journal, provider: o.provider,
    research: createResearch(o.root, o.provider, env, log), web: webPages(env), log,
  };
  let ended = false;
  const session: WriteSession = {
    ctx, started,
    heartbeat: () => { lock.refresh(now()); },
    async end({ exit, counts, skippedHeld }) {
      if (ended) return;
      ended = true;
      try {
        await ledger.append({ event: "run-end", run, counts, skippedHeld, targetsExcluded: pre.targets.excluded, preflightMs, exit });
      } finally {
        if (onSignal) {
          process.removeListener("SIGINT", onSignal);
          process.removeListener("SIGTERM", onSignal);
        }
        if (ownsLock) lock.release();
      }
    },
  };
  try {
    await ledger.append({ event: "run-start", run, provider: o.provider.name });
    // Recover (REQ-027).
    try {
      const recovered = await journal.recover((j) => ledger.itemRecords(j.item).some((r) => r.run === j.run && r.sha256 === j.itemSha && r.outcome !== "drafted"));
      if (recovered) {
        await ledger.append({ event: "item", run, item: recovered.item, sha256: recovered.itemSha, outcome: "recovered", reason: `rolled back an interrupted run (${recovered.run})` });
        log(`recovered ${recovered.item}: rolled back the interrupted run ${recovered.run}`);
        // The index was built before the rollback; files it undid are still listed, and files it restored are not.
        ctx.vault = buildNames(o.root);
      }
    } catch (e) {
      if (!(e instanceof RollbackConflict)) throw e;
      const j = journal.read();
      log(`ERROR: recovery stopped: ${e.message}`);
      if (j) await conflictAsk(o.root, ledger, pre.vault, run, runDate, j.item, j.itemSha, e.files);
      await session.end({ exit: EXIT.abort, counts: {}, skippedHeld: 0 });
      throw new RunAbort(`recovery stopped: ${e.message}`);
    }
    ctx.asks = await scanAsks(o.root);
    return session;
  } catch (e) {
    await session.end({ exit: EXIT.ok, counts: {}, skippedHeld: 0 });
    throw e;
  }
}
