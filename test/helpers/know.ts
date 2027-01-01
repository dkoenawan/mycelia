// Fictional notes for the know tests. Nothing here is real vault content.
import { run, type KnowDeps } from "../../src/know.ts";

export interface Opts {
  desc?: string;
  scope?: string | null;
  type?: string;
  related?: string[];
  sections?: readonly string[];
  extra?: string;
  created?: string;
  /** The note type; `explanation` by default, null for a note with none. */
  kind?: string | null;
  /** The slug of the broader note, or a raw frontmatter value that starts with a quote or bracket. */
  parent?: string;
}

const parentLine = (parent: string | undefined): string[] => (parent === undefined ? [] : [`parent: ${/^["'[]/.test(parent) ? parent : `"[[${parent}]]"`}`]);

/** Six words that no other note's defaults share, so default notes never trip the overlap check. */
const uniq = (name: string, tag: string): string => Array.from({ length: 6 }, (_, i) => `${name}${tag}${i}`).join(" ");

export const SECTIONS = ["What it is", "Why it matters", "How it works", "Limits", "Sources"] as const;

/** A resource note that passes every check, unless `opts` breaks one rule. */
export function resource(name: string, opts: Opts = {}): string {
  const fm = [
    "---", `name: ${name}`, `description: ${opts.desc ?? uniq(name, "word")}`, `type: ${opts.type ?? "resource"}`, `created: ${opts.created ?? "2026-09-01"}`, "updated: 2026-09-01",
  ];
  const kind = opts.kind === undefined ? "explanation" : opts.kind;
  if (kind !== null) fm.push(`kind: ${kind}`);
  if (opts.scope !== null) fm.push(`scope: ${opts.scope ?? uniq(name, "scope")}`);
  if (opts.related) fm.push(`related: [${opts.related.join(", ")}]`);
  fm.push(...parentLine(opts.parent), "---", "");
  const body = (opts.sections ?? SECTIONS).map((s) => `## ${s}\n\nText for ${s}.\n`).join("\n");
  return `${fm.join("\n")}\n${body}${opts.extra ?? ""}`;
}

export function hub(name: string, children = "", scope = "Covers the branch. Leaves out other branches.", parent?: string): string {
  return [
    "---", `name: ${name}`, `description: Hub for ${name}.`, "type: hub", "created: 2026-09-01", "updated: 2026-09-01", `scope: ${scope}`, ...parentLine(parent), "---", "",
    "## Scope", "", scope, "", "## Children", "", "<!-- know:children:start -->", children, "<!-- know:children:end -->", "", "## Known gaps", "", "None.", "",
  ].join("\n");
}

export interface Captured extends KnowDeps { stdout: string[]; stderr: string[] }

export function deps(root: string, today = "2026-12-01"): Captured {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { root, today: () => today, out: (l) => stdout.push(l), err: (l) => stderr.push(l), stdout, stderr };
}

/** Run `know <cmd>` and return the exit code and the report lines. */
export async function know(root: string, cmd: string): Promise<{ code: number; lines: string[] }> {
  const d = deps(root);
  const code = await run([cmd], d);
  return { code, lines: d.stdout };
}

/** What `know check` reports, without the summary line and without "no parent yet": the vaults of these tests are older ones, whose hubs have none. */
export async function checkApartFromParents(root: string): Promise<string[]> {
  return (await know(root, "check")).lines.slice(0, -1).filter((l) => !l.includes(": no-parent: "));
}
