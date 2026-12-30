// The run over the captures (DES-001, DES-002), on a write session of src/notes:
// draft what is waiting, land what was approved, drop what wasn't wanted, and close
// with the daily summary. The loop here writes drafts only; src/capture's engine lands
// or drops what the operator decided, under the same lock (#96).
import path from "node:path";
import { CantStart, EXIT, isThin, itemLink, LEDGER_REL, LockHeld, ProviderUnavailable, RunAbort, type OpenAsk, type WriteSession } from "../../notes/index.ts";
import type { Draft } from "./draft.ts";
import { select, type CaptureItem } from "./item.ts";
import type { CaptureContext, CaptureItems, DailyLog, DraftStore } from "./ports.ts";
import { dropItem, holdItem, landDraft, processItem, type ItemOutcome } from "./process.ts";

export const START_CUTOFF_MS = 40 * 60 * 1000;

function summaryBlock(time: string, outcomes: ItemOutcome[]): string {
  const done = outcomes.filter((x): x is Exclude<ItemOutcome, { kind: "network-deferred" }> => x.kind !== "network-deferred");
  const n = (k: string): number => done.filter((x) => x.kind === k).length;
  const counts = (["drafted", "dropped"] as const).filter((k) => n(k) > 0).map((k) => (k === "drafted" ? `${String(n(k))} ready for review, ` : `${String(n(k))} dropped, `)).join("") + `${String(n("ingested"))} ingested, `;
  const lines = [`## Inbox ingestion (${time} UTC)`, "", `- ${counts}${String(n("held"))} held, ${String(n("failed"))} failed`];
  const resources = done.flatMap((x) => (x.kind === "ingested" ? x.resources.map((r) => `[[${path.posix.basename(r, ".md")}]]`) : []));
  const asks = done.flatMap((x) => (x.kind === "held" ? [x.ask] : x.kind === "failed" && x.ask ? [x.ask] : [])).map((a) => `[[${path.posix.basename(a, ".md")}]]`);
  if (resources.length > 0) lines.push(`- Resources: ${resources.join(", ")}`);
  if (asks.length > 0) lines.push(`- Asks: ${asks.join(", ")}`);
  if (n("failed") > 0) lines.push(`- Failures: see the ledger, \`${LEDGER_REL}\``);
  for (const x of done) {
    const denied = x.record.denied ?? 0;
    if (denied === 0 && !x.record.injectionSuspected) continue;
    const link = x.kind === "ingested" && x.resource ? `[[${path.posix.basename(x.resource, ".md")}]]` : itemLink(x.record.item);
    const why = [denied > 0 ? `blocked tool calls: ${String(denied)}` : "", x.record.injectionSuspected ? "possible injection" : ""].filter(Boolean).join("; ");
    lines.push(`- Needs a look: ${link} (${why})`);
  }
  return `${lines.join("\n")}\n`;
}

export interface CloseResult {
  /** Outcomes decided at close: deferred network holds (D12). */
  late: ItemOutcome[];
  exit: number;
}

/** One open run over the captures: process, land, drop, then close. */
export class CaptureRun {
  readonly started: Date;
  readonly outcomes: ItemOutcome[] = [];
  /** Held items the run skipped at selection; recorded in run-end. */
  skippedHeld = 0;
  readonly items: CaptureItems;
  /** Drafts waiting for review. */
  readonly drafts: DraftStore;
  private exit: number = EXIT.ok;
  private thin = 0;
  private readonly session: WriteSession;
  private readonly ctx: CaptureContext;
  private readonly daily: DailyLog;
  private readonly time: string;

  /** `time` is when the run started, as the daily summary shows it. */
  constructor(o: { session: WriteSession; items: CaptureItems; drafts: DraftStore; daily: DailyLog; time: string }) {
    this.session = o.session;
    this.started = o.session.started;
    this.items = o.items;
    this.drafts = o.drafts;
    this.daily = o.daily;
    this.time = o.time;
    this.ctx = { ...o.session.ctx, items: o.items, review: o.drafts };
  }

  /** The open asks as the run has them now. */
  get asks(): readonly OpenAsk[] {
    return this.ctx.asks;
  }

  private async unit(work: () => Promise<ItemOutcome>): Promise<ItemOutcome> {
    this.session.heartbeat();
    const out = await work();
    this.outcomes.push(out);
    return out;
  }

  /** Draft one capture. Throws ProviderUnavailable or RunAbort to stop the run. */
  process(item: CaptureItem): Promise<ItemOutcome> {
    return this.unit(() => {
      if (item.classification.kind === "supported" && isThin(item.classification.text)) this.thin++;
      return processItem(this.ctx, item);
    });
  }

  /** Land a draft the operator approved. Throws RunAbort to stop the run. */
  land(item: CaptureItem, draft: Draft): Promise<ItemOutcome> {
    return this.unit(() => landDraft(this.ctx, item, draft));
  }

  /** Archive a capture the operator dropped. Throws RunAbort to stop the run. */
  drop(item: CaptureItem, reason: string): Promise<ItemOutcome> {
    return this.unit(() => dropItem(this.ctx, item, reason));
  }

  /** Record that the run was stopped (ProviderUnavailable, RunAbort): exit 4, deferred items stay eligible. */
  markAborted(): void {
    this.exit = EXIT.abort;
  }

  /** Resolve deferred network holds, write the daily block, and end the session. */
  async close(): Promise<CloseResult> {
    const late: ItemOutcome[] = [];
    try {
      const deferred = this.outcomes.filter((x): x is Extract<ItemOutcome, { kind: "network-deferred" }> => x.kind === "network-deferred");
      if (this.exit !== EXIT.abort && deferred.length > 0) {
        if (deferred.length >= 2 && deferred.length === this.thin) {
          this.ctx.log(`ERROR: every thin item (${String(this.thin)}) failed to connect; treating it as a network outage. No asks raised; the items stay eligible.`);
          this.exit = EXIT.abort;
        } else {
          for (const d of deferred) {
            const out = await holdItem(this.ctx, d.item, { reason: "fetch-failed", failures: d.failures });
            this.outcomes.push(out);
            late.push(out);
          }
        }
      }
      const failed = this.outcomes.some((x) => x.kind === "failed" && x.record.reason !== "changed-during-run");
      if (this.exit === EXIT.ok && failed) this.exit = EXIT.itemFailed;
      // Daily summary (DES-018): only when at least one item was processed (REQ-029, REQ-030).
      if (this.outcomes.some((x) => x.kind !== "network-deferred")) await this.daily.append(this.ctx.runDate, summaryBlock(this.time, this.outcomes));
      return { late, exit: this.exit };
    } finally {
      await this.dispose();
    }
  }

  /** End the session with what was done so far. close() calls it; a second call does nothing. */
  dispose(): Promise<void> {
    const counts: Record<string, number> = {};
    for (const x of this.outcomes) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
    return this.session.end({ exit: this.exit, counts, skippedHeld: this.skippedHeld });
  }
}

export interface DraftRunOptions {
  /** Opens the run. Throws CantStart, LockHeld or RunAbort. */
  open: () => Promise<CaptureRun>;
  now: () => Date;
  log: (msg: string) => void;
  /** Runs before each capture and once at the end, under the run's lock: decisions made meanwhile land here (#95). */
  between?: ((run: CaptureRun) => Promise<void>) | undefined;
}

/** One drafting run: open, select, process each, close (#21 DES-001). Returns the exit code. */
export async function draftCaptures(o: DraftRunOptions): Promise<number> {
  const { now, log } = o;
  let run: CaptureRun;
  try {
    run = await o.open();
  } catch (e) {
    if (e instanceof CantStart) {
      log(`ERROR: ${e.message}`);
      return EXIT.cantStart;
    }
    if (e instanceof LockHeld) {
      log(`ERROR: ${e.message}. Nothing was changed.`);
      return EXIT.locked;
    }
    if (e instanceof RunAbort) return EXIT.abort; // recovery hit operator edits; the session raised the ask
    throw e;
  }
  try {
    // Select (DES-004). A capture whose draft is waiting for review isn't drafted again.
    const waiting = new Set<string>();
    const items = await run.items.list();
    for (const i of items) if (await run.drafts.current(i)) waiting.add(i.name);
    const sel = select(items.filter((i) => !waiting.has(i.name)), run.asks);
    run.skippedHeld = sel.skippedHeld;
    if (waiting.size > 0) log(`${String(waiting.size)} draft(s) waiting for review`);
    const guarded = async (work: () => Promise<unknown>): Promise<boolean> => {
      try {
        await work();
        return true;
      } catch (e) {
        if (e instanceof ProviderUnavailable || e instanceof RunAbort) {
          log(`ERROR: stopping the run (${e.name}): ${e.message}. No strike recorded; remaining items stay eligible.`);
          run.markAborted();
          return false;
        }
        throw e;
      }
    };
    const between = (): Promise<void> => o.between?.(run) ?? Promise.resolve();
    let going = true;
    if (sel.deferred > 0) log(`${String(sel.deferred)} eligible item(s) left for later runs (10 per run)`);
    for (const item of sel.selected) {
      if (now().getTime() - run.started.getTime() >= START_CUTOFF_MS) {
        log("40 minutes have passed; leaving the remaining items for the next run");
        break;
      }
      going = await guarded(async () => {
        await between();
        // It may have been dropped or changed since this run listed it.
        if ((await run.items.sha(item)) === item.sha) await run.process(item);
      });
      if (!going) break;
    }
    if (going) await guarded(between);
    return (await run.close()).exit;
  } finally {
    await run.dispose();
  }
}
