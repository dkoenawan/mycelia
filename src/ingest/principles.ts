// The links between a note and the shared explanation of a first principle it rests on (#73).
// A user note declares the explanation's slug in `principles:`. That key is written only here, so
// a `[[slug]]` it names may stay open until the explanation is written. Each edit only adds, except
// `relink`, which moves a link that was open into `related:` once its note lands in another branch.
import { principlesOf, type KnowIndex, type KnowNote } from "../know/domain/model.ts";
import { relatedOf, setFrontmatterKey, withSources } from "./fold.ts";
import { parseFrontmatter, splitFrontmatter } from "./frontmatter.ts";

/** "link" is a wikilink under `## Related` (same branch, or not yet written); "related" a slug in `related:`. */
export type LinkForm = "link" | "related";

export const linkForm = (a: string, b: string): LinkForm => (a !== "" && a.split("/")[0] === b.split("/")[0] ? "link" : "related");

/** Declared principles no note answers yet, each with the notes that rest on it. */
export function openPrinciples(index: KnowIndex, resolves: (slug: string) => boolean): Map<string, KnowNote[]> {
  const out = new Map<string, KnowNote[]>();
  for (const n of index.notes) for (const p of principlesOf(n.fm)) if (!resolves(p)) out.set(p, [...(out.get(p) ?? []), n]);
  return out;
}

const RELATED = /^## Related[ \t]*\n/m;

/** The `## Related` section's span, or null. */
function relatedSection(body: string): { from: number; to: number } | null {
  const h = RELATED.exec(body);
  if (!h) return null;
  const from = h.index + h[0].length;
  const next = /^## /m.exec(body.slice(from));
  return { from, to: next ? from + next.index : body.length };
}

function addBodyLink(body: string, slug: string): string {
  if (body.includes(`[[${slug}]]`)) return body;
  const item = `- [[${slug}]]`;
  const s = relatedSection(body);
  if (s) {
    const items = body.slice(s.from, s.to).replace(/\s+$/, "");
    const tail = body.slice(s.to);
    return `${body.slice(0, s.from)}${items === "" ? "\n" : items + "\n"}${item}\n${tail === "" ? "" : `\n${tail}`}`;
  }
  const sources = /^## Sources[ \t]*$/m.exec(body);
  if (sources) return `${body.slice(0, sources.index)}## Related\n\n${item}\n\n${body.slice(sources.index)}`;
  return withSources(body, []).replace(/\n*$/, `\n\n## Related\n\n${item}\n`);
}

const join = (yaml: string, body: string): string => `---\n${yaml}---\n${body}`;

function addToList(yaml: string, key: string, have: readonly string[], slug: string): string {
  return have.includes(slug) ? yaml : setFrontmatterKey(yaml, key, [...have, slug]);
}

/** The parts of a note that can be edited: one with no or unreadable frontmatter is left as it is. */
function editable(text: string): { yaml: string; body: string; fm: Record<string, unknown> } | null {
  const s = splitFrontmatter(text);
  const fm = parseFrontmatter(s.yaml).data;
  return s.yaml === null || fm === null ? null : { yaml: s.yaml, body: s.body, fm };
}

/** Link `text` to the note `slug`. Idempotent. */
export function linkNote(text: string, slug: string, form: LinkForm): string {
  const s = editable(text);
  if (!s) return text;
  const have = relatedOf(s.yaml);
  if (have.includes(slug) || s.body.includes(`[[${slug}]]`)) return text;
  return form === "related" ? join(addToList(s.yaml, "related", have, slug), s.body) : join(s.yaml, addBodyLink(s.body, slug));
}

/** Declare that the note rests on the principle `slug`, and link it. */
export function declarePrinciple(text: string, slug: string, form: LinkForm): string {
  const s = editable(text);
  if (!s) return text;
  const linked = splitFrontmatter(linkNote(text, slug, form));
  return join(addToList(linked.yaml ?? s.yaml, "principles", principlesOf(s.fm), slug), linked.body);
}

/** An open `- [[slug]]` whose note now sits in another branch: the line goes, `related:` takes it. */
export function relink(text: string, slug: string): string {
  const s = editable(text);
  const sec = s ? relatedSection(s.body) : null;
  if (!s || !sec) return text;
  const lines = s.body.slice(sec.from, sec.to).split("\n");
  const kept = lines.filter((l) => l.trim() !== `- [[${slug}]]`);
  if (kept.length === lines.length) return text;
  const head = s.body.slice(0, sec.from);
  const tail = s.body.slice(sec.to);
  const body = kept.every((l) => l.trim() === "") ? head.replace(RELATED, "") + tail : head + kept.join("\n") + tail;
  return join(addToList(s.yaml, "related", relatedOf(s.yaml), slug), body);
}
