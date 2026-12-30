// Reads the vault from disk. readIndex reads resources, areas and projects on
// every call (no cache): the parent of a resource note is its folder; nothing
// else is stored (ADR-0011).
import { readdirSync, readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import type { VaultFiles } from "../application/ports.ts";
import { opensFrontmatter, parseFrontmatter, splitFrontmatter, type ParsedFrontmatter } from "../domain/frontmatter.ts";
import { AREAS_DIR, PROJECTS_DIR, RESOURCES_DIR } from "../domain/layout.ts";
import type { KnowFolder, KnowIndex, KnowNote, NoteKind } from "../domain/model.ts";
import { VaultIndex } from "../domain/names.ts";
import { noteFromText } from "../domain/note.ts";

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
  walk(root, AREAS_DIR, "area", notes, folders);
  walk(root, PROJECTS_DIR, "project", notes, folders);
  return { notes, folders };
}

/** The vault at `root`, for the application layer. */
export function vaultFiles(root: string): VaultFiles {
  return { notes: () => readIndex(root) };
}

/** Frontmatter of a file, reading at most `capBytes` (DES-007: 8 KB). */
export async function readFrontmatter(file: string, capBytes = 8192): Promise<ParsedFrontmatter> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(capBytes);
    const { bytesRead } = await fh.read(buf, 0, capBytes, 0);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    if (!opensFrontmatter(text)) return { data: null, error: null };
    const split = splitFrontmatter(text);
    if (split.yaml === null) return { data: null, error: `no closing --- within ${capBytes} bytes` };
    return parseFrontmatter(split.yaml);
  } finally {
    await fh.close();
  }
}

/** The vault's names: every file under root except dot-directories and node_modules; symlinked directories aren't followed. */
export function buildNames(root: string): VaultIndex {
  const idx = VaultIndex.empty(root);
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop() ?? "";
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!e.name.startsWith(".") && e.name !== "node_modules") stack.push(r);
      } else if (e.isFile() || e.isSymbolicLink()) {
        idx.add(r);
      }
    }
  }
  return idx;
}
