// The ports of the capture core (#95). Channels call the use cases in
// use-cases.ts; the use cases reach the vault only through these. The run over the
// captures (run.ts, process.ts) has its own, at the end.
import type { WriteContext } from "../../notes/index.ts";
import type { CaptureStatus, Decision, DecisionResult, ParentChange } from "../domain/outcome.ts";
import type { Draft } from "./draft.ts";
import type { CaptureItem } from "./item.ts";

/** The capture folder. A name here is a capture's ID. */
export interface CaptureFolder {
  /** Every ID that is still in the folder or has landed. A dropped one isn't here, so it can be saved again. */
  known(): Promise<string[]>;
  /** The capture's text, or null when it isn't in the folder or isn't a text file. */
  read(id: string): Promise<string | null>;
  /** Creates the file. False when it already exists. */
  create(id: string, content: string): Promise<boolean>;
  /** Replaces the file, keeping the earlier version in the archive. */
  replace(id: string, content: string): Promise<void>;
  /** True when an area or project note has this slug. */
  targetExists(slug: string): Promise<boolean>;
}

/** What became of captures, and their drafts. */
export interface Outcomes {
  of(id: string): Promise<CaptureStatus | null>;
  /** Everything not landed or dropped: waiting, ready and stuck, oldest first. */
  open(): Promise<CaptureStatus[]>;
}

/** The filing engine: the only thing that changes notes. */
export interface FilingEngine {
  /** Apply decisions. Each is checked again against the exact draft. "busy" when a run holds the engine. */
  apply(decisions: readonly Decision[]): Promise<DecisionResult[] | "busy">;
  /** Send a capture back to be drafted: forget its draft and clear its hold. "busy" when a run holds the engine. */
  reopen(id: string): Promise<"ok" | "busy">;
  /** Put a note of a waiting draft under another parent, without a model. Gives the new draft's ID. "busy" when a run holds the engine. */
  setParent(c: ParentChange): Promise<{ ok: true; draft: string } | { ok: false; reason: string } | "busy">;
  /**
   * Draft what is waiting. Does nothing when nothing is, unless `decisions` says some are recorded.
   * `between` runs under the engine's own lock, with a way to apply decisions there.
   */
  draft(decisions: boolean, between: (apply: (d: readonly Decision[]) => Promise<DecisionResult[]>) => Promise<void>): Promise<number>;
}

/** Decisions made while a run held the engine. */
export interface DecisionQueue {
  add(d: Decision): Promise<void>;
  all(): Promise<Decision[]>;
  remove(id: string): Promise<void>;
}

/** The inbox note that lists what is waiting. */
export interface WaitingList {
  update(entries: readonly { id: string; title: string }[]): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface CaptureDeps {
  folder: CaptureFolder;
  outcomes: Outcomes;
  engine: FilingEngine;
  queue: DecisionQueue;
  waiting: WaitingList;
  clock: Clock;
  log: (message: string) => void;
}

/** The files a run takes from the capture folder. */
export interface CaptureItems {
  /** Throws CaptureFolderMissing. */
  list(): Promise<CaptureItem[]>;
  /** The item's content hash now, or null when it's gone (D13 re-hash). */
  sha(item: CaptureItem): Promise<string | null>;
}

/** Drafts waiting for review, one per capture, outside the notes (#96). */
export interface DraftStore {
  /** The draft of this capture as it is now, or null when there is none or the capture has changed since. */
  current(item: Pick<CaptureItem, "name" | "sha">): Promise<Draft | null>;
  save(d: Draft): Promise<void>;
  remove(item: string): Promise<void>;
}

/** The daily note. */
export interface DailyLog {
  /** Append a block to the day's note, creating the note when it's missing. */
  append(date: string, block: string): Promise<void>;
}

/** What one capture is processed in: the write session's context, the folder and the drafts. */
export interface CaptureContext extends WriteContext {
  items: CaptureItems;
  /**
   * Where a finished draft waits for the operator's approval (#96). Every run sets it, so
   * nothing a run processes lands unapproved. Null files straight away: only the pipeline's
   * own unit tests do that.
   */
  review: DraftStore | null;
}
