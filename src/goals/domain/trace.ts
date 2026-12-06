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

export function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Every cell of a year-goals note, in note order. */
export function cells(text: string): Cell[] {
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
  return out.filter((c) => !c.id.split("/").includes(""));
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
  const cell = all.find((c) => c.id === id);
  if (!cell) return null;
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
  const out: Cell[] = [];
  for (const g of parseDetailed(text).mainGoals) {
    for (const p of g.pillars) {
      if (!p.areas.some((a) => wanted.has(a))) continue;
      out.push(...cells(text).filter((c) => c.goal === g.text && c.pillar === p.text));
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
  const ids = new Set<string>();
  for (const c of all) {
    const where = `line ${c.line} (cell ${c.id})`;
    if (ids.has(c.id)) out.push({ severity: "warning", where, message: `duplicate cell id ${c.id}: links to it are ambiguous; rename one of them` });
    ids.add(c.id);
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
