// Goal <-> vault traceability (#37). A chart cell is a pillar or an action. It
// lists the notes that serve it (`Notes:` in the year-goals note), and those
// notes name it back in their frontmatter `serves:`. Pure: the vault's notes
// come in as a catalog.
import type { Diagnostic } from "./model.ts";
import { parseDetailed } from "./parse.ts";

export interface Cell {
  /** `<pillar>` or `<pillar>/<action>`, each part a slug of its text. Not year-prefixed. */
  id: string;
  kind: "pillar" | "action";
  goal: string;
  pillar: string;
  /** The action's text, or null for a pillar. */
  action: string | null;
  /** The recurrence of a recurring action, such as "weekly", or null. */
  cadence: string | null;
  /** Note slugs the cell lists. */
  notes: string[];
  line: number;
}

export type NoteKind = "project" | "area" | "resource";

/** One note of `10-projects/`, `20-areas/` or `30-resources/`. */
export interface CatalogNote {
  slug: string;
  kind: NoteKind;
  /** Raw `serves:` entries, each `<year>/<cell id>`. */
  serves: string[];
}

/**
 * A cell id part: letters and digits of any script, lowercased, runs of anything
 * else as one hyphen. Latin accents are dropped ("Café" -> "cafe"); other marks are
 * kept, so "日本語" and "が" keep their meaning rather than vanishing.
 */
export function slugify(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

const named = (c: Cell): boolean => !c.id.split("/").includes("");

/** Every cell of a year-goals note, in note order, named or not. */
function allCells(text: string): Cell[] {
  const out: Cell[] = [];
  for (const g of parseDetailed(text).mainGoals) {
    for (const p of g.pillars) {
      const pid = slugify(p.text);
      out.push({ id: pid, kind: "pillar", goal: g.text, pillar: p.text, action: null, cadence: null, notes: p.notes, line: p.line });
      for (const a of p.actions) {
        out.push({ id: `${pid}/${slugify(a.text)}`, kind: "action", goal: g.text, pillar: p.text, action: a.text, cadence: a.cadence, notes: a.notes, line: a.line });
      }
    }
  }
  return out;
}

/** Every traceable cell of a year-goals note, in note order. */
export function cells(text: string): Cell[] {
  return allCells(text).filter(named);
}

/** Cells whose pillar or action text has no letter or digit, so they get no id and can't be traced: one error each. */
export function unnamedCells(text: string): Diagnostic[] {
  return allCells(text).filter((c) => !named(c)).map((c) => ({
    severity: "error",
    where: `line ${c.line}`,
    message: `${c.kind} "${c.action ?? c.pillar}" has no letter or digit, so it gets no cell id and can't be traced: reword it`,
  }));
}

/** Cells that share an id with another cell. Links to such an id are ambiguous. */
export function duplicates(all: readonly Cell[], id: string): Cell[] {
  const same = all.filter((c) => c.id === id);
  return same.length > 1 ? same : [];
}

const ref = (year: number, id: string): string => `${year}/${id}`;
const servesCell = (n: CatalogNote, year: number, id: string): boolean => n.serves.includes(ref(year, id));

export interface CellTrace {
  cell: Cell;
  /** The catalog notes serving the cell, by either direction of the link. */
  notes: CatalogNote[];
  /** Listed by the cell but not in the vault. */
  missing: string[];
}

export function traceCell(year: number, all: readonly Cell[], catalog: readonly CatalogNote[], id: string): CellTrace | null {
  const same = all.filter((c) => c.id === id);
  const cell = same[0];
  if (!cell || same.length > 1) return null;
  const notes = catalog.filter((n) => cell.notes.includes(n.slug) || servesCell(n, year, id));
  return { cell, notes, missing: cell.notes.filter((s) => !catalog.some((n) => n.slug === s)) };
}

/** The cells a note serves, by either direction of the link. */
export function traceNote(year: number, all: readonly Cell[], note: CatalogNote): Cell[] {
  return all.filter((c) => c.notes.includes(note.slug) || servesCell(note, year, c.id));
}

/**
 * Cells whose pillar touches one of `areas`: the candidates to propose for a
 * new project linked to those areas. A proposal only; the operator accepts or prunes it.
 */
export function proposeCells(text: string, areas: readonly string[]): Cell[] {
  const wanted = new Set(areas);
  const all = cells(text);
  const out: Cell[] = [];
  for (const g of parseDetailed(text).mainGoals) {
    for (const p of g.pillars) {
      if (!p.areas.some((a) => wanted.has(a))) continue;
      out.push(...all.filter((c) => c.goal === g.text && c.pillar === p.text));
    }
  }
  return out;
}

/**
 * Check the links of a year's cells against the vault. A link to a missing
 * note, or a `serves:` naming a cell that isn't there, is an error. A link
 * only one side states is a warning.
 */
export function checkLinks(year: number, all: readonly Cell[], catalog: readonly CatalogNote[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const bySlug = new Map(catalog.map((n) => [n.slug, n]));
  const reported = new Set<string>();
  for (const c of all) {
    const where = `line ${c.line} (cell ${c.id})`;
    const dup = duplicates(all, c.id);
    if (dup.length > 0 && !reported.has(c.id)) {
      reported.add(c.id);
      out.push({ severity: "error", where, message: `cell id ${c.id} is shared by ${dup.length} cells (lines ${dup.map((d) => d.line).join(", ")}), so links to it are ambiguous: rename all but one` });
    }
    for (const s of c.notes) {
      const n = bySlug.get(s);
      if (!n) out.push({ severity: "error", where, message: `links [[${s}]], which has no note in 10-projects/, 20-areas/ or 30-resources/` });
      else if (!servesCell(n, year, c.id)) out.push({ severity: "warning", where, message: `links [[${s}]], which doesn't name this cell back: add \`serves: ["${ref(year, c.id)}"]\` to it` });
    }
  }
  for (const n of catalog) {
    for (const s of n.serves) {
      const m = /^(\d{4})\/(.+)$/.exec(s);
      if (!m || Number(m[1]) !== year) continue;
      const id = m[2] ?? "";
      const where = `${n.slug} (serves ${s})`;
      const cell = all.find((c) => c.id === id);
      if (!cell) out.push({ severity: "error", where, message: `serves ${s}, but ${year} has no cell ${id}` });
      else if (!cell.notes.includes(n.slug)) out.push({ severity: "warning", where, message: `serves ${s}, which doesn't list [[${n.slug}]]: add it to the cell's Notes:` });
    }
  }
  return out;
}
