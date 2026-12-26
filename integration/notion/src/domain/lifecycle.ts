// Status lifecycle (DES-018, #97): a saved row stays New, with a Reason, until
// its capture lands or is dropped (Ingested) or gets stuck (Failed). A pull
// failure is Failed and retried; after 3 in a row it's stopped, until the
// operator sets New.
import type { ItemEvent, PullOutcome, SavedState, SourceRow, Status } from "./capture.ts";

/** Consecutive pull failures that stop an item and raise one ask (REQ-018). */
export const STRIKES_TO_STOP = 3;

export const SAVED_REASON = "saved in Mycelia, waiting for your review";

export const STOPPED_REASON = "stopped: set Status to New to retry";

/** Consecutive pull failures, newest first, back to the last resume, success or stop. */
export function strikes(events: readonly ItemEvent[]): number {
  let n = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || e.outcome === "synced") continue;
    if (e.outcome === "failed" && e.strike) n++;
    else break;
  }
  return n;
}

/** Stopped: the latest stop has no later resume or success (REQ-018, REQ-019). */
export function isStopped(events: readonly ItemEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const o = events[i]?.outcome;
    if (o === "stopped") return true;
    if (o === "resumed" || o === "saved" || o === "ingested") return false;
  }
  return false;
}

/** The latest outcome was a pull failure, so a Failed status means "retry me" (REQ-017). */
export function lastWasPullFailure(events: readonly ItemEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || e.outcome === "synced") continue;
    return e.outcome === "failed" && e.strike === true;
  }
  return false;
}

/** This pull failure is the one that stops the item. */
export function stopsNow(events: readonly ItemEvent[]): boolean {
  return strikes(events) + 1 >= STRIKES_TO_STOP;
}

/** Status and Reason to write for an outcome, or null when nothing is written. */
export function nextStatus(e: Pick<ItemEvent, "outcome" | "reason" | "ask">): { status: Status; reason: string } | null {
  const outcome: PullOutcome = e.outcome;
  switch (outcome) {
    case "saved":
      return { status: "New", reason: SAVED_REASON };
    case "dropped":
      return { status: "Ingested", reason: `dropped in review${e.reason ? `: ${e.reason}` : ""}` };
    case "ingested":
    case "synced":
      return { status: "Ingested", reason: "" };
    case "held":
      return { status: "Failed", reason: `held: ${holdCause(e.reason)}${e.ask ? `; see ask ${baseName(e.ask)}` : ""}` };
    case "failed":
      return { status: "Failed", reason: e.reason ?? "failed" };
    case "stopped":
      return { status: "Failed", reason: STOPPED_REASON };
    case "resumed":
      return null;
  }
}

type Written = Pick<ItemEvent, "outcome" | "reason" | "ask">;

/** True when Notion already shows this Reason. It may have been cut to fit, ending in an ellipsis. */
function shows(row: string, want: string): boolean {
  return row === want || (row.length > 1 && row.endsWith("…") && want.startsWith(row.slice(0, -1)));
}

/**
 * The record for what the capture core says became of a saved row, or null when Notion already says so.
 * It compares with the row itself, so a write that never arrived, or a Status changed by hand, is put right.
 */
export function outcomeToRecord(state: SavedState | null, row: Pick<SourceRow, "status" | "reason">): Written | null {
  const now = recordOf(state);
  const want = nextStatus(now);
  return want !== null && want.status === (row.status || "New") && shows(row.reason, want.reason.trim()) ? null : now;
}

function recordOf(state: SavedState | null): Written {
  if (state === null) return { outcome: "held", reason: "its capture is no longer in the capture folder" };
  switch (state.state) {
    case "open": return { outcome: "saved" };
    case "landed": return { outcome: "ingested" };
    case "dropped": return { outcome: "dropped", reason: state.reason };
    case "stuck": return { outcome: "held", reason: state.reason, ask: state.ask };
  }
}

/** Causes as versions before #97 recorded them; the capture core gives them in words. */
const HOLD_CAUSES: Readonly<Record<string, string>> = {
  "no-fit": "no area or project fitted",
  empty: "the capture is empty",
  "fetch-failed": "a linked page couldn't be fetched",
  unsupported: "the capture isn't a supported kind",
  "check-failed": "the ingester's check failed three times",
  thin: "the capture is too thin for a complete note",
  "review-failed": "the drafted note didn't pass review",
};

/** The ingester's hold reason in words, for the Reason property (REQ-016). */
export function holdCause(reason: string | undefined): string {
  if (!reason) return "the ingester held it";
  return HOLD_CAUSES[reason] ?? reason;
}

function baseName(rel: string): string {
  const i = rel.lastIndexOf("/");
  return i >= 0 ? rel.slice(i + 1) : rel;
}
