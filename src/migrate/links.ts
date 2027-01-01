// Link bookkeeping for migration (#54): which links resolve, who links to a note, and
// pointing links at another note. Pure text and disk reads; writes go through the journal.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fillChildren, parentSlug, parseFrontmatter, parseWikilinks, splitFrontmatter, stripCode } from "../notes/index.ts";
import { buildNames } from "../notes/adapters.ts";

const SKIP_DIRS = new Set(["node_modules", "40-archive"]);

/** Every `.md` under the vault, as repo-relative paths in path order, leaving out dot-directories and the archive. */
export function listMarkdown(root: string): string[] {
  const out: string[] = [];
  const visit = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!e.name.startsWith(".") && !SKIP_DIRS.has(e.name)) visit(r);
      } else if (e.isFile() && e.name.endsWith(".md")) out.push(r);
    }
  };
  visit("");
  return out;
}

const stem = (rel: string): string => path.posix.basename(rel, ".md");
const linkSlug = (target: string): string => (target.split("/").pop() ?? target).replace(/\.md$/i, "").trim().toLowerCase();

/** The note names a text points at: its wikilinks, the plain slugs in `related:` frontmatter, and its `parent`. */
export function linkTargets(text: string): string[] {
  const parent = parentSlug(parseFrontmatter(splitFrontmatter(text).yaml).data);
  return parent === null ? ownLinks(text) : [...ownLinks(text), parent];
}

/** The links the text itself makes: all but its `parent`. */
function ownLinks(text: string): string[] {
  const s = splitFrontmatter(text);
  const out = parseWikilinks(s.body).filter((l) => !l.embed).map((l) => l.target);
  const fm = parseFrontmatter(s.yaml).data;
  const rel = fm?.["related"];
  if (Array.isArray(rel)) for (const r of rel) if (typeof r === "string") out.push(r);
  return out;
}

/**
 * Links that don't resolve, as `<file stem>\0<target>`. Keyed by the file's stem and not its path,
 * so a note that moves keeps its identity. The archive isn't scanned; it is history.
 */
export function unresolvedLinks(root: string): Set<string> {
  const vault = buildNames(root);
  const out = new Set<string>();
  for (const rel of listMarkdown(root)) {
    let text: string;
    try {
      text = readFileSync(path.join(root, rel), "utf8");
    } catch {
      continue;
    }
    for (const t of linkTargets(text)) if (!vault.resolves(t)) out.add(`${stem(rel)}\0${t.toLowerCase()}`);
  }
  return out;
}

/** Files (other than `exclude`) that link to the note named `slug`. */
export function inboundFiles(root: string, slug: string, exclude: readonly string[]): string[] {
  const want = slug.toLowerCase();
  return listMarkdown(root).filter((rel) => {
    if (exclude.includes(rel)) return false;
    try {
      return linkTargets(readFileSync(path.join(root, rel), "utf8")).some((t) => linkSlug(t) === want);
    } catch {
      return false;
    }
  });
}

/** How `text` points at the note named `slug`: as its parent, and with a link of its own. A hub's generated list counts as neither: it is rebuilt. */
export function pointsAt(text: string, slug: string): { child: boolean; linked: boolean } {
  const want = slug.toLowerCase();
  const fm = parseFrontmatter(splitFrontmatter(text).yaml).data;
  const written = fm?.["type"] === "hub" ? fillChildren(text, []) ?? text : text;
  return { child: parentSlug(fm)?.toLowerCase() === want, linked: ownLinks(written).some((t) => linkSlug(t) === want) };
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `body` with `wiki` matches replaced, leaving fenced blocks and inline code as written. */
function replaceOutsideCode(body: string, wiki: RegExp, replacement: string): string {
  const plain = stripCode(body).split("\n");
  return body.split("\n").map((line, n) => line.replace(wiki, (m: string, at: number) => (plain[n]?.startsWith("[[", at) ? replacement : m))).join("\n");
}

/** The `related:` and `principles:` values, inline or as a list, with `from` replaced. Other keys (tags, aliases) aren't links. */
function retargetRelated(yaml: string, from: string, to: string): string {
  const item = new RegExp(`^(\\s*-\\s+["']?)${esc(from)}(["']?\\s*)$`, "i");
  let inRelated = false;
  return yaml.split("\n").map((line) => {
    const key = /^([A-Za-z_][\w-]*)\s*:/.exec(line)?.[1];
    if (key !== undefined) inRelated = key === "related" || key === "principles";
    if (!inRelated) return line;
    if (key === undefined) return line.replace(item, (_m, a: string, b: string) => `${a}${to}${b}`);
    return line.replace(/\[([^\]]*)\]/, (_m, list: string) => `[${list.split(",").map((x) => (x.trim().toLowerCase() === from.toLowerCase() ? x.replace(x.trim(), () => to) : x)).join(",")}]`);
  }).join("\n");
}

/** `text` with every link to `from` (wikilink, `related:` slug or `parent`) pointing at `to`. A folder prefix is dropped: stems are unique. */
export function retarget(text: string, from: string, to: string): string {
  const wiki = new RegExp(`\\[\\[\\s*(?:[^\\]|#^\\n]*/)?${esc(from)}(?=[\\]|#^])`, "gi");
  const s = splitFrontmatter(text);
  const body = replaceOutsideCode(s.body, wiki, `[[${to}`);
  if (s.yaml === null) return body;
  // Spliced by position: a replacement string would read `$` sequences in the note as patterns.
  const start = text.indexOf(s.yaml);
  const between = text.slice(start + s.yaml.length, text.length - s.body.length);
  const yaml = retargetRelated(s.yaml.replace(wiki, () => `[[${to}`), from, to);
  return `${text.slice(0, start)}${yaml}${between}${body}`;
}
