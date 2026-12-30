// Folding a fragment into the note that owns its topic (#53). Fold is additive:
// the model returns the note's whole body, and code checks that every existing
// line survives unchanged and in order. Frontmatter is built by code, not by
// the model, and only `updated`, `scope` and `related` may change. Everything
// the model added is sanitised line by line, and the earlier version of the
// note is kept in 40-archive/.
import { parse } from "yaml";
import { renderFrontmatter, splitFrontmatter } from "../notes/index.ts";
import { sanitize } from "./render.ts";

/** Frontmatter keys a fold may change. */
export const FOLD_MAY_CHANGE = ["updated", "scope", "related"] as const;

export const FOLD_ARCHIVE_DIR = "40-archive/notes";

/** Lines to compare: trailing space dropped, blank lines left out (formatting, not content). */
const content = (text: string): string[] => text.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l !== "");

/** Frontmatter lines without the spans of the keys a fold may change (a key line and its indented or list continuation). */
function fixedFrontmatter(yaml: string): string[] {
  const out: string[] = [];
  let skipping = false;
  for (const line of yaml.split("\n")) {
    const key = /^([A-Za-z_][\w-]*)\s*:/.exec(line)?.[1];
    if (key !== undefined) skipping = key === "principles" || (FOLD_MAY_CHANGE as readonly string[]).includes(key);
    else if (skipping && !(/^\s/.test(line) || /^-(\s|$)/.test(line) || line === "")) skipping = false;
    if (!skipping) out.push(line);
  }
  return content(out.join("\n"));
}

/** The first original line missing from `lines`, in order, or null when every one survives. */
function firstMissing(original: readonly string[], lines: readonly string[]): string | null {
  let at = 0;
  for (const want of original) {
    let found = false;
    while (at < lines.length) {
      if (lines[at++] === want) { found = true; break; }
    }
    if (!found) return want;
  }
  return null;
}

/**
 * Does `folded` only add to `original`? Every existing line must survive unchanged and in
 * order (blank lines aside), and the frontmatter must be identical apart from `updated`,
 * `scope` and `related`. Returns one problem per violation, empty when the fold is additive.
 */
export function checkAdditive(original: string, folded: string): string[] {
  const a = splitFrontmatter(original);
  const b = splitFrontmatter(folded);
  if (a.yaml === null) return ["the existing note has no frontmatter, so a fold can't be checked"];
  if (b.yaml === null) return ["the folded note lost its frontmatter"];
  const problems: string[] = [];
  const fm = firstMissing(fixedFrontmatter(a.yaml), fixedFrontmatter(b.yaml));
  if (fm !== null || fixedFrontmatter(a.yaml).length !== fixedFrontmatter(b.yaml).length) {
    problems.push(`frontmatter changed beyond ${FOLD_MAY_CHANGE.join(", ")}${fm !== null ? `: ${JSON.stringify(fm)}` : ""}`);
  }
  const now = new Set(listOf(b.yaml, "principles"));
  if (!listOf(a.yaml, "principles").every((p) => now.has(p))) problems.push("a `principles` entry was removed");
  const missing = firstMissing(content(a.body), content(b.body));
  if (missing !== null) problems.push(`an existing line was altered, moved or removed: ${JSON.stringify(missing.slice(0, 160))}`);
  return problems;
}

/** Replace (or add) one frontmatter key in a YAML block, leaving every other line as it is. */
export function setFrontmatterKey(yaml: string, key: string, value: unknown): string {
  const lines = yaml.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const replacement = renderFrontmatter([[key, value]]).split("\n").slice(1, -2);
  const start = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
  if (start === -1) return `${[...lines, ...replacement].join("\n")}\n`;
  let end = start + 1;
  while (end < lines.length && (/^\s/.test(lines[end] ?? "") || /^-(\s|$)/.test(lines[end] ?? ""))) end++;
  return `${[...lines.slice(0, start), ...replacement, ...lines.slice(end)].join("\n")}\n`;
}

/** The `related` slugs a note already has. */
export const relatedOf = (yaml: string): string[] => listOf(yaml, "related");

function listOf(yaml: string, key: string): string[] {
  try {
    const d: unknown = parse(yaml);
    const r = d && typeof d === "object" ? (d as Record<string, unknown>)[key] : undefined;
    return Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The lines of `body` that aren't an original line, as a list, and the body with those lines replaced by `fix`. */
export function mapAdded(original: string, body: string, fix: (line: string) => string): { body: string; added: string[] } {
  const want = content(original);
  let at = 0;
  const added: string[] = [];
  const out = body.split("\n").map((raw) => {
    const line = raw.replace(/\s+$/, "");
    if (line === "") return raw;
    if (at < want.length && line === want[at]) { at++; return raw; }
    added.push(line);
    return fix(line);
  });
  return { body: out.join("\n"), added };
}

/** Headings that the ingester owns; a fold may not add a second one. */
const OWNED_HEADINGS = ["sources", "related"];

export interface BuildFold {
  original: string;
  /** The model's whole body. */
  body: string;
  /** The model's new scope line, or "" to keep it. */
  scope: string;
  /** Slugs to add to `related`. */
  related: readonly string[];
  runDate: string;
  /** URLs the added text may keep as links (the capture's and the research pages'). */
  urls: readonly string[];
  /** Lines for the Sources section: the capture, research pages, background. */
  sourceLines: readonly string[];
}

export type Built = { ok: true; text: string; added: string[] } | { ok: false; problems: string[] };

/** The folded note: the original's frontmatter with the three keys set by code, plus the model's body, sanitised where it's new. */
export function buildFold(b: BuildFold): Built {
  const orig = splitFrontmatter(b.original);
  if (orig.yaml === null) return { ok: false, problems: ["the existing note has no frontmatter, so it can't be folded into"] };
  const problems: string[] = [];
  const ownedBefore = (heading: string): number => (orig.body.match(new RegExp(`^##\\s+${heading}\\s*$`, "gim")) ?? []).length;
  const mapped = mapAdded(orig.body, b.body.replace(/\r\n?/g, "\n"), (line) => sanitize(line, b.urls));
  for (const h of OWNED_HEADINGS) {
    const now = (mapped.body.match(new RegExp(`^##\\s+${h}\\s*$`, "gim")) ?? []).length;
    if (now > ownedBefore(h)) problems.push(`the fold adds a "${h}" heading; code maintains that section`);
  }
  let yaml = setFrontmatterKey(orig.yaml, "updated", b.runDate);
  if (b.scope !== "") yaml = setFrontmatterKey(yaml, "scope", sanitize(b.scope, b.urls, { singleLine: true }));
  const have = relatedOf(orig.yaml);
  const more = b.related.filter((s) => !have.includes(s));
  if (more.length > 0) yaml = setFrontmatterKey(yaml, "related", [...have, ...more]);
  const body = withSources(`\n${mapped.body.replace(/^\n+/, "").replace(/\n+$/, "")}\n`, b.sourceLines);
  const text = `---\n${yaml}---\n${body}`;
  problems.push(...checkAdditive(b.original, text));
  return problems.length > 0 ? { ok: false, problems } : { ok: true, text, added: mapped.added };
}

/** Add lines to the end of the Sources section, or a new Sources section when there is none. */
export function withSources(body: string, lines: readonly string[]): string {
  if (lines.length === 0) return body;
  const src = /^## Sources\s*$/m.exec(body);
  if (!src) return `${body.replace(/\n+$/, "")}\n\n## Sources\n\n${lines.join("\n")}\n`;
  const from = src.index + src[0].length;
  const rest = body.slice(from);
  const next = /^## /m.exec(rest);
  const section = next ? rest.slice(0, next.index) : rest;
  const tail = next ? rest.slice(next.index) : "";
  return `${body.slice(0, from)}${section.replace(/\s+$/, "")}\n${lines.join("\n")}\n${tail === "" ? "" : `\n${tail}`}`;
}

/** The earlier version of a note, kept in 40-archive/: the same text, named for where it now lives. */
export function archiveCopy(text: string, stem: string): string {
  const s = splitFrontmatter(text);
  if (s.yaml === null) return text;
  return `---\n${setFrontmatterKey(s.yaml, "name", stem)}---\n${s.body}`;
}
