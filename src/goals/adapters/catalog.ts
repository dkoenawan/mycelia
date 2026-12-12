// The note catalog (#37): the notes of 10-projects/, 20-areas/ and 30-resources/
// with the `serves:` cells each names. Read only.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { NoteCatalog } from "../application/ports.ts";
import { readFrontmatter, toLines } from "../domain/frontmatter.ts";
import type { CatalogNote, NoteKind } from "../domain/trace.ts";

const DIRS: readonly [string, NoteKind][] = [["10-projects", "project"], ["20-areas", "area"], ["30-resources", "resource"]];

async function mdFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return [];
    throw e;
  }
  const out: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await mdFiles(p)));
    else if (e.isFile() && e.name.endsWith(".md") && e.name !== "README.md") out.push(p);
  }
  return out;
}

export class FsNoteCatalog implements NoteCatalog {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async list(): Promise<CatalogNote[]> {
    const out: CatalogNote[] = [];
    const seen = new Set<string>();
    for (const [dir, kind] of DIRS) {
      for (const file of await mdFiles(path.join(this.root, dir))) {
        const slug = path.basename(file, ".md");
        if (seen.has(slug)) continue;
        seen.add(slug);
        const raw = readFrontmatter(toLines(await readFile(file, "utf8"))).data?.["serves"];
        const serves = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).filter((s): s is string => typeof s === "string").map((s) => s.trim());
        out.push({ slug, kind, serves });
      }
    }
    return out;
  }
}
