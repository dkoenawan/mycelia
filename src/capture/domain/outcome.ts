// What became of a capture (#95). Pure.

/** One thing a draft would do to the notes, with the exact text to review. */
export type DraftChange =
  | { kind: "new"; slug: string; description: string; folder: string; links: string[]; text: string }
  /** Lines added to a note that exists. Its own lines stay as they are. */
  | { kind: "addition"; slug: string; folder: string; added: string[] }
  /** An existing note that only gains a link. */
  | { kind: "link"; slug: string; added: string[] }
  /** A question the draft leaves for the operator in the inbox. */
  | { kind: "ask"; slug: string; about: string; text: string };

export interface DraftView {
  /** Names this exact draft. An approval carries it. */
  id: string;
  created: string;
  changes: DraftChange[];
  /** The capture's text tried to give the model instructions, so it needs a careful look. */
  suspicious: boolean;
}

export type CaptureState =
  /** Saved, not drafted yet. `lastFailure` when an attempt failed and will be retried. */
  | { state: "waiting"; lastFailure?: string }
  /** `decided` when a decision is recorded and lands with the next run. */
  | { state: "ready"; draft: DraftView; decided?: "approve" | "drop" }
  | { state: "landed"; notes: string[]; changed: string[] }
  | { state: "dropped"; reason: string }
  | { state: "stuck"; reason: string; findings: string[]; ask: string };

export type CaptureStatus = { id: string; title: string } & CaptureState;

const HOLD_CAUSES: Readonly<Record<string, string>> = {
  "no-fit": "no area or project fitted",
  empty: "the capture is empty",
  "fetch-failed": "a linked page couldn't be fetched",
  unsupported: "the capture isn't a supported kind",
  "check-failed": "the drafted notes didn't pass the note check",
  thin: "the capture is too thin for a complete note",
  "review-failed": "the drafted note didn't pass Mycelia's own review",
};

/** Why a capture is stuck, in words. */
export function holdCause(reason: string): string {
  return HOLD_CAUSES[reason] ?? (reason || "it was held");
}

export type Decision = { id: string; action: "approve"; draft: string } | { id: string; action: "drop"; reason: string };

export type DecisionResult = { id: string } & (
  | { result: "landed"; notes: string[]; changed: string[] }
  | { result: "dropped" }
  /** A drafting run is busy: the decision is recorded and lands during it or with the next one. */
  | { result: "recorded" }
  /** Nothing landed, and the capture goes back to be drafted again. */
  | { result: "redraft"; reason: string }
  /** Nothing changed. */
  | { result: "refused"; reason: string }
);
