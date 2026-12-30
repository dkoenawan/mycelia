// Keeps two pull runs apart (REQ-030). It isn't the drafting run's lock: a pull
// only saves captures, so it never has to wait for drafting to finish.
import path from "node:path";
import { acquireLock, type Lock } from "../../../../../src/notes/adapters.ts";
import { LockHeld } from "../../../../../src/notes/index.ts";
import { RunLocked, type PullLock, type RunLock } from "../../application/ports.ts";
import { PULL_STATE_DIR } from "./jsonl-ledger.ts";

export class FsPullLock implements PullLock {
  private readonly dir: string;
  private readonly log: (m: string) => void;
  private readonly held = new Set<Lock>();

  constructor(root: string, log: (m: string) => void) {
    this.dir = path.join(root, PULL_STATE_DIR);
    this.log = log;
  }

  async take(): Promise<RunLock> {
    try {
      const lock = await acquireLock(this.dir, new Date(), this.log);
      this.held.add(lock);
      return { release: () => { this.held.delete(lock); lock.release(); } };
    } catch (e) {
      if (e instanceof LockHeld) throw new RunLocked(e.message);
      throw e;
    }
  }

  /** Synchronous, for signal handlers. */
  releaseAll(): void {
    for (const l of this.held) l.release();
    this.held.clear();
  }
}
