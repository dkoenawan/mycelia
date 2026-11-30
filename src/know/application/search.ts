// Ranking for `find` (#51). Lexical only, no embeddings: each query term is
// stemmed and matched against a note's fields, exact over prefix, rare terms
// weighing more (idf). Fields carry weights; aliases count as much as the name.
import type { KnowNote } from "../domain/model.ts";
import { stem, tokens } from "./text.ts";

export const FIELDS = ["name", "alias", "description", "scope", "heading", "body"] as const;
export type Field = (typeof FIELDS)[number];

const WEIGHT: Record<Field, number> = { name: 6, alias: 6, description: 3, scope: 2, heading: 2, body: 1 };
const PREFIX_FACTOR = 0.5;
const MIN_PREFIX = 3;

export interface Hit {
  note: KnowNote;
  score: number;
  /** The field that contributed most. */
  field: Field;
}

type Bag = Map<string, number>;

interface Doc {
  note: KnowNote;
  fields: Record<Field, Bag>;
}

function bag(parts: string[]): Bag {
  const b: Bag = new Map();
  for (const p of parts) for (const t of tokens(p)) {
    const s = stem(t);
    b.set(s, (b.get(s) ?? 0) + 1);
  }
  return b;
}

export function aliasesOf(note: KnowNote): string[] {
  const a = note.fm?.["aliases"];
  const list = Array.isArray(a) ? a : typeof a === "string" ? [a] : [];
  return list.filter((x): x is string => typeof x === "string");
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function toDoc(note: KnowNote): Doc {
  const headings = note.body.split("\n").filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s*/, ""));
  return {
    note,
    fields: {
      name: bag([note.slug.replace(/[-_]+/g, " ")]),
      alias: bag(aliasesOf(note)),
      description: bag([str(note.fm?.["description"])]),
      scope: bag([str(note.fm?.["scope"])]),
      heading: bag(headings),
      body: bag([note.body]),
    },
  };
}

/** How strongly a term matches one field: 1 exact, a smaller factor for a prefix, 0 for none. */
function match(b: Bag, term: string): number {
  const exact = b.get(term);
  if (exact !== undefined) return 1 + 0.25 * (Math.min(exact, 4) - 1);
  if (term.length >= MIN_PREFIX) for (const k of b.keys()) if (k.startsWith(term)) return PREFIX_FACTOR;
  return 0;
}

export class SearchIndex {
  private readonly docs: Doc[];

  constructor(notes: KnowNote[]) {
    this.docs = notes.map(toDoc);
  }

  rank(query: string, limit: number): Hit[] {
    const terms = [...new Set(tokens(query).map(stem))];
    if (terms.length === 0) return [];
    const n = this.docs.length;
    const df = terms.map((t) => this.docs.filter((d) => FIELDS.some((f) => match(d.fields[f], t) > 0)).length);
    const idf = df.map((c) => Math.log(1 + n / Math.max(1, c)));
    const hits: Hit[] = [];
    for (const d of this.docs) {
      let score = 0;
      let matched = 0;
      const byField = new Map<Field, number>();
      terms.forEach((t, i) => {
        let any = false;
        for (const f of FIELDS) {
          const m = match(d.fields[f], t);
          if (m === 0) continue;
          any = true;
          const c = (idf[i] ?? 0) * WEIGHT[f] * m;
          score += c;
          byField.set(f, (byField.get(f) ?? 0) + c);
        }
        if (any) matched++;
      });
      if (matched === 0) continue;
      const coverage = matched / terms.length;
      let field: Field = "body";
      let best = -1;
      for (const f of FIELDS) {
        const v = byField.get(f) ?? 0;
        if (v > best) { best = v; field = f; }
      }
      hits.push({ note: d.note, score: score * coverage * coverage, field });
    }
    hits.sort((a, b) => b.score - a.score || (a.note.slug < b.note.slug ? -1 : a.note.slug > b.note.slug ? 1 : 0) || (a.note.path < b.note.path ? -1 : 1));
    return hits.slice(0, limit);
  }
}
