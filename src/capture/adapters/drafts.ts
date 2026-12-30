// The pause for review (#96): a composed capture is kept as a draft in the
// git-ignored state folder, and lands only when that exact draft is approved.
//
// A draft holds the notes, folds and links as they will be written. The purely
// mechanical changes around them (hub lists, back-links, asks) are worked out
// when it lands, so approving one draft doesn't put every other draft out of date.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { CaptureItem } from "./capture.ts";
import { atomicWrite, sha256 } from "./journal.ts";
import type { Composed } from "./notes.ts";
import type { ItemContext } from "./run.ts";

export const DRAFTS_DIR = ".state/capture/drafts";

export type Ready = Extract<Composed, { kind: "ready" }>;

export interface Draft {
  version: 1;
  /** Names this exact draft: a hash of the capture and of everything that would be written. */
  id: string;
  /** The capture's filename and content hash when it was drafted. */
  item: string;
  sha: string;
  /** The date its notes carry. */
  runDate: string;
  created: string;
  archivedRel: string;
  archivedLinkTarget: string;
  composed: Ready;
}

export function newDraft(d: Omit<Draft, "version" | "id" | "composed"> & { composed: Ready }): Draft {
  const { notes, folds, links, asks, urls } = d.composed;
  const id = sha256(JSON.stringify([d.item, d.sha, d.runDate, d.archivedRel, notes, folds, links, asks, urls])).slice(0, 12);
  return { version: 1, id, ...d };
}

/** Drafts on disk, one file per capture, outside the notes. */
export class DraftStore {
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
    return (d.version as number) === 1 ? d : null;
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

/**
 * Why this draft can't land as it is, or null. Anything here means the vault moved on since it
 * was drafted, so landing it would write something the operator didn't approve.
 */
export async function outOfDate(ctx: ItemContext, d: Draft, item: CaptureItem): Promise<string | null> {
  if (item.sha !== d.sha) return "the capture changed after it was drafted";
  const others = ctx.vault.matches(d.archivedLinkTarget).filter((p) => p !== item.rel);
  if (others.length > 0 || existsSync(path.join(ctx.root, d.archivedRel))) return `the archive already has a file named ${path.posix.basename(d.archivedRel)}`;
  for (const n of d.composed.notes) {
    if (ctx.vault.resolves(n.slug) || existsSync(path.join(ctx.root, n.rel))) return `a note named ${n.slug} exists now`;
    if (!existsSync(path.join(ctx.root, path.posix.dirname(n.rel)))) return `the folder ${path.posix.dirname(n.rel)} no longer exists`;
    const gone = n.targets.find((t) => !ctx.targets.bySlug(t));
    if (gone !== undefined) return `the area or project ${gone} no longer exists`;
  }
  for (const f of [...d.composed.folds, ...d.composed.links]) {
    if ((await readFile(path.join(ctx.root, f.rel), "utf8").catch(() => null)) !== f.original) return `${path.posix.basename(f.rel, ".md")} changed after this was drafted`;
  }
  for (const f of d.composed.folds) if (existsSync(path.join(ctx.root, f.archiveRel))) return `the archive already has ${path.posix.basename(f.archiveRel)}`;
  return null;
}

