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
