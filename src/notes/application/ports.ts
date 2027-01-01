// What the application needs from outside: the vault's files, the journal and ledger
// that make a change safe, the web, and a model.
//
// Agent-provider seam (DES-009, ADR-0007). Every model-driven step goes through
// AgentProvider; #19 adds providers and configuration behind it.
import type { JournalFile, JournalMeta, PlanOp, Txn } from "../domain/change.ts";
import type { KnowIndex } from "../domain/model.ts";
import type { VaultIndex } from "../domain/names.ts";
import type { ItemRecord, LedgerRecord, OpenAsk, ResearchStats } from "../domain/record.ts";

/** Reads the vault. Paths are relative to its root. Writes go through the journal. */
export interface VaultFiles {
  /** Resources, areas and projects, read fresh on every call. */
  notes(): KnowIndex;
  /** A file's text. Throws when it can't be read. */
  read(rel: string): string;
  /** True for a file or a folder. */
  exists(rel: string): boolean;
  /** SHA-256 of a file's bytes, or null when there is no such file. */
  hash(rel: string): Promise<string | null>;
  /** The open asks in the inbox. Reads frontmatter only (REQ-002). */
  asks(): Promise<OpenAsk[]>;
}

/** A file's text, or null when it can't be read. */
export function readOrNull(files: Pick<VaultFiles, "read">, rel: string): string | null {
  try {
    return files.read(rel);
  } catch {
    return null;
  }
}

/** An area or project a note can be filed under. */
export interface Target {
  slug: string;
  kind: "area" | "project";
  relPath: string;
  description: string;
}

export interface TargetIndex {
  targets(): Target[];
  bySlug(slug: string): Target | undefined;
  vaultAccess(): VaultAccess;
}

/** One transaction at a time, undone as a whole (DES-015). */
export interface JournalPort {
  /** Hash everything, back up pre-images, and write the journal. Applies nothing. */
  begin(meta: JournalMeta, plan: PlanOp[]): Promise<Txn>;
  /** Apply in plan order. `onStep(i)` runs after each operation. */
  apply(txn: Txn, onStep?: (i: number) => Promise<void> | void): Promise<void>;
  /** Append the ledger record first, then drop the journal. */
  commit(appendLedger: () => Promise<void>): Promise<void>;
  /** Undo every operation. Throws RollbackConflict, touching nothing, when a file was edited since. */
  rollback(journal: JournalFile): Promise<void>;
}

/** The append-only ledger (DES-017). */
export interface LedgerPort {
  append(rec: LedgerRecord): Promise<void>;
  itemRecords(item: string): ItemRecord[];
  /** A run created this ask (REQ-002, D5). */
  ownsAsk(askRel: string): boolean;
  /** Consecutive counted failures, newest first (DES-016). */
  strikes(item: string): number;
}

/** "connection": the network or the host is down. "http": the page answered and can't be used. */
export type FetchLevel = "connection" | "http";

export interface SourcesResult {
  /** Cleaned text per fetched URL, in order. */
  sources: { url: string; text: string }[];
  failures: { url: string; error: string; level: FetchLevel }[];
}

export interface WebPort {
  /** Fetch the first few pages of `urls` as text. Private addresses are refused. */
  fetch(urls: readonly string[]): Promise<SourcesResult>;
}

export interface ResearchRequest {
  /** What each planned topic must answer. */
  topics: readonly { title: string; questions: readonly string[] }[];
  /** What the capture leaves unanswered. */
  openQuestions: readonly string[];
}

export interface ResearchedSource {
  url: string;
  text: string;
}

export interface ResearchResult {
  sources: ResearchedSource[];
  stats: ResearchStats;
  /** Tokens and cost of the search calls, summed. */
  usage: Record<string, number>;
  /** Model calls made. */
  calls: number;
}

export interface ResearchPort {
  /** What the research found, with its counts. `sources` is empty when none could be had. Never throws for "nothing found". */
  research(req: ResearchRequest): Promise<ResearchResult>;
}

export const emptyStats = (): ResearchStats => ({ rounds: 1, searches: 0, pages: 0, pagesFailed: 0, queriesDropped: 0, droppedReasons: [], timedOut: false });

/** The answer when there is nothing to search with, or nothing was found. */
export const foundNothing = (): ResearchResult => ({ sources: [], stats: emptyStats(), usage: {}, calls: 0 });

export const noResearch: ResearchPort = { research: () => Promise.resolve(foundNothing()) };

/** What every step that writes notes runs in: one run, holding the lock. */
export interface WriteContext {
  /** The vault. Only for adapters and migrate: the steps in notes read through `files`. */
  root: string;
  run: string;
  runDate: string;
  files: VaultFiles;
  /** The vault's names, kept in step with what the run writes. */
  vault: VaultIndex;
  targets: TargetIndex;
  asks: OpenAsk[];
  ledger: LedgerPort;
  journal: JournalPort;
  provider: AgentProvider;
  /** Where a thin source's questions go (#53). */
  research: ResearchPort;
  web: WebPort;
  log: (msg: string) => void;
  /** Test seam: runs after each applied operation. */
  onApplyStep?: (i: number) => Promise<void> | void;
  /** Test seam: runs after apply, before the re-hash and check. */
  afterApply?: () => Promise<void> | void;
}

/** One open write session: the lock is held, and an interrupted run is undone. */
export interface WriteSession {
  readonly ctx: WriteContext;
  readonly started: Date;
  /** Say the run is still alive, before each unit of work, so a long run keeps its lock. */
  heartbeat(): void;
  /** Write run-end and release a lock the session took. Only the first call does anything. */
  end(result: { exit: number; counts: Record<string, number>; skippedHeld: number }): Promise<void>;
}

/** The run can't start: exit 2, nothing changed (REQ-032, REQ-034). */
export class CantStart extends Error {
  override name = "CantStart";
}

/** Another run holds the lock: exit 3. */
export class LockHeld extends Error {
  override name = "LockHeld";
}

export type JsonSchema = Record<string, unknown>;

/** The pipeline step a call belongs to (#52, #53). Fakes dispatch on it; providers check its access against STAGE_ACCESS. */
export type Stage = "plan" | "search" | "read" | "place" | "fold" | "draft" | "review" | "parents";

/**
 * What a call may use besides its structured output: nothing, the vault, or the web. One value, so a
 * call with both can't be written (ADR-0006 amendment, ADR-0011 amendment #66). Vault paths are
 * absolute and realpath'd (DES-007).
 */
export type Access =
  | { kind: "none" }
  | { kind: "vault"; root: string; excluded: string[] }
  | { kind: "web"; maxSearches: number };
export type VaultAccess = Extract<Access, { kind: "vault" }>;
export const NO_ACCESS: Access = { kind: "none" };

/** The one kind of tool access each stage may be given; any stage may have none. */
export const STAGE_ACCESS: Record<Stage, Access["kind"]> = {
  plan: "none", search: "web", read: "vault", place: "none", fold: "none", draft: "none", review: "none", parents: "none",
};

export interface AgentRequest {
  stage: Stage;
  systemPrompt: string;
  userPrompt: string;
  outputSchema: JsonSchema;
  access: Access;
  maxTurns: number;
  timeoutMs: number;
}

/** Every provider calls this before it runs anything: a stage gets only the access its row allows. */
export function checkAccess(req: Pick<AgentRequest, "stage" | "access">): void {
  if (req.access.kind !== "none" && STAGE_ACCESS[req.stage] !== req.access.kind) {
    throw new Error(`refused: the ${req.stage} call may not have ${req.access.kind} tools`);
  }
}

export interface ToolCall {
  tool: string;
  path: string;
  allowed: boolean;
}

export interface AgentResult {
  /** Structured output when the provider returned one, else null (DES-012 parses rawText). */
  output: unknown;
  rawText: string;
  toolCalls: ToolCall[];
  usage: Record<string, number>;
}

export interface AgentProvider {
  readonly name: string;
  /** No vault writes. Throws ProviderNotReady with a message saying how to fix it. */
  preflight(): Promise<void>;
  run(req: AgentRequest): Promise<AgentResult>;
}

/** Preflight failed: exit 2, nothing changed (REQ-032). */
export class ProviderNotReady extends Error {
  override name = "ProviderNotReady";
}

/** Mid-run infrastructure fault (CLI crash, auth lost, rate or usage limit): exit 4, no strike (D12). */
export class ProviderUnavailable extends Error {
  override name = "ProviderUnavailable";
}

/** This item failed (timeout, turn cap, no result): strike counted (DES-016). */
export class AgentItemError extends Error {
  override name = "AgentItemError";
}
