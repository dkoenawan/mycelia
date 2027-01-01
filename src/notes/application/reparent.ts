// Another parent for a note of a draft (#117), without a model call. Only what follows from a
// note's place changes: its parent, its folder and those of the draft notes below it, whether a
// link is a wikilink or in `related:`, and the area lines in `## Related`. No sentence does.
import type { KnowNote } from "../domain/model.ts";
import type { Composed } from "./compose.ts";
import { layOut, parentProblem, pathNames, type NewPage } from "./place.ts";
import { applyEdits, renderPages, renderPlanned, type PlannedFold, type PlannedNote } from "./planned.ts";

type Ready = Extract<Composed, { kind: "ready" }>;
type Parts = Pick<Ready, "notes" | "pages" | "folds" | "links">;

/** The draft's texts again, with every note under the parent `parentOf` gives it. */
function rewrite(c: Ready, existing: readonly KnowNote[], read: (rel: string) => string, today: string, pages: readonly NewPage[], parentOf: (n: PlannedNote) => string | null): Parts {
  const { tree, at } = layOut(existing, pages, c.notes.map((n) => ({ slug: n.slug, parent: parentOf(n) })));
  const subjects = new Map([...existing.filter((n) => n.kind === "resource").map((n) => [n.slug, n.folders[0] ?? ""] as const), ...c.notes.map((n) => [n.slug, at(n.slug).folders[0] ?? ""] as const)]);
  const notes = c.notes.map((n): PlannedNote => {
    const sits = at(n.slug);
    const area = tree.areaOf(sits)?.slug;
    const place = { parent: tree.parentOf(sits)?.slug ?? null, branch: sits.folders.join("/"), targets: n.named.filter((t) => t !== area) };
    return { ...n, ...place, rel: sits.path, unfiled: place.branch === "", path: pathNames(tree, sits), text: renderPlanned(n.source, place, (s) => subjects.get(s) ?? "") };
  });
  const folds = c.folds.map((f): PlannedFold => {
    const again = { ...f, text: f.base ?? f.text };
    delete again.moved; // worked out again with the links
    return again;
  });
  const links = applyEdits(c.edits, notes, folds, read);
  return { notes, folds, links, pages: renderPages(pages, notes, existing, today) };
}

/** Every text a draft would write, by file, to compare two versions of it. */
const texts = (p: Parts): string => JSON.stringify([...p.notes, ...p.pages, ...p.folds, ...p.links].map((x) => [x.rel, x.text]));

/** `slug`, a note or new page of the draft, under `parent`. Says why not when that can't be. `today` is the date the draft's notes carry. */
export function reparent(c: Ready, existing: readonly KnowNote[], read: (rel: string) => string, slug: string, parent: string, today: string): { ok: true; composed: Ready } | { ok: false; reason: string } {
  const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  const note = c.notes.find((n) => same(n.slug, slug));
  const page = c.pages.find((p) => same(p.slug, slug));
  if (!note && !page) return no(`the draft has no new note named ${slug}: it has ${[...c.pages, ...c.notes].map((n) => n.slug).join(", ") || "none"}`);
  if (same(note ? note.parent ?? "" : page?.area ?? "", parent)) return no(`${parent} is the parent of ${slug} already`);
  // A new page is a subject's hub, in a folder of its own directly under an area.
  if (page && !existing.some((n) => n.kind === "area" && same(n.slug, parent))) return no(`${page.slug} is a new subject page, so it can only sit under an area, and ${parent} isn't one`);
  // The draft has to follow from the notes as they are, or this would change more than was asked.
  if (texts(rewrite(c, existing, read, today, c.pages, (n) => n.parent)) !== texts(c)) return no("notes it builds on changed after it was drafted: draft it again with `revise <id> --as-is`");

  const pages = c.pages.map((p) => (p === page ? { ...p, area: parent } : p));
  const parentOf = (n: PlannedNote): string | null => (n === note ? parent : n.parent);
  const { tree, at } = layOut(existing, pages, c.notes.map((n) => ({ slug: n.slug, parent: parentOf(n) })));
  // The note itself first: a loop is a problem of every note in it.
  for (const n of [...(note ? [note] : []), ...(page ? [page] : []), ...c.notes]) {
    const problem = parentProblem(tree, at(n.slug));
    if (problem !== null) return no(`${n.slug} can't sit under ${parent}: ${problem}`);
  }
  // The parent's own spelling, also for a page's area.
  const spelled = pages.map((p) => ({ ...p, area: tree.parentOf(at(p.slug))?.slug ?? p.area }));
  const next = rewrite(c, existing, read, today, spelled, parentOf);
  return { ok: true, composed: { ...c, ...next, asks: c.asks.filter((a) => !(a.kind === "branch" && a.note === note?.slug)) } };
}
