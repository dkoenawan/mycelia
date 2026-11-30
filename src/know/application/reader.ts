// The bounded vault reader (#51): `map`, `find`, `near` and `open` over the
// knowledge index, each reply capped, all of them drawing on one session budget.
// Pure of I/O: the index comes in, the session is plain data, and a miss goes
// to a callback (the CLI logs it under `.state/know/`).
import path from "node:path";
import { aliasesOf, SearchIndex } from "./search.ts";
import { capText, label, oneLine, sanitiseBlock, tokenCount } from "./text.ts";
import { RESOURCES_DIR, type KnowIndex, type KnowNote } from "../domain/model.ts";

/** Hard caps on the final text of a reply, in tokens (characters / 4). */
export const CAPS = { map: 2500, find: 500, near: 500, open: 2500 } as const;
/** The session budget. */
export const LIMITS = { tokens: 12_000, opens: 5 } as const;
export const MAX_RESULTS = 8;
/** Notes are read up to this many bytes (ADR-0006's read limit). */
export const MAX_NOTE_CHARS = 256 * 1024;
const DESC_CHARS = 140;
const NEAR_PER_TYPE = 12;
/** Room kept in a reply for its budget line. */
const FOOTER_RESERVE_CHARS = 90;
/** Below this many tokens left, nothing useful fits and the session counts as at its limit. */
const MIN_REPLY_TOKENS = 40;

export interface Session {
  /** Tokens spent on replies so far. */
  tokens: number;
  /** Keys of what was opened, `slug` or `slug#heading`. */
  opens: string[];
}

export function newSession(): Session {
  return { tokens: 0, opens: [] };
}

export type ReplyKind = "ok" | "usage" | "missing" | "limit";

export interface Reply {
  text: string;
  kind: ReplyKind;
}

export type Command = "map" | "find" | "near" | "open";
export type OnMiss = (command: Command, arg: string) => void;

const fmt = (n: number): string => n.toLocaleString("en-US");

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function branchOf(n: KnowNote): string {
  if (n.kind === "area") return "areas";
  if (n.kind === "project") return "projects";
  return n.folders.length > 0 ? n.folders.join("/") : "unfiled";
}

const dirOf = (n: KnowNote): string => path.posix.dirname(n.path);
const isHub = (n: KnowNote): boolean => n.kind === "resource" && n.folders.length > 0 && n.slug === n.folders[n.folders.length - 1];
const bySlug = (a: KnowNote, b: KnowNote): number => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : a.path < b.path ? -1 : 1);

function wikilinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\[\[([^\]\n|#]{1,120})(?:[|#][^\]\n]*)?\]\]/g)) out.push((m[1] ?? "").trim());
  return out;
}

function listTyped(type: string, slugs: string[]): string | null {
  if (slugs.length === 0) return null;
  const shown = slugs.slice(0, NEAR_PER_TYPE).map((s) => oneLine(s, 60));
  return `${type}: ${shown.join(", ")}${slugs.length > shown.length ? `, +${slugs.length - shown.length} more` : ""}`;
}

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
  private readonly session: Session;
  private readonly onMiss: OnMiss;

  constructor(index: KnowIndex, session: Session, onMiss: OnMiss = () => undefined) {
    this.session = session;
    this.onMiss = onMiss;
    this.notes = index.notes.map((n) => (n.text.length > MAX_NOTE_CHARS ? { ...n, body: n.body.slice(0, MAX_NOTE_CHARS) } : n)).sort(bySlug);
    this.search = new SearchIndex(this.notes);
  }

  /** What is left of the session. */
  left(): { tokens: number; opens: number } {
    return { tokens: Math.max(0, LIMITS.tokens - this.session.tokens), opens: Math.max(0, LIMITS.opens - this.session.opens.length) };
  }

  private atLimit(): boolean {
    const l = this.left();
    return l.tokens < MIN_REPLY_TOKENS || l.opens === 0;
  }

  /** The one place a reply is made: limit check, cap on the final text, budget line, charge. */
  private reply(command: Command, arg: string, kind: ReplyKind, cap: number, body: string, opened?: string): Reply {
    if (this.atLimit()) {
      this.onMiss(command, oneLine(arg, 200));
      return this.finish("limit", `Session budget used up (${fmt(LIMITS.tokens)} tokens or ${LIMITS.opens} opens). Answer from what you have, or state what is missing.`, cap);
    }
    if (opened !== undefined) this.session.opens.push(opened);
    return this.finish(kind, body, cap);
  }

  private finish(kind: ReplyKind, body: string, cap: number): Reply {
    const room = Math.min(cap, this.left().tokens);
    let text = "";
    let left = this.left();
    for (let i = 0; i < 3; i++) {
      const budgetLine = `[budget: ${fmt(left.tokens)} tokens left, ${left.opens} opens left]`;
      const bodyCap = Math.max(1, room - Math.ceil((budgetLine.length + 1) / 4));
      const clipped = capText(body, bodyCap);
      text = `${clipped}\n${budgetLine}`;
      const spent = tokenCount(text);
      const next = { tokens: Math.max(0, this.left().tokens - spent), opens: left.opens };
      if (next.tokens === left.tokens) break;
      left = next;
    }
    this.session.tokens = Math.min(LIMITS.tokens, this.session.tokens + tokenCount(text));
    return { text, kind };
  }

  private resolve(slug: string): KnowNote | undefined {
    const want = slug.trim().toLowerCase();
    return this.notes.find((n) => n.slug.toLowerCase() === want) ?? this.notes.find((n) => aliasesOf(n).some((a) => a.toLowerCase() === want));
  }

  // ---- map ---------------------------------------------------------------

  map(l1?: string): Reply {
    const arg = l1?.trim() ?? "";
    const resources = this.notes.filter((n) => n.kind === "resource");
    const hubDesc = (slug: string, dirs: string[]): unknown =>
      resources.find((n) => n.slug === slug && isHub(n) && n.folders.join("/") === dirs.join("/"))?.fm?.["description"];
    const l1s = [...new Set(resources.filter((n) => n.folders.length > 0).map((n) => n.folders[0] ?? ""))].sort();
    const count = (prefix: string[]): number => resources.filter((n) => !isHub(n) && n.folders.length >= prefix.length && prefix.every((p, i) => n.folders[i] === p)).length;
    const l2sOf = (l1name: string): string[] => [...new Set(resources.filter((n) => n.folders[0] === l1name && n.folders.length > 1).map((n) => n.folders[1] ?? ""))].sort();

    if (arg === "") {
      const lines = [`resources: ${l1s.length} subjects`];
      for (const name of l1s) {
        const l2 = l2sOf(name);
        const topics = l2.length > 0 ? `; topics: ${l2.slice(0, 10).map((t) => oneLine(t, 40)).join(", ")}${l2.length > 10 ? `, +${l2.length - 10} more` : ""}` : "";
        lines.push(`${oneLine(name, 60)} — ${label(hubDesc(name, [name]), name)} (${count([name])} notes${topics})`);
      }
      const unfiled = resources.filter((n) => n.folders.length === 0).length;
      if (unfiled > 0) lines.push(`unfiled: ${unfiled} notes in the resources root`);
      const areas = this.notes.filter((n) => n.kind === "area").length;
      const projects = this.notes.filter((n) => n.kind === "project").length;
      lines.push(`also: ${areas} area notes, ${projects} project notes (use find)`);
      return this.reply("map", "", "ok", CAPS.map, lines.join("\n"));
    }

    const name = l1s.find((s) => s === arg || s.toLowerCase() === arg.toLowerCase());
    if (name === undefined) {
      return this.reply("map", arg, "missing", CAPS.map, `No subject "${oneLine(arg, 60)}". Subjects: ${l1s.map((s) => oneLine(s, 40)).join(", ") || "none"}.`);
    }
    const lines = [`${oneLine(name, 60)} — ${label(hubDesc(name, [name]), name)}`];
    for (const t of l2sOf(name)) lines.push(`  ${oneLine(t, 60)} — ${label(hubDesc(t, [name, t]), t)} (${count([name, t])} notes)`);
    const direct = resources.filter((n) => !isHub(n) && n.folders.length === 1 && n.folders[0] === name).length;
    lines.push(`  direct notes: ${direct}`);
    return this.reply("map", arg, "ok", CAPS.map, lines.join("\n"));
  }

  // ---- find --------------------------------------------------------------

  find(query: string): Reply {
    const q = oneLine(query, 200);
    if (q === "") return this.reply("find", "", "usage", CAPS.find, 'usage: find "words"');
    const hits = this.search.rank(q, MAX_RESULTS);
    if (hits.length === 0) return this.reply("find", q, "missing", CAPS.find, `No notes match "${oneLine(q, 80)}". Try other words, or state what is missing.`);
    const lines = hits.map((h) => `${oneLine(h.note.slug, 60)} | ${oneLine(branchOf(h.note), 60)} | ${oneLine(h.note.fm?.["description"], DESC_CHARS)} | ${h.field}`);
    return this.reply("find", q, "ok", CAPS.find, lines.join("\n"));
  }

  // ---- near --------------------------------------------------------------

  near(slug: string): Reply {
    const n = this.resolve(slug);
    if (!n) return this.reply("near", slug, "missing", CAPS.near, `No note "${oneLine(slug, 60)}". Use find.`);
    const dir = dirOf(n);
    const sameDir = this.notes.filter((x) => x.kind === n.kind && dirOf(x) === dir && x.path !== n.path);
    const lines = [`${oneLine(n.slug, 60)} (${oneLine(branchOf(n), 60)})`];
    const push = (s: string | null): void => { if (s) lines.push(s); };

    if (n.kind === "resource" && n.folders.length > 0) {
      if (isHub(n)) {
        const up = n.folders.length > 1 ? n.folders[n.folders.length - 2] : undefined;
        push(`parent: ${up ? oneLine(up, 60) : RESOURCES_DIR}`);
        const children = [
          ...sameDir.filter((x) => !isHub(x)).map((x) => x.slug),
          ...this.notes.filter((x) => isHub(x) && x.folders.length === n.folders.length + 1 && x.path.startsWith(`${dir}/`)).map((x) => x.slug),
        ];
        push(listTyped("child", children));
      } else {
        const parent = n.folders[n.folders.length - 1] ?? "";
        push(`parent: ${oneLine(parent, 60)}`);
        push(listTyped("sibling", sameDir.filter((x) => !isHub(x)).map((x) => x.slug)));
      }
    } else {
      push(`parent: ${n.kind === "resource" ? RESOURCES_DIR : n.kind === "area" ? "20-areas" : "10-projects"}`);
    }

    const rel = n.fm?.["related"];
    const related = (Array.isArray(rel) ? rel : []).map(str).filter((s) => s !== "");
    const known = (s: string): KnowNote | undefined => this.resolve(s);
    push(listTyped("related", [...new Set(related.map(known).filter((x): x is KnowNote => x !== undefined && x.path !== n.path).map((x) => x.slug))]));
    const linked = [...new Set(wikilinks(n.body).map(known).filter((x): x is KnowNote => x !== undefined && x.path !== n.path).map((x) => x.slug))];
    push(listTyped("link", linked));
    return this.reply("near", slug, "ok", CAPS.near, lines.join("\n"));
  }

  // ---- open --------------------------------------------------------------

  open(slug: string, heading?: string): Reply {
    const n = this.resolve(slug);
    const h = heading?.trim() ?? "";
    const arg = h === "" ? slug : `${slug} ${h}`;
    if (!n) return this.reply("open", arg, "missing", CAPS.open, `No note "${oneLine(slug, 60)}". Use find.`);
    const key = h === "" ? n.slug : `${n.slug}#${h.toLowerCase()}`;
    if (this.session.opens.includes(key)) {
      return this.reply("open", arg, "ok", CAPS.open, `already opened: ${oneLine(n.slug, 60)}${h === "" ? "" : ` (${oneLine(h, 60)})`}. Use what you read earlier.`);
    }
    const o = outline(n.body);
    const head = `# ${oneLine(n.slug, 60)} (${oneLine(branchOf(n), 60)})\n${oneLine(n.fm?.["description"], DESC_CHARS)}`;
    const budgetFits = (s: string): boolean => tokenCount(s) <= CAPS.open - Math.ceil(FOOTER_RESERVE_CHARS / 4);

    if (h !== "") {
      const want = h.toLowerCase();
      const idx = o.heads.findIndex((x) => x.text.toLowerCase() === want);
      const at = idx >= 0 ? idx : o.heads.findIndex((x) => x.text.toLowerCase().startsWith(want));
      const found = at >= 0 ? at : o.heads.findIndex((x) => x.text.toLowerCase().includes(want));
      if (found < 0) {
        const list = o.heads.slice(0, 40).map((x) => `- ${x.text}`).join("\n");
        return this.reply("open", arg, "missing", CAPS.open, `${head}\nNo heading "${oneLine(h, 60)}". Headings:\n${list}`);
      }
      return this.reply("open", arg, "ok", CAPS.open, `${head}\n\n${sanitiseBlock(section(o, found))}`, key);
    }

    const whole = `${head}\n\n${sanitiseBlock(n.body.trim())}`;
    if (budgetFits(whole)) return this.reply("open", arg, "ok", CAPS.open, whole, key);

    const list = o.heads.slice(0, 60).map((x) => `${"  ".repeat(Math.max(0, x.level - 1))}- ${x.text}`).join("\n");
    const first = o.heads.length > 0 ? section(o, 0) : n.body.trim();
    const text = `${head}\n\nOver ${fmt(CAPS.open)} tokens: outline and first section. Ask for a section with open ${oneLine(n.slug, 60)} "<heading>".\nOutline:\n${list}\n\nFirst section:\n${sanitiseBlock(first)}`;
    return this.reply("open", arg, "ok", CAPS.open, text, key);
  }
}
