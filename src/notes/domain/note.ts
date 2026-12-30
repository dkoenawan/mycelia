// One note's text as the knowledge index holds it.
import path from "node:path";
import { parseFrontmatter, splitFrontmatter } from "./frontmatter.ts";
import type { KnowNote, NoteKind } from "./model.ts";

/** A note as the index holds it, from its text. The ingester uses it to check a note before writing it. */
export function noteFromText(rel: string, text: string, kind: NoteKind, folders: string[]): KnowNote {
  const split = splitFrontmatter(text);
  const parsed = parseFrontmatter(split.yaml);
  return {
    path: rel, slug: path.posix.basename(rel, ".md"), kind, folders, text,
    fm: parsed.data, fmError: parsed.error ?? (split.yaml === null ? "no frontmatter" : null), body: split.body,
  };
}
