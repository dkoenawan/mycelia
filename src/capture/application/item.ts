// One file in the capture folder, and which of them a run takes (DES-004).
// Reading the folder is adapters/items.ts.
import type { OpenAsk } from "../../notes/index.ts";

export const MAX_ITEMS_PER_RUN = 10;

export type Classification =
  | { kind: "supported"; ext: "md" | "txt"; text: string }
  | { kind: "unsupported"; detail: string }
  | { kind: "empty" };

export interface CaptureItem {
  /** Filename inside the capture folder. */
  name: string;
  /** Repo-relative path. */
  rel: string;
  mtimeNs: bigint;
  /** SHA-256 of the content, or of the link target for a symlink (never read through). */
  sha: string;
  classification: Classification;
}

export class CaptureFolderMissing extends Error {
  override name = "CaptureFolderMissing";
}

export function isHeld(item: CaptureItem, asks: readonly OpenAsk[]): boolean {
  return asks.some((a) => a.item === item.name && a.sha === item.sha);
}

export interface Selection {
  selected: CaptureItem[];
  skippedHeld: number;
  /** Eligible items left for later runs (REQ-004). */
  deferred: number;
}

/** Eligible items oldest first by (mtime, name bytes), capped at 10 (REQ-003, REQ-004, REQ-005). */
export function select(items: readonly CaptureItem[], asks: readonly OpenAsk[], cap = MAX_ITEMS_PER_RUN): Selection {
  const eligible = items.filter((i) => !isHeld(i, asks));
  eligible.sort((a, b) => (a.mtimeNs < b.mtimeNs ? -1 : a.mtimeNs > b.mtimeNs ? 1 : Buffer.compare(Buffer.from(a.name), Buffer.from(b.name))));
  return { selected: eligible.slice(0, cap), skippedHeld: items.length - eligible.length, deferred: Math.max(0, eligible.length - cap) };
}
