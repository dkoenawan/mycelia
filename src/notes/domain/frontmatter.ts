// YAML frontmatter: split, parse and write one key at a time (DES-005, DES-013).
// Uses `yaml` (YAML 1.2), which quotes strings that need it. Reading a file's
// frontmatter is adapters/vault-files.ts.
import { parse, stringify } from "yaml";

export interface Split {
  /** The YAML between the fences, or null when the text has no frontmatter. */
  yaml: string | null;
  /** Everything after the closing fence's line (or the whole text). */
  body: string;
}

const OPEN = /^---\r?\n/;
const CLOSE = /^(?:---|\.\.\.)[ \t]*\r?$/m;

/** True when the text starts with a frontmatter fence, closed or not. */
export const opensFrontmatter = (text: string): boolean => OPEN.test(text);

export function splitFrontmatter(text: string): Split {
  const m = OPEN.exec(text);
  if (!m) return { yaml: null, body: text };
  const rest = text.slice(m[0].length);
  const close = CLOSE.exec(rest);
  if (!close) return { yaml: null, body: text };
  const yaml = rest.slice(0, close.index);
  let after = rest.slice(close.index + close[0].length);
  if (after.startsWith("\n")) after = after.slice(1);
  return { yaml, body: after };
}

export type Frontmatter = Record<string, unknown>;

export interface ParsedFrontmatter {
  data: Frontmatter | null;
  error: string | null;
}

export function parseFrontmatter(yaml: string | null): ParsedFrontmatter {
  if (yaml === null) return { data: null, error: null };
  try {
    const v: unknown = parse(yaml);
    if (v === null || v === undefined) return { data: {}, error: null };
    if (typeof v !== "object" || Array.isArray(v)) return { data: null, error: "frontmatter is not a mapping" };
    return { data: v as Frontmatter, error: null };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message.split("\n")[0] ?? "parse error" : "parse error" };
  }
}

/**
 * `text` with its `parent` line set, and every other byte as it was. A new line goes at the end of the
 * frontmatter. Null when there is no frontmatter, or it is written so that one line can't be set safely.
 */
export function writeParent(text: string, slug: string): string | null {
  const { yaml } = splitFrontmatter(text);
  const fence = OPEN.exec(text)?.[0];
  if (yaml === null || fence === undefined) return null;
  const line = `parent: "[[${slug}]]"`;
  const rows = yaml.split("\n");
  const at = rows.findIndex((r) => /^parent[ \t]*:/.test(r));
  let next = `${yaml}${line}${fence.slice(3)}`;
  if (at >= 0) {
    let end = at + 1;
    while (end < rows.length && /^([ \t]+\S|-([ \t\r]|$))/.test(rows[end] ?? "")) end++;
    rows.splice(at, end - at, `${line}${rows[at]?.endsWith("\r") ? "\r" : ""}`);
    next = rows.join("\n");
  }
  const others = (y: string): string => JSON.stringify(Object.entries(parseFrontmatter(y).data ?? {}).filter(([k]) => k !== "parent"));
  if (parseFrontmatter(next).data?.["parent"] !== `[[${slug}]]` || others(next) !== others(yaml)) return null;
  return `${fence}${next}${text.slice(fence.length + yaml.length)}`;
}

/** Render frontmatter one key at a time, in the given order. */
export function renderFrontmatter(entries: [string, unknown][]): string {
  let out = "---\n";
  for (const [k, v] of entries) out += stringify({ [k]: v }, { lineWidth: 0 });
  return `${out}---\n`;
}

/** A frontmatter value as a single trimmed line, or "" when absent or not a scalar. */
export function oneLine(v: unknown): string {
  if (typeof v === "string") return v.replace(/\s+/g, " ").trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}
