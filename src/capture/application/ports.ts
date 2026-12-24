// The ports of the capture core (#95). Channels call the use cases in
// use-cases.ts; the use cases reach the vault only through these.
import type { CaptureStatus, Decision, DecisionResult } from "../domain/outcome.ts";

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
