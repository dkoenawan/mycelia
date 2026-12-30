// The pause for review (#96): a composed capture is kept as a draft, and lands only
// when that exact draft is approved.
//
// A draft holds the notes, folds and links as they will be written. The purely
// mechanical changes around them (hub lists, back-links, asks) are worked out
// when it lands, so approving one draft doesn't put every other draft out of date.
import path from "node:path";
import { readOrNull, sha256, type Composed, type WriteContext } from "../../notes/index.ts";
import type { CaptureItem } from "./item.ts";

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

/**
 * Why this draft can't land as it is, or null. Anything here means the vault moved on since it
 * was drafted, so landing it would write something the operator didn't approve.
 */
export function outOfDate(ctx: Pick<WriteContext, "files" | "targets" | "vault">, d: Draft, item: Pick<CaptureItem, "rel" | "sha">): string | null {
  if (item.sha !== d.sha) return "the capture changed after it was drafted";
  const others = ctx.vault.matches(d.archivedLinkTarget).filter((p) => p !== item.rel);
  if (others.length > 0 || ctx.files.exists(d.archivedRel)) return `the archive already has a file named ${path.posix.basename(d.archivedRel)}`;
  for (const n of d.composed.notes) {
    if (ctx.vault.resolves(n.slug) || ctx.files.exists(n.rel)) return `a note named ${n.slug} exists now`;
    if (!ctx.files.exists(path.posix.dirname(n.rel))) return `the folder ${path.posix.dirname(n.rel)} no longer exists`;
    const gone = n.targets.find((t) => !ctx.targets.bySlug(t));
    if (gone !== undefined) return `the area or project ${gone} no longer exists`;
  }
  for (const f of [...d.composed.folds, ...d.composed.links]) {
    if (readOrNull(ctx.files, f.rel) !== f.original) return `${path.posix.basename(f.rel, ".md")} changed after this was drafted`;
  }
  for (const f of d.composed.folds) if (ctx.files.exists(f.archiveRel)) return `the archive already has ${path.posix.basename(f.archiveRel)}`;
  return null;
}
