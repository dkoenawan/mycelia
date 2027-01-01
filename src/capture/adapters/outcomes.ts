// What became of a capture (#95), read from what the engine already keeps: the
// capture folder, the drafts, the asks and the ledger. Nothing is stored twice.
import path from "node:path";
import { Ledger, scanAsks } from "../../notes/adapters.ts";
import { LEDGER_REL, parseFrontmatter, splitFrontmatter, type ItemRecord, type OpenAsk } from "../../notes/index.ts";
import type { Draft } from "../application/draft.ts";
import { isHeld, type CaptureItem } from "../application/item.ts";
import type { DecisionQueue, DraftStore, Outcomes } from "../application/ports.ts";
import { titleOf } from "../domain/capture.ts";
import { holdCause, type CaptureStatus, type DraftChange, type DraftView } from "../domain/outcome.ts";
import { FsDraftStore } from "./drafts.ts";
import { listCapture } from "./items.ts";
import { idOf } from "./names.ts";

const slugOf = (rel: string): string => path.posix.basename(rel, ".md");
const folderOf = (rel: string): string => path.posix.dirname(rel).replace(/^30-resources\/?/, "");

/** The lines of `after` that aren't in `before`, in order: exactly what a reviewer has to read. */
export function addedLines(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  // Longest common subsequence. Notes are a few hundred lines, so the plain table is fine.
  const w = b.length + 1;
  const t = new Uint32Array((a.length + 1) * w);
  const at = (i: number, j: number): number => t[i * w + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: string[] = [];
  for (let i = 0, j = 0; j < b.length;) {
    if (i < a.length && a[i] === b[j]) { i++; j++; }
    else if (i < a.length && at(i + 1, j) >= at(i, j + 1)) i++;
    else { out.push(b[j] ?? ""); j++; }
  }
  return out.filter((l) => l.trim() !== "" && !/^updated:/.test(l));
}

export function viewDraft(d: Draft): DraftView {
  const { notes, pages, folds, links, asks, extra } = d.composed;
  const changes: DraftChange[] = [
    ...pages.map((p): DraftChange => ({ kind: "page", slug: p.slug, description: p.description, scope: p.scope, folder: p.slug, path: p.path, text: p.text })),
    ...notes.map((n): DraftChange => {
      const description = parseFrontmatter(splitFrontmatter(n.text).yaml).data?.["description"];
      return { kind: "new", slug: n.slug, description: typeof description === "string" ? description : "", folder: n.branch, path: n.path, parent: n.parent, links: n.targets, text: n.text };
    }),
    ...folds.map((f): DraftChange => ({ kind: "addition", slug: f.slug, folder: folderOf(f.rel), added: addedLines(f.original, f.text) })),
    ...links.map((l): DraftChange => ({ kind: "link", slug: slugOf(l.rel), added: addedLines(l.original, l.text) })),
    ...asks.map((a): DraftChange => ({ kind: "ask", slug: a.note, about: a.kind, text: a.text })),
  ];
  return { id: d.id, created: d.created, changes, suspicious: extra.injectionSuspected === true || (extra.denied ?? 0) > 0 };
}

export class EngineOutcomes implements Outcomes {
  private readonly root: string;
  private readonly drafts: DraftStore;
  private readonly queue: DecisionQueue;

  constructor(root: string, queue: DecisionQueue) {
    this.root = root;
    this.drafts = new FsDraftStore(root);
    this.queue = queue;
  }

  private records(): ItemRecord[] {
    return Ledger.readAll(path.join(this.root, LEDGER_REL)).filter((r): r is ItemRecord => r.event === "item");
  }

  private async here(i: CaptureItem, asks: readonly OpenAsk[], records: readonly ItemRecord[]): Promise<CaptureStatus> {
    const id = idOf(i.name);
    const head = { id, title: i.classification.kind === "supported" ? titleOf(i.classification.text, id) : id };
    const last = records.findLast((r) => r.item === i.name);
    if (isHeld(i, asks)) {
      const ask = asks.find((a) => a.item === i.name && a.sha === i.sha);
      const held = records.findLast((r) => r.item === i.name && r.outcome === "held");
      return { ...head, state: "stuck", reason: holdCause(ask?.reason ?? ""), findings: held?.findings ?? [], ask: ask?.rel ?? "" };
    }
    const draft = await this.drafts.current(i);
    if (draft) {
      const decided = (await this.queue.all()).find((d) => d.id === id)?.action;
      return { ...head, state: "ready", draft: viewDraft(draft), ...(decided ? { decided } : {}) };
    }
    return { ...head, state: "waiting", ...((last?.outcome === "failed" || last?.outcome === "stale") && last.reason ? { lastFailure: last.reason } : {}) };
  }

  async of(id: string): Promise<CaptureStatus | null> {
    const records = this.records();
    const item = (await listCapture(this.root)).find((i) => idOf(i.name) === id);
    if (item) return this.here(item, await scanAsks(this.root), records);
    const r = records.findLast((x) => idOf(x.item) === id && (x.outcome === "ingested" || x.outcome === "dropped"));
    if (!r) return null;
    if (r.outcome === "dropped") return { id, title: id, state: "dropped", reason: r.reason ?? "" };
    return { id, title: id, state: "landed", notes: (r.resources ?? []).map(slugOf), changed: [...(r.folds ?? []), ...(r.linked ?? [])].map(slugOf), ...(r.pages ? { pages: r.pages.map(slugOf) } : {}) };
  }

  async open(): Promise<CaptureStatus[]> {
    const records = this.records();
    const asks = await scanAsks(this.root);
    const items = (await listCapture(this.root)).sort((a, b) => (a.mtimeNs < b.mtimeNs ? -1 : a.mtimeNs > b.mtimeNs ? 1 : a.name < b.name ? -1 : 1));
    return Promise.all(items.map((i) => this.here(i, asks, records)));
  }
}
