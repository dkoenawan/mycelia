// The filing engine behind the core's port (#95): the one file that opens a
// run over the captures. Everything that changes notes goes through the engine's own
// lock, journal, check and undo.
import path from "node:path";
import { acquireLock, buildNames, Journal, moveNoClobber, scanAsks, vaultFiles } from "../../notes/adapters.ts";
import { ARCHIVE_CAPTURE_DIR, EXIT, LockHeld, ProviderUnavailable, reparent, STATE_DIR, type AgentProvider } from "../../notes/index.ts";
import { newDraft } from "../application/draft.ts";
import { isHeld } from "../application/item.ts";
import type { FilingEngine } from "../application/ports.ts";
import type { ItemOutcome } from "../application/process.ts";
import type { CaptureRun } from "../application/run.ts";
import { staleDraft, type Decision, type DecisionResult, type ParentChange } from "../domain/outcome.ts";
import { FsDraftStore } from "./drafts.ts";
import { listCapture } from "./items.ts";
import { idOf } from "./names.ts";
import { openCaptureRun, preflightRun, runIngest } from "./run.ts";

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
    case "ingested": return { id, result: "landed", notes: out.resources.map(slug), changed: [...(out.record.folds ?? []), ...(out.record.linked ?? [])].map(slug), ...(out.record.pages ? { pages: out.record.pages.map(slug) } : {}) };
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

  private async applyIn(run: CaptureRun, decisions: readonly Decision[]): Promise<DecisionResult[]> {
    const results: DecisionResult[] = [];
    for (const d of decisions) {
      const item = (await listCapture(this.o.root)).find((i) => idOf(i.name) === d.id);
      if (!item) {
        results.push({ id: d.id, result: "refused", reason: "it is no longer in the capture folder" });
        continue;
      }
      if (d.action === "drop") {
        results.push(toResult(d.id, await run.drop(item, d.reason)));
        continue;
      }
      const draft = await run.drafts.current(item);
      // The approval names one draft. Any other text was never seen by the operator.
      if (draft?.id === d.draft) results.push(toResult(d.id, await run.land(item, draft)));
      else results.push({ id: d.id, result: "refused", reason: draft ? staleDraft(draft.id) : "it has no draft to approve now" });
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
    const run = await this.patiently(() => openCaptureRun({ root, provider: noModel, now, log, env: env ?? process.env, signals: signals ?? false }));
    if (run === "busy") return "busy";
    try {
      const results = await this.applyIn(run, decisions);
      await run.close();
      return results;
    } catch (e) {
      run.markAborted();
      throw e;
    } finally {
      await run.dispose();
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
      await new FsDraftStore(root).remove(item.name);
      const vault = buildNames(root);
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

  async setParent(c: ParentChange): Promise<{ ok: true; draft: string } | { ok: false; reason: string } | "busy"> {
    const { root, now, log } = this.o;
    const stateDir = path.join(root, STATE_DIR);
    const lock = await this.patiently(() => acquireLock(stateDir, now(), log));
    if (lock === "busy") return "busy";
    try {
      if (new Journal(root, stateDir).read() !== null) return "busy";
      const drafts = new FsDraftStore(root);
      const item = (await listCapture(root)).find((i) => idOf(i.name) === c.id);
      const draft = item ? await drafts.current(item) : null;
      // Read again under the lock: a run may have finished since it was looked up.
      if (draft?.id !== c.draft) return { ok: false, reason: draft ? staleDraft(draft.id) : "it has no draft now" };
      const files = vaultFiles(root);
      const r = reparent(draft.composed, files.notes().notes, (rel) => files.read(rel), c.note, c.parent, draft.runDate);
      if (!r.ok) return r;
      const next = newDraft({ ...draft, composed: r.composed });
      await drafts.save(next);
      return { ok: true, draft: next.id };
    } finally {
      lock.release();
    }
  }

  /** True when a run has something to do: a capture to draft, or an interrupted run to undo. */
  private async work(): Promise<boolean> {
    const { root } = this.o;
    if (new Journal(root, path.join(root, STATE_DIR)).read() !== null) return true;
    const drafts = new FsDraftStore(root);
    const asks = await scanAsks(root);
    for (const i of await listCapture(root)) if (!isHeld(i, asks) && !(await drafts.current(i))) return true;
    return false;
  }

  /** Forget drafts whose capture was deleted from the folder by hand. */
  private async prune(): Promise<void> {
    const drafts = new FsDraftStore(this.o.root);
    const here = new Set((await listCapture(this.o.root)).map((i) => i.name));
    for (const n of await drafts.items()) if (!here.has(n)) await drafts.remove(n);
  }

  async draft(decisions: boolean, between: (apply: (d: readonly Decision[]) => Promise<DecisionResult[]>) => Promise<void>): Promise<number> {
    const { root, now, log, env, signals } = this.o;
    await this.prune();
    if (!decisions && !(await this.work())) return EXIT.ok; // no ledger lines from an idle job that runs all day
    const exit = await runIngest({ root, provider: this.o.provider(), now, log, env: env ?? process.env, signals: signals ?? false, between: (run) => between((d) => this.applyIn(run, d)) });
    if (exit !== EXIT.locked) return exit;
    log("the run in progress will draft what is waiting");
    return EXIT.ok;
  }

  /** Can a drafting run start? Changes nothing. */
  preflight(): Promise<number> {
    return preflightRun(this.o.root, this.o.provider(), this.o.log);
  }
}
