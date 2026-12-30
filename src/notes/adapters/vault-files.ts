// Reads resources, areas and projects from disk on every call (no cache). The
// parent of a resource note is its folder; nothing else is stored (ADR-0011).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter, splitFrontmatter } from "../../ingest/frontmatter.ts";
import { RESOURCES_DIR, type KnowFolder, type KnowIndex, type KnowNote, type NoteKind } from "../domain/model.ts";

const SKIPPED_DIRS = new Set(["attachments", "node_modules"]);

function listDir(abs: string): { name: string; dir: boolean }[] {
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isFile())
      .map((e) => ({ name: e.name, dir: e.isDirectory() }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch {
    return [];
  }
}

/** A note as the index holds it, from its text. The ingester uses it to check a note before writing it. */
export function noteFromText(rel: string, text: string, kind: NoteKind, folders: string[]): KnowNote {
  const split = splitFrontmatter(text);
  const parsed = parseFrontmatter(split.yaml);
  return {
    path: rel, slug: path.posix.basename(rel, ".md"), kind, folders, text,
    fm: parsed.data, fmError: parsed.error ?? (split.yaml === null ? "no frontmatter" : null), body: split.body,
  };
}

function readNote(root: string, rel: string, kind: NoteKind, folders: string[]): KnowNote {
  return noteFromText(rel, readFileSync(path.join(root, rel), "utf8"), kind, folders);
}

/** Every `.md` under `<root>/<top>`, other than READMEs, in path order. `attachments/` folders aren't structure. */
function walk(root: string, top: string, kind: NoteKind, notes: KnowNote[], folders: KnowFolder[]): void {
  const visit = (rel: string, dirs: string[]): void => {
    for (const e of listDir(path.join(root, rel))) {
      const child = `${rel}/${e.name}`;
      if (e.dir) {
        if (e.name.startsWith(".") || SKIPPED_DIRS.has(e.name)) continue;
        if (kind === "resource") folders.push({ path: child, depth: dirs.length + 1 });
        visit(child, [...dirs, e.name]);
      } else if (e.name.endsWith(".md") && !e.name.startsWith(".") && e.name.toLowerCase() !== "readme.md") {
        notes.push(readNote(root, child, kind, kind === "resource" ? dirs : []));
      }
    }
  };
  visit(top, []);
}

export function readIndex(root: string): KnowIndex {
  const notes: KnowNote[] = [];
  const folders: KnowFolder[] = [];
  walk(root, RESOURCES_DIR, "resource", notes, folders);
  walk(root, "20-areas", "area", notes, folders);
  walk(root, "10-projects", "project", notes, folders);
  return { notes, folders };
}
