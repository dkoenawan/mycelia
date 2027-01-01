// Back-link writer (DES-014, REQ-016, REQ-017): append one "- [[slug]]" list
// item to the end of a target's resources section, or a "## Resources" section
// at the end of the note. Nothing else in the note changes. An upgrade takes a
// line out again when it is only a link (#116).
import { parseWikilinks, stripCode } from "./links.ts";

const LIST_ITEM = /^\s*[-*+](\s|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;

function isBlank(s: string): boolean {
  return s.trim() === "";
}

function linkRe(slug: string): RegExp {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\[\\[${esc}(\\|[^\\]]*)?\\]\\]`, "i");
}

/** Text of a line after leading whitespace, # marks and one list marker. */
function stripMarkers(line: string): string {
  return line.replace(/^\s*/, "").replace(/^#{1,6}\s*/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "");
}

export interface BacklinkEdit {
  content: string;
  changed: boolean;
}

/** The first line after the frontmatter. */
function bodyStart(lines: readonly string[]): number {
  if (lines[0] !== "---") return 0;
  const close = lines.findIndex((l, i) => i > 0 && (l === "---" || l === "..."));
  return close > 0 ? close + 1 : 0;
}

interface ResourcesSection {
  /** The line that names the section, and the last line of its introduction. */
  at: number;
  intro: number;
  /** The list's first and last line, or null when there is no list yet. */
  list: { first: number; last: number } | null;
}

/** An area note's resources section: a heading or a sentence that starts with "Resources", and the list after it. */
function resourcesSection(lines: readonly string[]): ResourcesSection | null {
  let r = -1;
  let fence: string | null = null;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = FENCE.exec(line);
    if (fence) {
      if (m?.[1]?.[0] === fence[0] && line.trim().length >= fence.length && /^[`~]+$/.test(line.trim())) fence = null;
      continue;
    }
    if (m?.[1]) {
      fence = m[1];
      continue;
    }
    if (/^resources\b/i.test(stripMarkers(line))) {
      r = i;
      break;
    }
  }
  if (r < 0) return null;
  let p = r;
  if (!HEADING.test(lines[r] ?? "")) {
    while (p + 1 < lines.length && !isBlank(lines[p + 1] ?? "") && !LIST_ITEM.test(lines[p + 1] ?? "")) p++;
  }
  let next = p + 1;
  while (next < lines.length && isBlank(lines[next] ?? "")) next++;
  if (next >= lines.length || !LIST_ITEM.test(lines[next] ?? "")) return { at: r, intro: p, list: null };
  let last = next;
  for (let k = next + 1; k < lines.length; k++) {
    const l = lines[k] ?? "";
    if (LIST_ITEM.test(l) || (!isBlank(l) && /^\s+\S/.test(l))) {
      last = k;
      continue;
    }
    if (isBlank(l)) {
      let peek = k + 1;
      while (peek < lines.length && isBlank(lines[peek] ?? "")) peek++;
      if (peek < lines.length && LIST_ITEM.test(lines[peek] ?? "")) {
        k = peek - 1;
        continue;
      }
    }
    break;
  }
  return { at: r, intro: p, list: { first: next, last } };
}

export function addBacklink(content: string, slug: string): BacklinkEdit {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const endsWithNewline = content.endsWith("\n");
  const lines = content.split(/\r?\n/);
  // The same lines with their own line ends, so that a file that mixes them keeps each one.
  const raw = content.split("\n");
  if (endsWithNewline) { lines.pop(); raw.pop(); }
  const item = `- [[${slug}]]`;
  const s = resourcesSection(lines);
  if (s === null) {
    if (lines.some((l) => linkRe(slug).test(l) && LIST_ITEM.test(l)) && lines.some((l) => /^## Resources$/.test(l))) return { content, changed: false };
    const head = endsWithNewline || content === "" ? content : content + eol;
    return { content: `${head}## Resources${eol}${item}${eol}`, changed: true };
  }
  const { at, intro, list } = s;
  if (list !== null) {
    if (lines.slice(at, list.last + 1).some((l) => linkRe(slug).test(l))) return { content, changed: false };
  } else if (lines.slice(at, intro + 1).some((l) => linkRe(slug).test(l) && LIST_ITEM.test(l))) return { content, changed: false };
  const insertAt = (list?.last ?? intro) + 1;
  const indent = list === null ? "" : (/^\s*/.exec(lines[list.first] ?? "")?.[0] ?? "");
  const cr = eol === "\r\n" ? "\r" : "";
  if (insertAt === raw.length && !endsWithNewline) raw.splice(insertAt - 1, 1, `${raw[insertAt - 1] ?? ""}${cr}`, `${indent}${item}`);
  else raw.splice(insertAt, 0, `${indent}${item}${cr}`);
  return { content: raw.join("\n") + (endsWithNewline ? "\n" : ""), changed: true };
}

/** Where a link line may be taken out: under `## Related` in a note, or the resources list of an area note. */
export type LinkList = "related" | "resources";

/**
 * The lines of `content` that link to `slug`. `plain` holds the numbers of those that are exactly
 * `- [[slug]]` in the list, with nothing nested under them; `other` is the text of every other mention.
 */
function linkLines(content: string, slug: string, where: LinkList): { plain: number[]; other: string[] } {
  const lines = content.split(/\r?\n/);
  const start = bodyStart(lines);
  // Links in code don't count, and stripCode keeps the line numbers.
  const text = [...lines.slice(0, start).map(() => ""), ...stripCode(lines.slice(start).join("\n")).split("\n")];
  let inList: (n: number) => boolean;
  if (where === "resources") {
    const list = resourcesSection(lines)?.list;
    inList = (n) => !!list && n >= list.first && n <= list.last;
  } else {
    const from = text.findIndex((l) => /^## Related\s*$/i.test(l));
    const to = text.findIndex((l, n) => n > from && /^#{1,2}\s/.test(l));
    inList = (n) => from >= 0 && n > from && (to < 0 || n < to);
  }
  const plain: number[] = [];
  const other: string[] = [];
  for (const [n, line] of text.entries()) {
    if (!parseWikilinks(line).some((l) => (l.target.split("/").pop() ?? "").replace(/\.md$/i, "").toLowerCase() === slug.toLowerCase())) continue;
    if (line === `- [[${slug}]]` && inList(n) && !/^\s+\S/.test(lines[n + 1] ?? "")) plain.push(n);
    else other.push((lines[n] ?? "").trim());
  }
  return { plain, other };
}

/** `content` without the lines that are exactly `- [[slug]]` in the list. Every other byte stays. */
export function removeLinkLine(content: string, slug: string, where: LinkList): string {
  const { plain } = linkLines(content, slug, where);
  if (plain.length === 0) return content;
  const raw = content.split("\n");
  const kept = raw.filter((_, n) => !plain.includes(n));
  // The last line has no line end of its own, so the one before it gives up its own.
  if (plain.includes(raw.length - 1)) kept.push((kept.pop() ?? "").replace(/\r$/, ""));
  return kept.join("\n");
}

/** Whether a removable line links to `slug`, and the text of the other mentions. */
export function linkMentions(content: string, slug: string, where: LinkList): { removable: boolean; other: string[] } {
  const { plain, other } = linkLines(content, slug, where);
  return { removable: plain.length > 0, other };
}

/**
 * Exact-diff check (DES-016 rule 5): `post` is `pre` with exactly one added
 * "- [[slug]]" line (REQ-016), or with "## Resources" and that line appended
 * at the end (REQ-017). Returns a problem, or null.
 */
export function checkBacklinkDiff(pre: string, post: string, slug: string): string | null {
  const eol = pre.includes("\r\n") ? "\r\n" : "\n";
  const item = new RegExp(`^\\s*- \\[\\[${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]\\]$`);
  const a = pre.split(eol);
  const b = post.split(eol);
  if (b.length === a.length + 1) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (item.test(b[i] ?? "") && a.slice(i).join(eol) === b.slice(i + 1).join(eol)) return null;
  }
  const base = pre === "" || pre.endsWith("\n") ? pre : pre + eol;
  if (post === `${base}## Resources${eol}- [[${slug}]]${eol}`) return null;
  return `back-link diff in the target isn't exactly one added "- [[${slug}]]" line`;
}
