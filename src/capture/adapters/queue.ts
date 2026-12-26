// Decisions waiting for a busy engine (#95): one file per capture in the
// git-ignored state folder.
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "../../ingest/journal.ts";
import type { DecisionQueue } from "../application/ports.ts";
import type { Decision } from "../domain/outcome.ts";

export const DECISIONS_DIR = ".state/capture/decisions";

export class FsDecisionQueue implements DecisionQueue {
  private readonly dir: string;

  constructor(root: string) {
    this.dir = path.join(root, DECISIONS_DIR);
  }

  private file(id: string): string {
    if (id === "" || /[/\\]/.test(id) || id.startsWith(".")) throw new Error(`not a capture ID: ${id}`);
    return path.join(this.dir, `${id}.json`);
  }

  async add(d: Decision): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await atomicWrite(this.file(d.id), `${JSON.stringify(d)}\n`);
  }

  async all(): Promise<Decision[]> {
    const names = await readdir(this.dir).catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    });
    return Promise.all(names.filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort().map(async (n) => JSON.parse(await readFile(path.join(this.dir, n), "utf8")) as Decision));
  }

  async remove(id: string): Promise<void> {
    await rm(this.file(id), { force: true });
  }
}
