// The drafts waiting for review (#96), as files in the git-ignored state folder.
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "../../notes/adapters.ts";
import { DRAFT_VERSION, type Draft } from "../application/draft.ts";
import type { CaptureItem } from "../application/item.ts";
import type { DraftStore } from "../application/ports.ts";

export const DRAFTS_DIR = ".state/capture/drafts";

/** Drafts on disk, one file per capture, outside the notes. */
export class FsDraftStore implements DraftStore {
  private readonly dir: string;

  constructor(root: string) {
    this.dir = path.join(root, DRAFTS_DIR);
  }

  private file(item: string): string {
    if (item === "" || item.includes("/") || item.includes("\\") || item.startsWith(".")) throw new Error(`not a capture name: ${item}`);
    return path.join(this.dir, `${item}.json`);
  }

  async read(item: string): Promise<Draft | null> {
    let text: string;
    try {
      text = await readFile(this.file(item), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
    const d = JSON.parse(text) as Draft;
    // Another version's draft can't be trusted to land: the capture is drafted again.
    return (d.version as number) === DRAFT_VERSION ? d : null;
  }

  /** The draft of this capture as it is now, or null when there is none or the capture has changed since. */
  async current(item: Pick<CaptureItem, "name" | "sha">): Promise<Draft | null> {
    const d = await this.read(item.name);
    return d?.sha === item.sha ? d : null;
  }

  async save(d: Draft): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await atomicWrite(this.file(d.item), `${JSON.stringify(d, null, 2)}\n`);
  }

  async remove(item: string): Promise<void> {
    await rm(this.file(item), { force: true });
  }

  /** The capture names that have a draft, current or not. */
  async items(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -".json".length)).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }
}
