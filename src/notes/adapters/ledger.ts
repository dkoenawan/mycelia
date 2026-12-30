// Ledger (DES-017): .state/ingest-inbox/ledger.jsonl, JSON Lines, append-only,
// synced after each append. Read for ask ownership, strikes and recovery.
import { existsSync, readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import type { ResearchStats } from "./research.ts";

export type Outcome = "drafted" | "ingested" | "stale" | "dropped" | "held" | "failed" | "recovered";

export interface RunStartRecord {
  event: "run-start";
  run: string;
  provider: string;
}

export interface ItemRecord {
  event: "item";
  run: string;
  item: string;
  sha256: string;
  outcome: Outcome;
  reason?: string;
  /** True for failures that count toward the 3-strike ask (DES-016). */
  strike?: boolean;
  /** The draft this record is about (#96): written, landed, or refused as out of date. */
  draft?: string;
  /** The first note written, kept for the Notion connector's one-resource view. */
  resource?: string;
  /** Every note this capture produced (one capture, one to five notes). */
  resources?: string[];
  /** Side asks raised while ingesting: an overlap addition or a branch proposal. */
  asksRaised?: string[];
  /** Model calls per stage (plan, search, place, fold, draft, review). */
  stageCalls?: Record<string, number>;
  /** Research for a thin capture (#53): searches, pages, queries dropped, timeout. Counts only, never a query. */
  research?: ResearchStats;
  /** Fragment or thing, per planned topic: the decision and the reason it was given. */
  scopes?: { topic: string; decision: string; reason: string }[];
  /** First principles the capture's how-tos rest on (#73): reused, written, or left as an open link. */
  principles?: { slug: string; outcome: "reused" | "written" | "open"; reason: string; findings?: string[] }[];
  /** Existing notes that gained or moved a link to a principle's explanation. */
  linked?: string[];
  /** Notes an existing note was folded into, and the archived earlier versions. */
  folds?: string[];
  foldArchives?: string[];
  targets?: string[];
  archived?: string;
  /** Set by `know migrate apply` (#54): the plan action this record applied. */
  migrated?: string;
  ask?: string;
  /** A hold's findings: what the last review or check found, one line each (#66). */
  findings?: string[];
  asksArchived?: string[];
  reads?: number;
  denied?: number;
  injectionSuspected?: boolean;
  /** Tokens, cost and the number of calls, summed over every model call for this item. */
  usage?: Record<string, number>;
}

export interface RunEndRecord {
  event: "run-end";
  run: string;
  counts: Record<string, number>;
  skippedHeld: number;
  targetsExcluded: number;
  preflightMs: number;
  exit: number;
}

export type LedgerRecord = RunStartRecord | ItemRecord | RunEndRecord;

export class Ledger {
  readonly file: string;
  private cache: LedgerRecord[];

  constructor(file: string) {
    this.file = file;
    this.cache = Ledger.readAll(file);
  }

  static readAll(file: string): LedgerRecord[] {
    if (!existsSync(file)) return [];
    const out: LedgerRecord[] = [];
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const v: unknown = JSON.parse(line);
        if (v && typeof v === "object" && "event" in v) out.push(v as LedgerRecord);
      } catch {
        // a torn last line from a crash; ignore it
      }
    }
    return out;
  }

  records(): readonly LedgerRecord[] {
    return this.cache;
  }

  async append(rec: LedgerRecord): Promise<void> {
    const fh = await open(this.file, "a");
    try {
      await fh.writeFile(`${JSON.stringify(rec)}\n`);
      await fh.datasync();
    } finally {
      await fh.close();
    }
    this.cache.push(rec);
  }

  itemRecords(item: string): ItemRecord[] {
    return this.cache.filter((r): r is ItemRecord => r.event === "item" && r.item === item);
  }

  hasIngested(item: string, sha: string): boolean {
    return this.itemRecords(item).some((r) => r.outcome === "ingested" && r.sha256 === sha);
  }

  /** The ingester created this ask (REQ-002, D5). */
  ownsAsk(askRel: string): boolean {
    return this.cache.some((r) => r.event === "item" && r.ask === askRel);
  }

  /** Consecutive counted failures, newest first, up to the first other outcome (DES-016). */
  strikes(item: string): number {
    let n = 0;
    for (const r of [...this.itemRecords(item)].reverse()) {
      if (r.outcome !== "failed") break;
      if (r.strike) n++;
    }
    return n;
  }

  lastFailureReason(item: string): string | undefined {
    return [...this.itemRecords(item)].reverse().find((r) => r.outcome === "failed")?.reason;
  }
}
