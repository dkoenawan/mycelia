// Opens a run over the captures in a vault: the write session of src/notes with the
// capture folder, the drafts and the daily note behind their ports.
import { utcTime } from "../../lib/dates.ts";
import { openWriteSession, writePreflight, type SessionOptions } from "../../notes/adapters.ts";
import { CantStart, EXIT, type AgentProvider } from "../../notes/index.ts";
import { CaptureRun, draftCaptures } from "../application/run.ts";
import { dailyLog } from "./daily.ts";
import { FsDraftStore } from "./drafts.ts";
import { captureItems } from "./items.ts";

/** Throws CantStart, LockHeld or RunAbort, as openWriteSession does. */
export async function openCaptureRun(o: SessionOptions): Promise<CaptureRun> {
  const session = await openWriteSession(o);
  return new CaptureRun({ session, items: captureItems(o.root), drafts: new FsDraftStore(o.root), daily: dailyLog(o.root), time: utcTime(session.started) });
}

export interface RunOptions {
  root: string;
  provider: AgentProvider;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  log?: (msg: string) => void;
  /** Runs before each capture and once at the end, under the run's lock: decisions made meanwhile land here (#95). */
  between?: (run: CaptureRun) => Promise<void>;
  /** Install SIGINT/SIGTERM handlers that release the lock (the CLI does; tests don't). */
  signals?: boolean;
}

/** One drafting run over the vault at `root`. Returns the exit code. */
export function runIngest(o: RunOptions): Promise<number> {
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  return draftCaptures({
    open: () => openCaptureRun({ root: o.root, provider: o.provider, env: o.env ?? process.env, now, log, signals: o.signals ?? false }), now, log, between: o.between,
  });
}

/** Can a drafting run start? Changes nothing. Returns the exit code. */
export async function preflightRun(root: string, provider: AgentProvider, log: (msg: string) => void): Promise<number> {
  try {
    const pre = await writePreflight(root, provider);
    for (const w of pre.targets.warnings) log(`WARN: ${w}`);
    log(`preflight ok: ${String(pre.targets.targets().length)} areas and projects, provider ${provider.name} ready`);
    return EXIT.ok;
  } catch (e) {
    if (e instanceof CantStart) {
      log(`ERROR: ${e.message}`);
      return EXIT.cantStart;
    }
    throw e;
  }
}
