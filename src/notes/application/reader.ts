// The vault reader (#51, #66): `map`, `find`, `near` and `open` over the knowledge
// index. The first three show the tree of notes (ADR-0012); a note with no parent yet is
// shown by its folder. `map`, `find` and `near` list notes and are capped; `open` returns a note
// whole (up to the 256 KB read limit) or one section. What keeps a caller's context
// small is the reader call that uses these tools in its own context and returns a
// short cited answer (ask.ts, ADR-0011 amendment), not a cap here. Pure of I/O.
import { aliasesOf, SearchIndex } from "./search.ts";
import { capText, label, oneLine, sanitiseBlock } from "./text.ts";
import type { KnowIndex, KnowNote } from "../domain/model.ts";
import { branchDir, NoteTree } from "../domain/tree.ts";

/** Caps on the final text of the listing replies, in tokens (characters / 4). `open` has none. */
export const CAPS = { map: 2500, find: 800, near: 500 } as const;
export const MAX_RESULTS = 8;
/** Notes are read up to this many bytes (ADR-0006's read limit). */
export const MAX_NOTE_CHARS = 256 * 1024;
const DESC_CHARS = 140;
const NEAR_PER_TYPE = 12;

export type ReplyKind = "ok" | "usage" | "missing";

export interface Reply {
  text: string;
  kind: ReplyKind;
}

export type Command = "map" | "find" | "near" | "open";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function branchOf(n: KnowNote): string {
  if (n.kind === "area") return "areas";
  if (n.kind === "project") return "projects";
  return n.folders.length > 0 ? n.folders.join("/") : "unfiled";
}

const isHub = (n: KnowNote): boolean => n.kind === "resource" && n.folders.length > 0 && n.slug === n.folders[n.folders.length - 1];
const bySlug = (a: KnowNote, b: KnowNote): number => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : a.path < b.path ? -1 : 1);

function wikilinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\[\[([^\]\n|#]{1,120})(?:[|#][^\]\n]*)?\]\]/g)) out.push((m[1] ?? "").trim());
  return out;
}

function listTyped(type: string, slugs: string[]): string {
  if (slugs.length === 0) return `${type}: (none)`;
  const shown = slugs.slice(0, NEAR_PER_TYPE).map((s) => oneLine(s, 60));
  return `${type}: ${shown.join(", ")}${slugs.length > shown.length ? `, +${slugs.length - shown.length} more` : ""}`;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

interface Outline {
  /** Line index of each heading, its level and its text. */
  heads: { line: number; level: number; text: string }[];
  lines: string[];
}

function outline(body: string): Outline {
  const lines = body.split("\n");
  const heads: Outline["heads"] = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l) : null;
    if (m) heads.push({ line: i, level: (m[1] ?? "").length, text: oneLine(m[2], 80) });
  });
  return { heads, lines };
}

function section(o: Outline, idx: number): string {
  const h = o.heads[idx];
  if (!h) return "";
  const next = o.heads.slice(idx + 1).find((x) => x.level <= h.level);
  return o.lines.slice(h.line, next ? next.line : o.lines.length).join("\n").trim();
}

export class KnowReader {
  private readonly search: SearchIndex;
  private readonly notes: KnowNote[];
  private readonly tree: NoteTree;

  constructor(index: KnowIndex) {
    this.notes = index.notes.map((n) => (n.text.length > MAX_NOTE_CHARS ? { ...n, body: n.body.slice(0, MAX_NOTE_CHARS) } : n)).sort(bySlug);
    this.search = new SearchIndex(this.notes);
    this.tree = new NoteTree(this.notes);
  }

  /** The names from the area down to `n`, with a mark in front when the path stops before an area. */
  private pathText(notes: readonly KnowNote[]): string {
    const names = notes.map((n) => oneLine(n.slug, 60));
    return (notes[0]?.kind === "area" ? names : ["(no area)", ...names]).join(" > ");
  }

  /** The one place a reply is made: the cap, when the command has one, applies to the final text. */
  private reply(kind: ReplyKind, body: string, cap?: number): Reply {
    return { text: cap === undefined ? body : capText(body, cap), kind };
  }

  /** The canonical slug of a note, or undefined: how code checks a reader's citations. */
  slugOf(slug: string): string | undefined {
    return this.resolve(slug)?.slug;
  }

  private resolve(slug: string): KnowNote | undefined {
    const want = slug.trim().toLowerCase();
    return this.notes.find((n) => n.slug.toLowerCase() === want) ?? this.notes.find((n) => aliasesOf(n).some((a) => a.toLowerCase() === want));
  }

  // ---- map ---------------------------------------------------------------

  /** `slug: label (12 notes; topics: a, b)`. The brackets are left out when nothing is inside. */
  private mapLine(slug: string, description: unknown, count: number, inside?: { name: string; slugs: string[] }): string {
    const parts = [
      ...(count > 0 ? [plural(count, "note")] : []),
      ...(inside && inside.slugs.length > 0 ? [`${inside.name}: ${inside.slugs.slice(0, 10).map((s) => oneLine(s, 40)).join(", ")}${inside.slugs.length > 10 ? `, +${inside.slugs.length - 10} more` : ""}`] : []),
    ];
    return `${oneLine(slug, 60)}: ${label(description, slug)}${parts.length > 0 ? ` (${parts.join("; ")})` : ""}`;
  }

  private noParentLine(): string[] {
    const n = this.notes.filter((x) => this.tree.lacksParent(x)).length;
    return n > 0 ? [`no parent yet: ${plural(n, "note")}`] : [];
  }

  map(name?: string): Reply {
    const arg = name?.trim() ?? "";
    const resources = this.notes.filter((n) => n.kind === "resource");
    const subjects = [...new Set(resources.filter((n) => n.folders.length > 0).map((n) => n.folders[0] ?? ""))].sort();
    const inFolder = (folders: string[]): KnowNote[] => resources.filter((n) => folders.every((f, i) => n.folders[i] === f));
    const pageOf = (folders: string[]): KnowNote | undefined => resources.find((n) => isHub(n) && n.folders.join("/") === folders.join("/"));
    const topicsOf = (subject: string): string[] => [...new Set(inFolder([subject]).filter((n) => n.folders.length > 1).map((n) => n.folders[1] ?? ""))].sort();
    const countIn = (folders: string[]): number => inFolder(folders).filter((n) => !isHub(n)).length;

    if (arg === "") {
      const lines: string[] = [];
      const areas = this.notes.filter((n) => n.kind === "area");
      if (areas.length > 0) lines.push("areas:");
      for (const a of areas) lines.push(`  ${this.mapLine(a.slug, a.fm?.["description"], this.tree.countBelow(a), { name: "subjects", slugs: this.tree.insideOf(a).map((n) => n.slug) })}`);
      // Until every subject has a parent, the ones with none are shown by their folder.
      const loose = subjects.filter((s) => { const page = pageOf([s]); return page === undefined || this.tree.parentOf(page) === null; });
      if (loose.length > 0) lines.push("subjects in no area yet:");
      for (const s of loose) lines.push(`  ${this.mapLine(s, pageOf([s])?.fm?.["description"], countIn([s]), { name: "topics", slugs: topicsOf(s) })}`);
      lines.push(...this.noParentLine());
      const unfiled = resources.filter((n) => n.folders.length === 0).length;
      if (unfiled > 0) lines.push(`unfiled: ${plural(unfiled, "note")} in the resources root`);
      const projects = this.notes.filter((n) => n.kind === "project").length;
      lines.push(`also: ${plural(projects, "project note")} (use find)`);
      return this.reply("ok", lines.join("\n"), CAPS.map);
    }

    const want = arg.toLowerCase();
    const named = this.notes.filter((n) => n.slug.toLowerCase() === want && n.kind !== "project");
    const at = named.find((n) => this.tree.insideOf(n).length > 0) ?? named[0];
    const subject = subjects.find((s) => s.toLowerCase() === want);
    if (at === undefined && subject === undefined) {
      const known = [...this.notes.filter((n) => n.kind === "area").map((n) => n.slug), ...subjects];
      return this.reply("missing", `No area, subject or note "${oneLine(arg, 60)}". Areas and subjects: ${known.map((s) => oneLine(s, 40)).join(", ") || "none"}.`, CAPS.map);
    }
    const inside = at !== undefined ? this.tree.insideOf(at) : this.tree.listOf(branchDir([subject ?? ""]));
    const lines = [oneLine(at?.slug ?? subject, 60), ...inside.sort(bySlug).map((n) => `  ${this.mapLine(n.slug, n.fm?.["description"], this.tree.countBelow(n))}`)];
    // A topic folder without its hub is on no list.
    if (subject !== undefined && (at === undefined || isHub(at))) for (const t of topicsOf(subject)) if (!pageOf([subject, t])) lines.push(`  ${this.mapLine(t, undefined, countIn([subject, t]))}`);
    if (lines.length === 1) lines.push("  (nothing inside)");
    return this.reply("ok", [...lines, ...this.noParentLine()].join("\n"), CAPS.map);
  }

  // ---- find --------------------------------------------------------------

  /** The path down to a note's parent, or its folder while it has none. */
  private whereIs(n: KnowNote): string {
    return this.tree.parentOf(n) !== null ? this.pathText(this.tree.pathOf(n).slice(0, -1)) : oneLine(branchOf(n), 60);
  }

  find(query: string): Reply {
    const q = oneLine(query, 200);
    if (q === "") return this.reply("usage", 'usage: find "words"', CAPS.find);
    const hits = this.search.rank(q, MAX_RESULTS);
    if (hits.length === 0) return this.reply("missing", `No notes match "${oneLine(q, 80)}". Try other words, or state what is missing.`, CAPS.find);
    const lines = hits.map((h) => `${oneLine(h.note.slug, 60)} | ${this.whereIs(h.note)} | ${oneLine(h.note.fm?.["description"], DESC_CHARS)} | ${h.field}`);
    return this.reply("ok", lines.join("\n"), CAPS.find);
  }

  // ---- near --------------------------------------------------------------

  near(slug: string): Reply {
    const n = this.resolve(slug);
    if (!n) return this.reply("missing", `No note "${oneLine(slug, 60)}". Use find.`, CAPS.near);
    const parent = this.tree.parentOf(n);
    const name = oneLine(n.slug, 60);
    const lines: string[] = [];
    const outside = n.kind === "project" ? "a project" : n.kind === "resource" && n.fm?.["type"] === "feedback" ? "a correction from the operator" : null;
    if (outside !== null) lines.push(`${name}, ${outside}, not in the tree`);
    else {
      const level = this.tree.levelOf(n);
      lines.push(`${name}, ${level === null ? "no level yet" : `level ${level}`}`);
      if (parent !== null || n.kind === "area") lines.push(`path: ${this.pathText(this.tree.pathOf(n))}`);
      const problem = this.tree.problemOf(n);
      const where = `in ${n.folders.length > 0 ? `the folder ${oneLine(branchOf(n), 60)}` : "no folder"}`;
      lines.push(`parent: ${parent !== null ? oneLine(parent.slug, 60) : n.kind === "area" ? "(none, an area is the top)" : problem !== null ? `(not usable: ${oneLine(problem, 160)}), ${where}` : `(none yet), ${where}`}`);
      const slugs = (notes: KnowNote[]): string[] => notes.sort(bySlug).map((x) => x.slug);
      lines.push(listTyped("next to it", slugs(this.tree.nextTo(n))), listTyped("inside it", slugs(this.tree.insideOf(n))));
    }
    const push = (type: string, slugs: string[]): void => { if (slugs.length > 0) lines.push(listTyped(type, slugs)); };

    const rel = n.fm?.["related"];
    const related = (Array.isArray(rel) ? rel : []).map(str).filter((s) => s !== "");
    const known = (s: string): KnowNote | undefined => this.resolve(s);
    push("related", [...new Set(related.map(known).filter((x): x is KnowNote => x !== undefined && x.path !== n.path).map((x) => x.slug))]);
    const linked = [...new Set(wikilinks(n.body).map(known).filter((x): x is KnowNote => x !== undefined && x.path !== n.path).map((x) => x.slug))];
    push("link", linked);
    return this.reply("ok", lines.join("\n"), CAPS.near);
  }

  // ---- open --------------------------------------------------------------

  open(slug: string, heading?: string): Reply {
    const n = this.resolve(slug);
    const h = heading?.trim() ?? "";
    if (!n) return this.reply("missing", `No note "${oneLine(slug, 60)}". Use find.`);
    const o = outline(n.body);
    const head = `# ${oneLine(n.slug, 60)} (${oneLine(branchOf(n), 60)})\n${oneLine(n.fm?.["description"], DESC_CHARS)}`;
    if (h === "") return this.reply("ok", `${head}\n\n${sanitiseBlock(n.body.trim())}`);
    const want = h.toLowerCase();
    const idx = o.heads.findIndex((x) => x.text.toLowerCase() === want);
    const at = idx >= 0 ? idx : o.heads.findIndex((x) => x.text.toLowerCase().startsWith(want));
    const found = at >= 0 ? at : o.heads.findIndex((x) => x.text.toLowerCase().includes(want));
    if (found < 0) {
      const list = o.heads.slice(0, 40).map((x) => `- ${x.text}`).join("\n");
      return this.reply("missing", `${head}\nNo heading "${oneLine(h, 60)}". Headings:\n${list}`);
    }
    return this.reply("ok", `${head}\n\n${sanitiseBlock(section(o, found))}`);
  }
}
