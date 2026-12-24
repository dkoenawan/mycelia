// Pull use case (DES-009, #97): the Notion channel in front of the capture core.
// Write back what became of rows saved earlier, then read new rows and save
// them. Drafting, review and filing are the core's, the same for every channel.
// All I/O goes through ports; never runs git.
import type { ItemEvent, SourceRow } from "../domain/capture.ts";
import { utcDate, utcStamp, utcTime } from "../domain/dates.ts";
import { selectWork } from "../domain/eligibility.ts";
import { nextStatus, outcomeToRecord, stopsNow } from "../domain/lifecycle.ts";
import { renderStoppedAsk, stoppedAskBase } from "../domain/stopped-ask.ts";
import { renderSummary } from "../domain/summary.ts";
import { canStart, type PreflightDeps } from "./preflight.ts";
import { RunLocked, SourceAuthRejected, SourceItemError, SourceUnavailable, type CaptureCore, type Clock, type PullLedger, type PullLock, type RunLock, type SourceInbox } from "./ports.ts";

export const EXIT = { ok: 0, itemFailed: 1, cantStart: 2, locked: 3, abort: 4 } as const;

export interface PullDeps extends PreflightDeps {
  core: CaptureCore;
  lock: PullLock;
  ledger: PullLedger;
  clock: Clock;
}

/** Stops the run: the source is unavailable. Nothing is recorded against remaining items. */
class Abort extends Error {
  override name = "Abort";
}

function why(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

class PullRun {
  private readonly d: PullDeps;
  private readonly inbox: SourceInbox;
  private readonly started: Date;
  private readonly run: string;
  private readonly runDate: string;
  /** Rows this run took from Notion, by outcome. */
  private readonly counts: Record<string, number> = {};
  private readonly asks: string[] = [];

  constructor(d: PullDeps, inbox: SourceInbox) {
    this.d = d;
    this.inbox = inbox;
    this.started = d.clock.now();
    this.run = utcStamp(this.started);
    this.runDate = utcDate(this.started);
  }

  private count(k: string): void {
    this.counts[k] = (this.counts[k] ?? 0) + 1;
  }

  /** Run a source call; outages and a rejected key stop the run. */
  private async source<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      if (e instanceof SourceUnavailable || e instanceof SourceAuthRejected) throw new Abort(why(e));
      throw e;
    }
  }

  private async record(e: Omit<ItemEvent, "run">, title: string): Promise<void> {
    await this.d.ledger.item({ ...e, run: this.run });
    const s = nextStatus(e);
    if (s) await this.source(() => this.inbox.setStatus(e.id, s.status, s.reason));
    this.d.log(`${e.outcome} ${title || e.id}${e.reason ? `: ${e.reason}` : ""}`);
  }

  /** Rows saved earlier whose status in Notion lags what became of them (REQ-013, REQ-020). */
  private async writeBack(rows: readonly SourceRow[]): Promise<void> {
    for (const row of rows) {
      const capture = this.d.ledger.captureOf(row.id);
      if (capture === null) continue;
      const e = outcomeToRecord(await this.d.core.stateOf(capture), row, this.d.ledger.events(row.id));
      if (e) await this.record({ id: row.id, capture, ...e }, row.title);
    }
  }

  private async pullFailure(row: SourceRow, reason: string): Promise<void> {
    if (!stopsNow(this.d.ledger.events(row.id))) {
      this.count("failed");
      await this.record({ id: row.id, capture: null, outcome: "failed", reason, strike: true }, row.title);
      return;
    }
    await this.d.ledger.item({ id: row.id, run: this.run, capture: null, outcome: "failed", reason, strike: true });
    const stem = await this.d.vault.uniqueAskStem(stoppedAskBase(this.runDate, row.title));
    const ask = await this.d.vault.writeAsk(stem, renderStoppedAsk({ stem, date: this.runDate, row, reason }));
    this.asks.push(ask);
    this.count("stopped");
    await this.record({ id: row.id, capture: null, outcome: "stopped", reason, ask }, row.title);
  }

  /** Read one row and save it. Saving the same row twice makes one capture, so a crash before the record only repeats it. */
  private async pull(row: SourceRow): Promise<void> {
    let name: string;
    try {
      const capture = await this.source(() => this.inbox.read(row));
      name = await this.d.core.save(row, capture);
    } catch (e) {
      if (e instanceof Abort) throw e;
      await this.pullFailure(row, e instanceof SourceItemError ? why(e) : `couldn't save the capture: ${why(e)}`);
      return;
    }
    await this.d.ledger.pulled(row.id, name);
    this.count("saved");
    await this.record({ id: row.id, capture: name, outcome: "saved" }, row.title);
  }

  async finish(exit: number): Promise<void> {
    if (Object.keys(this.counts).length > 0) {
      await this.d.vault.appendDaily(this.runDate, renderSummary({ time: utcTime(this.started), counts: this.counts, asks: this.asks }));
    }
    await this.d.ledger.runEnd({ counts: this.counts, pullMs: Math.max(0, this.d.clock.now().getTime() - this.started.getTime()), exit });
  }

  async process(): Promise<number> {
    this.d.ledger.startRun(this.run);
    const rows = await this.source(() => this.inbox.rowsNotIngested());
    await this.writeBack(rows);
    const cfg = await this.d.config.read();
    const sel = selectWork({ rows, instructionsId: cfg?.instructions_page_id ?? null, isPulled: (id) => this.d.ledger.isPulled(id), events: (id) => this.d.ledger.events(id) });
    if (sel.deferred > 0) this.d.log(`${String(sel.deferred)} eligible row(s) left for later runs (10 per run)`);
    for (const row of sel.rows) {
      if (sel.resumed.includes(row.id)) await this.record({ id: row.id, capture: null, outcome: "resumed" }, row.title);
      await this.pull(row);
    }
    return (this.counts["failed"] ?? 0) + (this.counts["stopped"] ?? 0) > 0 ? EXIT.itemFailed : EXIT.ok;
  }
}

/** One pull run. Returns the exit code (0-4, as for the ingester). */
export async function pullInbox(deps: PullDeps): Promise<number> {
  const ready = await canStart(deps);
  if (!ready.ok) {
    deps.log(`ERROR: ${ready.message}`);
    return EXIT.cantStart;
  }
  let lock: RunLock;
  try {
    lock = await deps.lock.take();
  } catch (e) {
    if (e instanceof RunLocked) {
      deps.log(`ERROR: ${why(e)}: another pull run is in progress. Nothing was changed.`);
      return EXIT.locked;
    }
    throw e;
  }
  const run = new PullRun(deps, ready.inbox);
  let exit: number;
  try {
    try {
      exit = await run.process();
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
      deps.log(`ERROR: stopping the run: ${e.message}. Completed items are kept; nothing was recorded against the rest.`);
      exit = EXIT.abort;
    }
    await run.finish(exit);
    return exit;
  } finally {
    lock.release();
  }
}
