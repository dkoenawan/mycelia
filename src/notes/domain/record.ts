// The records of a run, as the ledger keeps them (DES-017), and the asks it reads
// back from the inbox. The ledger's lines and an ask's frontmatter outlive a version,
// so a field here may be added but not renamed.

/** How a run that writes notes ended: its exit code, and `exit` in its run-end record. */
export const EXIT = { ok: 0, itemFailed: 1, cantStart: 2, locked: 3, abort: 4 } as const;

export interface OpenAsk {
  rel: string;
  item: string;
  sha: string;
  reason: string;
  created: string;
}

/** Every count of one research step, for the ledger. */
export interface ResearchStats {
  /** Always 1: a round is one pass over the questions, with no follow-up (#53). */
  rounds: number;
  searches: number;
  pages: number;
  pagesFailed: number;
  /** Queries code refused to send, by reason. The query text is never recorded. */
  queriesDropped: number;
  droppedReasons: string[];
  timedOut: boolean;
}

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
  /** New subject pages filed with the notes (#117). */
  pages?: string[];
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
  /** The parent that plan action named (#116). An entry counts as done only for the same one. */
  parent?: string;
  /** The hash of the note or area as a parents plan left it (a hub's without its list), so a later run can finish the same entry. */
  result?: string;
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
