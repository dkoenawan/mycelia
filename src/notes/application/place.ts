// Where the notes of a capture sit in the tree (#117). The model names a broader note for
// each, or a new subject page under an area; this works out what that gives (path, folder,
// area) and what is wrong with it. No parent is ever guessed here: the one rule that picks one
// is the brief's, for a shared explanation nothing fits. Pure.
import { HUB_END, HUB_START, type KnowNote } from "../domain/model.ts";
import { slugify } from "../domain/render.ts";
import { addNotes, NoteTree, type NewNote } from "../domain/tree.ts";
import type { Placed } from "./stages.ts";

/** A subject's new page: its hub, in a folder of its own, under an area. */
export interface NewPage {
  slug: string;
  area: string;
  description: string;
  scope: string;
}

/** The notes and pages of a capture, as they would sit among the notes there are. */
export interface Layout {
  tree: NoteTree;
  /** A new note or page, by name. */
  at: (slug: string) => KnowNote;
}

export function layOut(notes: readonly KnowNote[], pages: readonly Pick<NewPage, "slug" | "area">[], added: readonly NewNote[]): Layout {
  const made = addNotes(notes, [...pages.map((p) => ({ slug: p.slug, parent: p.area, hub: true })), ...added]);
  const tree = new NoteTree([...notes, ...made]);
  return {
    tree,
    at: (slug) => {
      const n = made.find((x) => x.slug === slug);
      if (n === undefined) throw new Error(`${slug} isn't one of the new notes`);
      return n;
    },
  };
}

/** A hub's list can be updated only between its markers. A page of this capture has no text yet, and will have them. */
const listable = (n: KnowNote): boolean => n.fm?.["type"] !== "hub" || n.text === "" || (n.text.includes(HUB_START) && n.text.includes(HUB_END));

/** What is wrong with a new note's parent, or null. */
export function parentProblem(tree: NoteTree, n: KnowNote): string | null {
  const up = tree.parentOf(n);
  if (up === null) return tree.problemOf(n);
  if (up.folders.length > 2) return `[[${up.slug}]] is in a folder deeper than two levels`;
  return listable(up) ? null : `[[${up.slug}]] has no markers for its list, so nothing can be added to it`;
}

/** The names on a note's path, from the broadest down to its own. */
export const pathNames = (tree: NoteTree, n: KnowNote): string[] => tree.pathOf(n).map((x) => x.slug);

/** The hubs a new note can sit under, by path and name. */
export function usableHubs(tree: NoteTree, notes: readonly KnowNote[]): KnowNote[] {
  const key = (n: KnowNote): string => pathNames(tree, n).join(" > ");
  return notes.filter((n) => n.kind === "resource" && n.fm?.["type"] === "hub" && n.folders.length <= 2 && listable(n))
    .sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

const TOPIC = /^topic[ -]?(\d+)$/i;

/** The name a placement's `parent` stands for: a new page, another topic of the capture, or a note. Null when it is empty. */
export function namedParent(ref: string, pages: readonly Pick<NewPage, "slug">[], topicName: (topic: number) => string | undefined): string | null {
  if (ref === "") return null;
  const topic = TOPIC.exec(ref)?.[1];
  if (topic !== undefined) return topicName(Number(topic)) ?? ref;
  return pages.find((p) => p.slug === slugify(ref))?.slug ?? ref;
}

export interface Checked {
  /** What can't be filed as it is. */
  wrong: string[];
  /** What can be filed, but isn't what the brief puts first: under an area the capture names. */
  better: string[];
  pages: NewPage[];
}

/**
 * Check every parent and page of a place answer against the tree, before the notes have names.
 * `areas` are those the capture names; `taken` says whether a name is a file of the vault already.
 */
export function checkPlaced(notes: readonly KnowNote[], placed: Pick<Placed, "placements" | "pages">, areas: readonly string[], taken: (name: string) => boolean): Checked {
  const all = placed.pages.map((p) => ({ ...p, slug: slugify(p.name) }));
  const wrong: string[] = [];
  const better: string[] = [];
  const own = placed.placements.filter((p) => p.decision !== "fold");
  const topicName = (n: number): string | undefined => {
    const p = placed.placements.find((x) => x.topic === n);
    return p === undefined ? undefined : p.decision === "fold" ? p.owner : `topic ${String(n)}`;
  };
  const added = own.map((p) => ({ slug: `topic ${String(p.topic)}`, parent: namedParent(p.parent, all, topicName) }));
  // A page nothing names is never written, so nothing can be wrong with it.
  const pages: NewPage[] = [];
  for (const p of all.filter((x) => added.some((a) => a.parent === x.slug))) {
    const label = `page "${p.name}"`;
    const area = notes.find((n) => n.kind === "area" && n.slug.toLowerCase() === p.area.toLowerCase());
    if (p.slug === "" || TOPIC.test(p.name)) { wrong.push(`${label}: it needs the subject's own name, in letters or digits`); continue; }
    if (pages.some((x) => x.slug === p.slug)) { wrong.push(`${label}: two new pages have this name`); continue; }
    if (taken(p.slug)) { wrong.push(`${label}: a note or area has this name already; use it as the parent when it can be one, or give the page another name`); continue; }
    if (area === undefined) { wrong.push(`${label}: "${p.area}" isn't an area`); continue; }
    pages.push({ slug: p.slug, area: area.slug, description: p.description, scope: p.scope });
  }
  const { tree, at } = layOut(notes, pages, added);
  const badPages = new Set(all.filter((p) => !pages.some((x) => x.slug === p.slug)).map((p) => p.slug));
  const under = areas.length > 0 ? `the capture names ${areas.join(", ")}` : "";
  for (const a of added) {
    if (a.parent !== null && badPages.has(a.parent)) continue; // its page is reported already
    const n = at(a.slug);
    const problem = parentProblem(tree, n);
    const area = tree.areaOf(n)?.slug;
    if (problem !== null) wrong.push(`${a.slug}: ${problem}`);
    else if (under === "") continue;
    else if (a.parent === null) better.push(`${a.slug}: it has no parent, and ${under}: choose the closest hub or note under it, or add a page for the subject`);
    else if (area !== undefined && !areas.includes(area)) better.push(`${a.slug}: its path ${pathNames(tree, n).slice(0, -1).join(" > ")} is under another area, and ${under}: a parent under that comes first, or a new page there when nothing fits`);
  }
  return { wrong, better, pages };
}

/**
 * The parent of a principle's shared explanation: the page the model named, unless it sits below a note
 * that rests on it; otherwise the first hub above one of those notes. Null when there is no such hub.
 */
export function explanationParent(layout: Layout, place: (parent: string | null) => Layout, slug: string, named: string | null, users: readonly KnowNote[]): string | null {
  if (named !== null) {
    const { tree, at } = place(named);
    const n = at(slug);
    if (parentProblem(tree, n) === null && !tree.pathOf(n).some((x) => users.some((u) => u.path === x.path))) return tree.parentOf(n)?.slug ?? null;
  }
  for (const u of users) {
    const hub = layout.tree.hubAbove(u);
    if (hub !== null && listable(hub) && hub.folders.length <= 2) return hub.slug;
  }
  return null;
}
