// The filing engine behind the core's port (#95): the one file that opens an
// ingest session. Everything that changes notes goes through the engine's own
// lock, journal, check and undo.
import path from "node:path";
import { ProviderUnavailable, type AgentProvider } from "../../ingest/agent/provider.ts";
import { ARCHIVE_CAPTURE_DIR, scanAsks } from "../../ingest/asks.ts";
import { isHeld, listCapture } from "../../ingest/capture.ts";
import { Journal, moveNoClobber } from "../../ingest/journal.ts";
import { LockHeld, acquireLock } from "../../ingest/lock.ts";
import { DraftStore } from "../../ingest/review.ts";
import { EXIT, STATE_DIR, runIngest, type ItemOutcome } from "../../ingest/run.ts";
import { openIngestSession, type IngestSession } from "../../ingest/session.ts";
import { VaultIndex } from "../../ingest/vault.ts";
import type { FilingEngine } from "../application/ports.ts";
import type { Decision, DecisionResult } from "../domain/outcome.ts";
import { idOf } from "./names.ts";

export interface EngineOptions {
  root: string;
  /** Built only when something has to be drafted: landing a draft calls no model. */
  provider: () => AgentProvider;
  now: () => Date;
  log: (m: string) => void;
  env?: NodeJS.ProcessEnv;
  signals?: boolean;
  /** How long to wait for a short-lived lock before calling the engine busy. */
  patienceMs?: number;
}

/** Landing a draft writes what was already drafted and approved, so it has no model to call. */
const noModel: AgentProvider = {
  name: "none",
  preflight: () => Promise.resolve(),
  run: () => Promise.reject(new ProviderUnavailable("landing a draft calls no model")),
};

const slug = (rel: string): string => path.posix.basename(rel, ".md");

function toResult(id: string, out: ItemOutcome): DecisionResult {
  switch (out.kind) {
    case "ingested": return { id, result: "landed", notes: out.resources.map(slug), changed: [...(out.record.folds ?? []), ...(out.record.linked ?? [])].map(slug) };
    case "dropped": return { id, result: "dropped" };
    case "stale": return { id, result: "redraft", reason: out.reason };
    case "failed": return { id, result: "redraft", reason: out.record.reason ?? "it failed its final check" };
    default: return { id, result: "refused", reason: "nothing was filed" };
  }
}

export class IngestEngine implements FilingEngine {
  private readonly o: EngineOptions;

  constructor(o: EngineOptions) {
    this.o = o;
  }

  private async applyIn(session: IngestSession, decisions: readonly Decision[]): Promise<DecisionResult[]> {
    const results: DecisionResult[] = [];
    for (const d of decisions) {
      const item = (await listCapture(this.o.root)).find((i) => idOf(i.name) === d.id);
      if (!item) {
        results.push({ id: d.id, result: "refused", reason: "it is no longer in the capture folder" });
        continue;
      }
      if (d.action === "drop") {
        results.push(toResult(d.id, await session.drop(item, d.reason)));
        continue;
      }
      const draft = await session.drafts.current(item);
      // The approval names one draft. Any other text was never seen by the operator.
      if (draft?.id === d.draft) results.push(toResult(d.id, await session.land(item, draft)));
      else results.push({ id: d.id, result: "refused", reason: draft ? `that draft is out of date: the current one is ${draft.id}` : "it has no draft to approve now" });
    }
    return results;
  }

  private async patiently<T>(f: () => Promise<T>): Promise<T | "busy"> {
    const until = Date.now() + (this.o.patienceMs ?? 3000);
    for (;;) {
      try {
        return await f();
      } catch (e) {
        if (!(e instanceof LockHeld)) throw e;
        if (Date.now() >= until) return "busy";
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  async apply(decisions: readonly Decision[]): Promise<DecisionResult[] | "busy"> {
    const { root, now, log, env, signals } = this.o;
    const session = await this.patiently(() => openIngestSession({ root, provider: noModel, now, log, env: env ?? process.env, signals: signals ?? false }));
    if (session === "busy") return "busy";
    try {
      const results = await this.applyIn(session, decisions);
      await session.close();
      return results;
    } catch (e) {
      session.markAborted();
      throw e;
    } finally {
      await session.dispose();
    }
  }

  async reopen(id: string): Promise<"ok" | "busy"> {
    const { root, now, log } = this.o;
    const stateDir = path.join(root, STATE_DIR);
    const lock = await this.patiently(() => acquireLock(stateDir, now(), log));
    if (lock === "busy") return "busy";
    try {
      // An interrupted run has to be undone first, by the next run, before any of its files move.
      if (new Journal(root, stateDir).read() !== null) return "busy";
      const item = (await listCapture(root)).find((i) => idOf(i.name) === id);
      if (!item) return "ok";
      await new DraftStore(root).remove(item.name);
      const vault = VaultIndex.build(root);
      for (const a of (await scanAsks(root)).filter((x) => x.item === item.name)) {
        const stem = vault.uniqueStem(slug(a.rel), [a.rel]);
        await moveNoClobber(path.join(root, a.rel), path.join(root, ARCHIVE_CAPTURE_DIR, `${stem}.md`));
        vault.add(`${ARCHIVE_CAPTURE_DIR}/${stem}.md`);
      }
      return "ok";
    } finally {
      lock.release();
    }
  }

  /** True when a run has something to do: a capture to draft, or an interrupted run to undo. */
  private async work(): Promise<boolean> {
    const { root } = this.o;
    if (new Journal(root, path.join(root, STATE_DIR)).read() !== null) return true;
    const drafts = new DraftStore(root);
    const asks = await scanAsks(root);
    for (const i of await listCapture(root)) if (!isHeld(i, asks) && !(await drafts.current(i))) return true;
    return false;
  }

  /** Forget drafts whose capture was deleted from the folder by hand. */
  private async prune(): Promise<void> {
    const drafts = new DraftStore(this.o.root);
    const here = new Set((await listCapture(this.o.root)).map((i) => i.name));
    for (const n of await drafts.items()) if (!here.has(n)) await drafts.remove(n);
  }

  async draft(decisions: boolean, between: (apply: (d: readonly Decision[]) => Promise<DecisionResult[]>) => Promise<void>): Promise<number> {
    const { root, now, log, env, signals } = this.o;
    await this.prune();
    if (!decisions && !(await this.work())) return EXIT.ok; // no ledger lines from an idle job that runs all day
    const exit = await runIngest({ root, provider: this.o.provider(), now, log, env: env ?? process.env, signals: signals ?? false, between: (s) => between((d) => this.applyIn(s, d)) });
    if (exit !== EXIT.locked) return exit;
    log("the run in progress will draft what is waiting");
    return EXIT.ok;
  }

  /** Can a drafting run start? Changes nothing. */
  preflight(): Promise<number> {
    return runIngest({ root: this.o.root, provider: this.o.provider(), log: this.o.log, preflightOnly: true });
  }
}
