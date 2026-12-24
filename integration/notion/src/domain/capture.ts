// Domain model (DES-018): what the connector knows about a capture, free of
// Notion's data shapes and of any I/O. Adapters map to and from these types.

/** A source item's status. A blank status counts as New (requirements glossary). */
export type Status = "New" | "Ingested" | "Failed" | "";

export const STATUSES: readonly Status[] = ["New", "Ingested", "Failed", ""];

/** One row of the source inbox, as the pull run sees it. */
export interface SourceRow {
  id: string;
  title: string;
  status: Status;
  /** What Notion shows as the Reason now. */
  reason: string;
  /** ISO 8601; Notion rounds it to the minute (A5), so ties break by id. */
  createdTime: string;
}

/** A source item's content, converted to Markdown (DES-006). */
export interface Capture {
  title: string;
  /** Markdown body, without the title. */
  body: string;
  /** The row's URL property, or null when unset. */
  url: string | null;
  /** The row's area-or-project hint, trimmed, or null when unset. */
  hint: string | null;
  /** Content kinds left out, counted by kind (REQ-012). */
  omitted: Readonly<Record<string, number>>;
}

/** What the capture core says became of a saved row (#97). */
export type SavedState = { state: "open" } | { state: "landed" } | { state: "dropped"; reason: string } | { state: "stuck"; reason: string; ask: string };

/** What happened to a source item in one run (DES-007 `item` records). */
export type PullOutcome =
  /** With the capture core, waiting to be drafted or reviewed (#97). */
  | "saved" | "ingested" | "dropped" | "held" | "failed" | "stopped" | "resumed"
  /** Written by versions before #97, for a status that caught up with the vault. */
  | "synced";

/** One `item` record for a source item, as the lifecycle rules read it. */
export interface ItemEvent {
  id: string;
  run: string;
  capture: string | null;
  outcome: PullOutcome;
  reason?: string;
  ask?: string;
  /** True for a pull failure, which counts toward stopping the item (REQ-017, REQ-018). */
  strike?: boolean;
}

/** The body, with a last line "Left out: 1 image, 2 files." when something couldn't be read (REQ-012). */
export function bodyWithOmissions(c: Pick<Capture, "body" | "omitted">): string {
  const parts = Object.entries(c.omitted).filter(([, n]) => n > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${String(n)} ${k}${n === 1 ? "" : "s"}`);
  const left = parts.length > 0 ? `Left out: ${parts.join(", ")}.` : "";
  return [c.body.trim(), left].filter(Boolean).join("\n\n");
}
