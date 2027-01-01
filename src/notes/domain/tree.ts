// The tree of notes (ADR-0012): each note names one broader note in `parent`, up to
// an area. This is the only place that works out a parent, and what follows from it:
// the path, the level, the children, and the folder a note belongs in. Pure, and
// nothing it works out is stored. Until a note has a parent it stays on the list of
// the hub of its folder.
import path from "node:path";
import { RESOURCES_DIR } from "./layout.ts";
import type { KnowNote } from "./model.ts";

const PARENT = /^\[\[([^[\]|#^/\\\n]+)\]\]$/;

const typeOf = (n: KnowNote): unknown => n.fm?.["type"];
const isHub = (n: KnowNote): boolean => typeOf(n) === "hub";
/** Resource notes, apart from the operator's corrections: those instruct Claude and stay out of the tree. */
const inTree = (n: KnowNote): boolean => n.kind === "resource" && typeOf(n) !== "feedback";
/** The notes a parent may be, besides an area. */
const mayHold = (n: KnowNote): boolean => n.kind === "resource" && (typeOf(n) === "resource" || isHub(n));

/** The note a frontmatter's `parent` links to, or null when there is none or it is badly written. */
export function parentSlug(fm: Record<string, unknown> | null): string | null {
  const v = fm?.["parent"];
  return typeof v === "string" ? (PARENT.exec(v)?.[1] ?? null) : null;
}

/** `30-resources/a/b` for folders [a, b]. */
export const branchDir = (folders: readonly string[]): string => [RESOURCES_DIR, ...folders].join("/");

/** A folder's own page: the note with the folder's name. */
export const pagePath = (dir: string): string => `${dir}/${path.posix.basename(dir)}.md`;

const isPage = (n: KnowNote): boolean => n.folders.length > 0 && n.path === pagePath(branchDir(n.folders));

/** The folder a note belongs in under `parent` (the brief's folder table), or why that parent isn't allowed. */
function placeUnder(n: KnowNote, parent: KnowNote): { folders: string[] } | { problem: string } {
  const link = `[[${parent.slug}]]`;
  if (parent.path === n.path) return { problem: "a note can't be its own parent" };
  if (parent.kind === "area") return isHub(n) ? { folders: [n.slug] } : { problem: `${link} is an area, and only a subject's hub sits directly under an area` };
  if (!mayHold(parent)) return { problem: `${link} can't be a parent: use an area, a hub or a resource note` };
  if (!isHub(n)) return { folders: parent.folders };
  const subject = parent.folders[0];
  return subject === undefined ? { problem: `${link} is unfiled, and a hub needs a parent in a subject, or an area` } : { folders: [subject, n.slug] };
}

export class NoteTree {
  private readonly byName = new Map<string, KnowNote[]>();
  /** Parents that can be used, by the note's path. */
  private readonly parents = new Map<string, KnowNote>();
  private readonly problems = new Map<string, string>();
  private readonly folders = new Map<string, string[]>();
  private readonly children = new Map<string, KnowNote[]>();
  /** Notes with no usable parent, by the folder whose hub lists them. */
  private readonly unplaced = new Map<string, KnowNote[]>();

  constructor(notes: readonly KnowNote[]) {
    const push = (map: Map<string, KnowNote[]>, key: string, n: KnowNote): void => {
      const list = map.get(key);
      if (list) list.push(n);
      else map.set(key, [n]);
    };
    for (const n of notes) push(this.byName, n.slug.toLowerCase(), n);
    const members = notes.filter(inTree);
    for (const n of members) this.link(n);
    // Every note of a loop has the problem; a note that only leads into one doesn't.
    const loops = members.map((n) => ({ n, loop: this.loopOf(n) })).filter((x) => x.loop !== null);
    for (const { n, loop } of loops) this.problems.set(n.path, `the parents go round in a loop: ${(loop ?? []).join(" > ")}`);
    for (const { n } of loops) { this.parents.delete(n.path); this.folders.delete(n.path); }
    for (const n of members) {
      const parent = this.parents.get(n.path);
      if (parent) push(this.children, parent.path, n);
      else {
        const dir = this.listDir(n);
        if (dir !== null) push(this.unplaced, dir, n);
      }
    }
  }

  private link(n: KnowNote): void {
    const raw = n.fm?.["parent"];
    if (raw === undefined || raw === null || raw === "") return;
    const bad = (problem: string): void => { this.problems.set(n.path, problem); };
    const slug = parentSlug(n.fm);
    if (slug === null) { bad('`parent` must be one quoted link to a note\'s file name: parent: "[[slug]]"'); return; }
    const named = this.byName.get(slug.toLowerCase()) ?? [];
    const parent = named[0];
    if (parent === undefined) { bad(`[[${slug}]] isn't the file name of an area, a hub or a resource note`); return; }
    if (named.length > 1) { bad(`${String(named.length)} notes are named [[${slug}]], so the parent isn't clear`); return; }
    const place = placeUnder(n, parent);
    if ("problem" in place) { bad(place.problem); return; }
    this.parents.set(n.path, parent);
    this.folders.set(n.path, place.folders);
  }

  /** The loop `n` is part of, as names from `n` back to itself, or null. */
  private loopOf(n: KnowNote): string[] | null {
    const seen = new Set<string>();
    const names = [n.slug];
    for (let p = this.parents.get(n.path); p !== undefined && !seen.has(p.path); p = this.parents.get(p.path)) {
      names.push(p.slug);
      if (p.path === n.path) return names;
      seen.add(p.path);
    }
    return null;
  }

  /** The folder whose hub lists `n` while it has no parent: its own, or the one above for a folder's page. */
  private listDir(n: KnowNote): string | null {
    if (!isPage(n)) return n.folders.length > 0 ? branchDir(n.folders) : null;
    return n.folders.length === 2 ? branchDir(n.folders.slice(0, 1)) : null;
  }

  /** The broader note `n` names, when it can be used. */
  parentOf(n: KnowNote): KnowNote | null {
    return this.parents.get(n.path) ?? null;
  }

  /** What is wrong with `n`'s parent, or null. */
  problemOf(n: KnowNote): string | null {
    return this.problems.get(n.path) ?? null;
  }

  /** True when `n` needs a parent and names none: a resource note or a hub. */
  lacksParent(n: KnowNote): boolean {
    return mayHold(n) && !this.parents.has(n.path) && !this.problems.has(n.path);
  }

  /** True when `n` needs a parent and has none that can be used. */
  needsParent(n: KnowNote): boolean {
    return mayHold(n) && !this.parents.has(n.path);
  }

  /** From the broadest note down to `n` itself. It starts at an area only when every parent on the way is set. */
  pathOf(n: KnowNote): KnowNote[] {
    const out = [n];
    for (let p = this.parentOf(n); p !== null; p = this.parentOf(p)) out.unshift(p);
    return out;
  }

  /** An area is level 1. Null when the path doesn't start at an area. */
  levelOf(n: KnowNote): number | null {
    const up = this.pathOf(n);
    return up[0]?.kind === "area" ? up.length : null;
  }

  /** The area `n`'s path starts at, or null when it stops before one. */
  areaOf(n: KnowNote): KnowNote | null {
    const top = this.pathOf(n)[0];
    return top?.kind === "area" ? top : null;
  }

  /** The first hub above `n`: on its path, or the one that lists the top of that path while it has no parent. */
  hubAbove(n: KnowNote): KnowNote | null {
    for (let at = n; ;) {
      const up = this.parentOf(at);
      if (up === null) {
        const dir = this.listDir(at);
        return dir === null ? null : (this.byName.get(path.posix.basename(dir).toLowerCase()) ?? []).find((x) => x.path === pagePath(dir)) ?? null;
      }
      if (isHub(up)) return up;
      at = up;
    }
  }

  /** The folder `n` belongs in, as folders under `30-resources/`. Null without a usable parent. */
  folderOf(n: KnowNote): string[] | null {
    return this.folders.get(n.path) ?? null;
  }

  /** What the hub of `dir` lists: the notes that name it as parent, and those in the folder with no usable parent yet. */
  listOf(dir: string): KnowNote[] {
    return [...(this.children.get(pagePath(dir)) ?? []), ...(this.unplaced.get(dir) ?? [])];
  }

  /** The notes directly inside `n`. For a hub this is its list. */
  insideOf(n: KnowNote): KnowNote[] {
    return isPage(n) ? this.listOf(branchDir(n.folders)) : (this.children.get(n.path) ?? []);
  }

  /** The notes next to `n`: the others inside its parent, or on its folder's list while it has none. */
  nextTo(n: KnowNote): KnowNote[] {
    const parent = this.parentOf(n);
    const dir = parent === null && inTree(n) ? this.listDir(n) : null;
    const all = parent !== null ? this.insideOf(parent) : dir !== null ? this.listOf(dir) : [];
    return all.filter((x) => x.path !== n.path);
  }

  /** How many notes sit inside `n`, at any depth. Hubs aren't counted. */
  countBelow(n: KnowNote): number {
    const seen = new Set([n.path]);
    const todo = [n];
    let count = 0;
    for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
      for (const c of this.insideOf(at)) {
        if (seen.has(c.path)) continue;
        seen.add(c.path);
        todo.push(c);
        if (!isHub(c)) count++;
      }
    }
    return count;
  }
}

/** A note that isn't written yet. `hub`: a subject's new page, whose parent is an area. */
export interface NewNote { slug: string; parent: string | null; hub?: boolean; /** For the list of its hub. */ description?: string }

/**
 * The new notes as the tree sees them, in the order given, each in the folder its parent gives. A parent
 * may be another new note. One whose parent can't be used gets no folder, and NoteTree says why.
 */
export function addNotes(notes: readonly KnowNote[], added: readonly NewNote[]): KnowNote[] {
  const lower = (s: string): string => s.toLowerCase();
  const done = new Map<NewNote, KnowNote>();
  const find = (name: string): KnowNote | undefined => [...done.values(), ...notes].find((n) => lower(n.slug) === lower(name));
  const make = (a: NewNote, folders: string[]): KnowNote => ({
    path: pathIn(folders, a), slug: a.slug, kind: "resource", folders, text: "", fmError: null, body: "",
    fm: { name: a.slug, type: a.hub ? "hub" : "resource", ...(a.parent === null ? {} : { parent: `[[${a.parent}]]` }), ...(a.description === undefined ? {} : { description: a.description }) },
  });
  let left = [...added];
  for (;;) {
    const next = left.find((a) => a.parent === null || !left.some((b) => lower(b.slug) === lower(a.parent ?? "")));
    if (next === undefined) break;
    const parent = next.parent === null ? undefined : find(next.parent);
    const place = parent === undefined ? null : placeUnder(make(next, []), parent);
    done.set(next, make(next, place !== null && "folders" in place ? place.folders : []));
    left = left.filter((a) => a !== next);
  }
  // What is left goes round in a loop.
  return added.map((a) => done.get(a) ?? make(a, []));
}

const pathIn = (folders: readonly string[], n: Pick<KnowNote, "slug">): string => `${branchDir(folders)}/${n.slug}.md`;

export type Placed =
  /** `notes` is every note after the change, and `moves` the files that change folder: the note's own first. */
  | { ok: true; note: KnowNote; parent: KnowNote; notes: KnowNote[]; moves: { from: string; to: string }[] }
  | { ok: false; problem: string };

/**
 * `n` under another parent, with the notes below it that are filed with it going along. Says why not
 * when the parent can't be used, or when the note would leave its subject: the links on both sides
 * would have to change. An unfiled note is filed.
 */
export function placeNote(notes: readonly KnowNote[], n: KnowNote, parent: string): Placed {
  if (!mayHold(n)) return { ok: false, problem: "only a resource note or a hub has a parent" };
  const set: KnowNote = { ...n, fm: { ...n.fm, parent: `[[${parent}]]` } };
  const next = notes.map((x) => (x.path === n.path ? set : x));
  const tree = new NoteTree(next);
  const up = tree.parentOf(set);
  const folders = tree.folderOf(set);
  if (up === null || folders === null) return { ok: false, problem: tree.problemOf(set) ?? "the parent can't be used" };
  const from = n.folders.join("/");
  if (folders.join("/") === from) return { ok: true, note: set, parent: up, notes: next, moves: [] };
  const place = folders.length > 0 ? branchDir(folders) : `${RESOURCES_DIR}/ (unfiled)`;
  if (from !== "" && folders[0] !== n.folders[0]) return { ok: false, problem: `[[${up.slug}]] would move it from the subject "${n.folders[0] ?? ""}" to ${place}, and a move to another subject isn't supported: links on both sides would have to change` };
  if (isHub(n)) return { ok: false, problem: `[[${up.slug}]] would move this hub to ${place}, and a hub stays with its folder` };
  const going = new Set([n.path]);
  const todo = [set];
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    for (const c of tree.insideOf(at)) if (!isHub(c) && !going.has(c.path) && c.folders.join("/") === from) { going.add(c.path); todo.push(c); }
  }
  const moved = new Map([...going].map((p) => [p, next.find((x) => x.path === p)] as const).flatMap(([p, x]) => (x ? [[p, { ...x, path: pathIn(folders, x), folders }] as const] : [])));
  return {
    ok: true, note: moved.get(n.path) ?? set, parent: up, notes: next.map((x) => moved.get(x.path) ?? x),
    moves: [...moved].map(([p, x]) => ({ from: p, to: x.path })),
  };
}

/**
 * The order to set `wanted` parents in (note name to parent name, both lower case): from the top of the
 * tree down, so that a parent is in its place before its children. The names that would make a loop are apart.
 */
export function topDown(notes: readonly KnowNote[], wanted: ReadonlyMap<string, string>): { order: string[]; loops: Set<string> } {
  const tree = new NoteTree(notes);
  const now = new Map(notes.flatMap((n) => { const p = tree.parentOf(n); return p === null ? [] : [[n.slug.toLowerCase(), p.slug.toLowerCase()] as const]; }));
  const depth = new Map<string, number>();
  const loops = new Set<string>();
  for (const name of wanted.keys()) {
    const seen = new Set<string>();
    let at: string | undefined = name;
    while (at !== undefined && !seen.has(at)) { seen.add(at); at = wanted.get(at) ?? now.get(at); }
    if (at === name) loops.add(name);
    depth.set(name, seen.size);
  }
  const order = [...wanted.keys()].sort((a, b) => (depth.get(a) ?? 0) - (depth.get(b) ?? 0) || (a < b ? -1 : 1));
  return { order, loops };
}
