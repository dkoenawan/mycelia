// Writes 00-inbox/captures-to-review.md (#96), and removes it when nothing waits.
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { INBOX_DIR } from "../../ingest/asks.ts";
import { parseFrontmatter, splitFrontmatter } from "../../ingest/frontmatter.ts";
import { atomicWrite } from "../../ingest/journal.ts";
import { utcDate } from "../../lib/dates.ts";
import type { Clock, WaitingList } from "../application/ports.ts";
import { WAITING_NOTE, renderWaitingNote, type WaitingEntry } from "../domain/waiting-note.ts";

export const WAITING_REL = `${INBOX_DIR}/${WAITING_NOTE}.md`;

export class FsWaitingList implements WaitingList {
  private readonly file: string;
  private readonly clock: Clock;
  private readonly log: (m: string) => void;

  constructor(root: string, clock: Clock, log: (m: string) => void) {
    this.file = path.join(root, WAITING_REL);
    this.clock = clock;
    this.log = log;
  }

  async update(entries: readonly WaitingEntry[]): Promise<void> {
    const current = await readFile(this.file, "utf8").catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    });
    const data = current === null ? null : parseFrontmatter(splitFrontmatter(current).yaml).data;
    if (current !== null && data?.["capture_review"] !== true) {
      this.log(`WARN: ${WAITING_REL} isn't Mycelia's own note, so the list of waiting captures wasn't written`);
      return;
    }
    const today = utcDate(this.clock.now());
    const created = typeof data?.["created"] === "string" ? data["created"] : today;
    const next = renderWaitingNote(entries, today, created);
    if (next === null) {
      if (current !== null) await rm(this.file, { force: true });
      return;
    }
    const undated = (s: string): string => s.replace(/^updated: .*$/m, "");
    if (current === null || undated(current) !== undated(next)) await atomicWrite(this.file, next);
  }
}
