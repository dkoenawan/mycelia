// What a composed capture would write, and how its texts follow from where its notes sit:
// the same rendering when a capture is drafted and when the operator picks another parent (#117).
import { fillChildren, hubLines, newHub } from "../domain/hubs.ts";
import type { KnowNote } from "../domain/model.ts";
import { noteFromText } from "../domain/note.ts";
import { declarePrinciple, linkForm, linkNote, relink } from "../domain/principles.ts";
import { renderNote, sanitize, type NoteInput } from "../domain/render.ts";
import { branchDir, pagePath } from "../domain/tree.ts";
import { layOut, type NewPage } from "./place.ts";

/** What a note says, apart from everything that follows from its place. */
export interface NoteSource {
  input: Omit<NoteInput, "parent" | "targets" | "links" | "related" | "leavesOut"> & { leavesOut: readonly { slug: string; what: string }[] };
  /** The other notes it links. Code decides for each whether it is a wikilink or in `related:`. */
  linked: readonly string[];
}

/** A new note's file, whoever plans it: a capture or a migration. */
export interface FiledNote {
  rel: string;
  slug: string;
  branch: string;
  text: string;
  /** The areas and projects its `## Related` lists: those named for it, without the area its own path ends in. */
  targets: string[];
  /** True when the note deliberately has no branch (filed in the resources root, with a branch ask unless it has a parent). */
  unfiled: boolean;
  /** The addresses its Sources list, when they aren't the capture's (a principle's research pages). */
  urls?: string[];
}

export interface PlannedNote extends FiledNote {
  /** The broader note it sits inside. Null for an unfiled note with an ask, and for a migration, which writes the parent itself. */
  parent: string | null;
  /** The names on its path as the draft shows it, from the broadest down to its own. */
  path: string[];
  /** Every area and project named for it. */
  named: string[];
  source: NoteSource;
}

/** A subject's new page, filed with the capture's notes. */
export interface PlannedPage extends NewPage {
  rel: string;
  path: string[];
  text: string;
}

/** An existing note that only gains or moves a link to a principle's explanation (#73). */
export interface PlannedLink {
  rel: string;
  original: string;
  text: string;
}

/** An existing note with a fragment folded in (#53), and the earlier version kept in 40-archive/. */
export interface PlannedFold {
  rel: string;
  slug: string;
  /** The note as it was, byte for byte. */
  original: string;
  /** The note as it will be. Additive: every original line survives. */
  text: string;
  /** The fold's own text, before the links below were added, when they changed it. */
  base?: string;
  archiveRel: string;
  archiveText: string;
  /** Open principle links code moved into `related:` (#73). */
  moved?: string[];
}

/** One end of a link: a note of the capture by name, or one that exists, by its file. */
export interface LinkEnd {
  slug: string;
  rel?: string;
}

/** A link between a note and a principle's explanation (#73). Its form follows from where both sit, so it is worked out each time. */
export type LinkEdit =
  /** `at` rests on the explanation `to`, which may not be written yet. */
  | { how: "declare"; at: LinkEnd; to: LinkEnd }
  | { how: "link"; at: LinkEnd; to: LinkEnd }
  /** `at` is the explanation that `to`'s open link waited for. */
  | { how: "answer"; at: LinkEnd; to: LinkEnd };

const branchOfRel = (rel: string): string => rel.split("/").slice(1, -1).join("/");

/** A note's text, from what it says and where it sits. `subjectOf` gives a note's first folder, or "". */
export function renderPlanned(s: NoteSource, at: { parent: string | null; branch: string; targets: readonly string[] }, subjectOf: (slug: string) => string): string {
  const subject = at.branch.split("/")[0] ?? "";
  const same = (slug: string): boolean => subject !== "" && subjectOf(slug) === subject;
  const linked = [...s.linked].sort();
  return renderNote({
    ...s.input, parent: at.parent, targets: at.targets, leavesOut: s.input.leavesOut.map((l) => ({ ...l, sameBranch: same(l.slug) })),
    links: linked.filter(same), related: linked.filter((x) => !same(x)),
  });
}

/** Write every link to a principle into the notes and folds, in order. Returns the existing notes that change only by a link. */
export function applyEdits(edits: readonly LinkEdit[], notes: readonly PlannedNote[], folds: readonly PlannedFold[], read: (rel: string) => string): PlannedLink[] {
  const links = new Map<string, PlannedLink>();
  const own = (e: LinkEnd): PlannedNote | undefined => (e.rel === undefined ? notes.find((n) => n.slug === e.slug) : undefined);
  const branchOf = (e: LinkEnd): string | null => (e.rel === undefined ? (own(e)?.branch ?? null) : branchOfRel(e.rel));
  const edit = (e: LinkEnd, change: (text: string) => string): void => {
    const note = own(e);
    if (note) { note.text = change(note.text); return; }
    if (e.rel === undefined) return;
    const fold = folds.find((f) => f.rel === e.rel);
    if (fold) { fold.base ??= fold.text; fold.text = change(fold.text); return; }
    const original = links.get(e.rel)?.original ?? read(e.rel);
    const text = change(links.get(e.rel)?.text ?? original);
    if (text !== original) links.set(e.rel, { rel: e.rel, original, text });
  };
  for (const { how, at, to } of edits) {
    const [a, b] = [branchOf(at), branchOf(to)];
    const form = a === null || b === null ? "link" : linkForm(a, b);
    if (how === "declare") edit(at, (text) => declarePrinciple(text, to.slug, form));
    else edit(at, (text) => linkNote(text, to.slug, form));
    if (how !== "answer" || form !== "related") continue;
    edit(to, (text) => relink(text, at.slug));
    // The additive check of a fold allows for this one move.
    const fold = folds.find((f) => f.rel === to.rel);
    if (fold) (fold.moved ??= []).push(at.slug);
  }
  return [...links.values()];
}

/** The pages some note of the capture sits directly under, as they would be written, lists included. */
export function renderPages(pages: readonly NewPage[], notes: readonly PlannedNote[], existing: readonly KnowNote[], today: string): PlannedPage[] {
  const used = pages.filter((p) => notes.some((n) => n.parent === p.slug));
  const { tree, at } = layOut(existing, used, notes.map((n) => ({ slug: n.slug, parent: n.parent, description: descriptionOf(n) })));
  return used.map((p) => {
    const dir = branchDir([p.slug]);
    const one = (s: string): string => sanitize(s, [], { singleLine: true });
    const text = newHub(p.slug, today, { description: one(p.description), scope: one(p.scope), parent: p.area });
    return { ...p, rel: pagePath(dir), path: tree.pathOf(at(p.slug)).map((x) => x.slug), text: fillChildren(text, hubLines(tree, dir)) ?? text };
  });
}

const descriptionOf = (n: PlannedNote): string => {
  const d = noteFromText(n.rel, n.text, "resource", []).fm?.["description"];
  return typeof d === "string" ? d : "";
};
