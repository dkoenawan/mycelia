// A change to the vault as data (DES-015): what a transaction will write, and what
// the journal keeps so it can be undone. Applying it is adapters/journal.ts.
import { createHash } from "node:crypto";

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export type PlanOp =
  | { op: "create"; path: string; content: string | Buffer }
  | { op: "modify"; path: string; content: string | Buffer }
  | { op: "move"; src: string; dst: string };

export type JournalOp =
  | { op: "create"; path: string; sha: string; /** The folder is new too, so an undo takes it away again when it is empty. */ newDir?: true }
  | { op: "modify"; path: string; preSha: string; postSha: string }
  | { op: "move"; src: string; dst: string; sha: string };

export interface JournalMeta {
  run: string;
  item: string;
  itemSha: string;
}

export interface JournalFile extends JournalMeta {
  ops: JournalOp[];
}

export interface Txn {
  journal: JournalFile;
  plan: PlanOp[];
  /** Pre-image of every modified file, by repo-relative path. */
  pre: Map<string, Buffer>;
}

export class RollbackConflict extends Error {
  override name = "RollbackConflict";
  readonly files: string[];
  constructor(files: string[]) {
    super(`files changed since the interrupted run, left in place: ${files.join(", ")}`);
    this.files = files;
  }
}

/** Every repo-relative path a transaction writes (DES-016 rule 6). */
export function writtenPaths(ops: readonly JournalOp[]): string[] {
  return ops.flatMap((o) => (o.op === "move" ? [o.src, o.dst] : [o.path]));
}
