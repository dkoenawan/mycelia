// Resource-note renderer, sanitiser and slugs (DES-013, injection layer 5).
// The ingester picks every path; model text is sanitised so the only live
// links in a resource note are the ones the renderer writes.
import { renderFrontmatter } from "./frontmatter.ts";
import { SECTION_FIELDS, type Kind, type SectionField } from "./stages.ts";

const MAX_SLUG = 60;

export function slugify(s: string): string {
  let t = s
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (t.length > MAX_SLUG) {
    const cut = t.slice(0, MAX_SLUG + 1);
    const at = cut.lastIndexOf("-");
    t = (at > 0 ? cut.slice(0, at) : t.slice(0, MAX_SLUG)).replace(/-+$/g, "");
  }
  return t;
}

/** The resource slug base: from the title, else the item stem, else "capture". */
export function resourceSlugBase(title: string, itemStem: string): string {
  return slugify(title) || slugify(itemStem) || "capture";
}

/** A filesystem- and wikilink-safe archive base name for a capture item stem. */
export function archiveBase(itemStem: string): string {
  const t = itemStem.replace(/[[\]|#^\\/:*?"<>]/g, "-").trim();
  return t || "capture";
}

const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>()[\]"'`]+/gi;
const MD_LINK = /(!\\)?\[([^\]\n]*)\]\(\s*<?([^)\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;

function trimUrl(u: string): string {
  return u.replace(/[.,;:!?]+$/, "");
}

/** Apply `fn` to the parts of Markdown text outside fenced blocks and inline code spans. */
function outsideCode(text: string, fn: (s: string) => string): string {
  return text.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$|`[^`\n]+`)/m).map((part, n) => (n % 2 === 1 ? part : fn(part))).join("");
}

/**
 * Sanitise model text (DES-013): strip control/format characters, escape
 * wikilinks and embeds, escape "<" (outside code), and de-link every URL that isn't one of
 * the item's own extracted URLs (bare ones become inert code spans).
 */
export function sanitize(text: string, allowedUrls: readonly string[], opts: { singleLine?: boolean } = {}): string {
  const allowed = new Set(allowedUrls);
  // Private-use characters are removed too; one of them is the placeholder below.
  let t = text.replace(/\r\n?/g, "\n").replace(/[\p{Cf}\p{Co}]|(?![\n\t])\p{Cc}/gu, "");
  if (opts.singleLine) t = t.replace(/\s+/g, " ").trim();
  // Outside code only: inside a code span or fence `<` and `[[` are already inert, and an escape
  // there renders literally (a reviewer failed a note for `run &lt;name>`, #66 real-sample run).
  t = outsideCode(t, (s) => s.replace(/\[\[/g, "\\[\\[").replace(/!\[/g, "!\\[").replace(/</g, "&lt;"));
  // Reference-style definitions ("[x]: url") are broken so their URL is treated as bare text.
  t = t.replace(/^(\s{0,3})\[([^\]\n]+)\]:/gm, "$1\\[$2]:");
  const kept: string[] = [];
  t = t.replace(MD_LINK, (_m, image: string | undefined, label: string, url: string) => {
    if (!image && allowed.has(url)) {
      kept.push(`[${label}](${url})`);
      return `\uE000${String(kept.length - 1)}\uE000`;
    }
    return label;
  });
  t = t.replace(BARE_URL, (m) => {
    const u = trimUrl(m);
    const rest = m.slice(u.length);
    if (allowed.has(u)) return m;
    return `\`${u.replace(/`/g, "")}\`${rest}`;
  });
  return t.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => kept[Number(i)] ?? "");
}

export interface NoteInput {
  slug: string;
  date: string;
  kind: Kind;
  description: string;
  /** What the note covers (one line). */
  covers: string;
  /** What it leaves out, each with the slug that owns it and whether the owner is in the same L1 branch. */
  leavesOut: readonly { slug: string; what: string; sameBranch: boolean }[];
  aliases: readonly string[];
  sections: Partial<Record<SectionField, string>>;
  /** Added background, one claim per line. */
  background: readonly string[];
  /** What the sources leave unanswered (research failed or the capture was thin). */
  openQuestions?: readonly string[];
  /** Same-branch neighbours: linked in the body. */
  links: readonly string[];
  /** Cross-branch (or unfiled) neighbours: plain slugs in `related:`. */
  related: readonly string[];
  /** Areas and projects the note serves. */
  targets: readonly string[];
  /** Wikilink target for the archived original: stem for .md, full name for others. */
  archivedLinkTarget: string;
  urls: readonly string[];
}

const stripPeriod = (s: string): string => s.replace(/[\s.]+$/, "");

/** The scope line: what the note covers, and which slug owns each thing it leaves out. */
export function scopeLine(i: Pick<NoteInput, "covers" | "leavesOut">): string {
  const covers = `Covers ${stripPeriod(i.covers.replace(/^covers\s+/i, ""))}.`;
  if (i.leavesOut.length === 0) return covers;
  const left = i.leavesOut.map((l) => `${stripPeriod(l.what)} (see ${l.sameBranch ? `[[${l.slug}]]` : l.slug})`).join("; ");
  return `${covers} Leaves out ${left}.`;
}

/** Section text: sanitised, and headings neutralised so model text can't add or fake a section. */
function sectionText(text: string, urls: readonly string[]): string {
  // A model that double-escapes newlines in JSON leaves literal "\n" and one run-on line (#66 real-sample run).
  const lines = text.includes("\n") ? text : text.replace(/\\n/g, "\n");
  return sanitize(lines, urls).trim().replace(/^( {0,3})#/gm, "$1\\#");
}

export function renderNote(n: NoteInput): string {
  const one = (t: string): string => sanitize(t, n.urls, { singleLine: true });
  const fmEntries: [string, unknown][] = [
    ["name", n.slug],
    ["description", sanitize(n.description, n.urls, { singleLine: true })],
    ["type", "resource"],
    ["kind", n.kind],
    ["created", n.date],
    ["updated", n.date],
    ["scope", scopeLine({ covers: one(n.covers), leavesOut: n.leavesOut.map((l) => ({ ...l, what: one(l.what) })) })],
  ];
  if (n.related.length > 0) fmEntries.push(["related", [...n.related]]);
  const aliases = n.aliases.map((a) => sanitize(a, n.urls, { singleLine: true })).filter((a) => a !== "");
  if (aliases.length > 0) fmEntries.push(["aliases", aliases]);
  const parts: string[] = [];
  for (const [field, heading] of SECTION_FIELDS) {
    const t = n.sections[field];
    if (t !== undefined && t.trim() !== "") parts.push(`## ${heading}`, "", sectionText(t, n.urls), "");
  }
  const open = (n.openQuestions ?? []).map((q) => sanitize(q, n.urls, { singleLine: true })).filter((q) => q !== "");
  if (open.length > 0) parts.push("## Open questions", "", ...open.map((q) => `- ${q}`), "");
  const linked = [...n.links, ...n.targets];
  if (linked.length > 0) parts.push("## Related", "", ...linked.map((l) => `- [[${l}]]`), "");
  parts.push(
    "## Sources", "",
    `- Original capture: [[${n.archivedLinkTarget}]]`,
    ...n.urls.map((u) => `- <${u}>`),
    ...n.background.map((b) => `- Added background, not from the source: ${sanitize(b, n.urls, { singleLine: true })}`),
  );
  return `${renderFrontmatter(fmEntries)}\n${parts.join("\n")}\n`;
}
