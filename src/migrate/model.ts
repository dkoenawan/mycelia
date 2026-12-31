// The migration plan's data shape (#54): what `know migrate plan` writes, the operator edits,
// and `know migrate apply` reads. Parsed at the boundary; everything after trusts the types.
import path from "node:path";
import { parse, stringify } from "yaml";

export const PLAN_REL = ".state/know/migrate-plan.yaml";
/** 2 added parents (#116). An older plan is made again, not read. */
export const PLAN_VERSION = 2;

export const ACTIONS = ["rebuild", "rewrite", "move", "merge", "split", "retire", "keep", "set-parent"] as const;
export type Action = (typeof ACTIONS)[number];

/** Actions that send the note's text to a model; a `type: feedback` note never gets one. */
export const MODEL_ACTIONS: readonly Action[] = ["rebuild", "rewrite", "merge", "split"];

export interface PlanBranch {
  /** `subject` or `subject/topic`, under `30-resources/`. */
  path: string;
  description: string;
  scope: string;
  /** The note its hub sits under: an area for a subject, the subject's hub or a note in it for a topic. */
  parent?: string;
}

export interface PlanEntry {
  slug: string;
  path: string;
  /** SHA-256 of the note when it was planned (a hub's without its generated list); apply refuses a note that has changed since. */
  sha256: string;
  action: Action;
  why: string;
  /** Destination branch for move, rebuild, rewrite and split. Absent means the note stays where it is. With a parent it is only shown: a mismatch is refused. */
  to?: string;
  /**
   * set-parent: the broader note, by name. rebuild, rewrite, split: a new parent; without it the note
   * keeps its own. retire, merge: the parent of the notes inside this one; without it, this note's own.
   */
  parent?: string;
  /** set-parent: the areas whose plain link line under `## Related` goes. */
  unlink?: string[];
  /** Other mentions of those areas. Informational: nothing changes them. */
  left_alone?: string[];
  /** rebuild, and split when a capture exists: the archived capture the note is rebuilt from. */
  capture?: string;
  /** merge: the slug of the note that keeps the topic. */
  merge_into?: string;
  /** split: the titles the plan expects. Informational; the pipeline decides the topics. */
  split_into?: string[];
  /** retire: the slug that inbound links are pointed at. Without it, a note with inbound links is not retired. */
  redirect?: string;
  /**
   * Research questions a model may send to a web search for this entry. Present when the note
   * itself is the source (rewrite, merge, split without a capture): only these are ever sent.
   * Delete one to stop it being sent; an empty list means no search at all.
   */
  questions?: string[];
  /** `questions` is empty only because research was off when the plan was made. */
  research_off?: boolean;
  /** How many proposed questions the screen dropped (email, path, address, blocked term). */
  questions_dropped?: number;
}

/** One area note to tidy: it lists the subjects in it, not every note below them. */
export interface PlanArea {
  slug: string;
  path: string;
  sha256: string;
  why: string;
  /** Subject hubs to add to its resources list. */
  link: string[];
  /** Notes whose plain link line goes from that list. */
  unlink: string[];
  /** Other mentions of notes below it. Informational: nothing changes them. */
  left_alone?: string[];
}

export interface MigrationPlan {
  version: typeof PLAN_VERSION;
  branches: PlanBranch[];
  entries: PlanEntry[];
  areas: PlanArea[];
}

const BRANCH_PATH = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)?$/;
const SLUG = /^[^/\\[\]|#^\n]+$/;
const SHA = /^[0-9a-f]{64}$/;

export const isBranchPath = (s: string): boolean => BRANCH_PATH.test(s);

const HEADER = [
  "# Migration plan (mycelia know migrate plan). Edit it, then `mycelia know migrate apply --dry-run`.",
  "# action: rebuild | rewrite | move | merge | split | retire | keep (keep changes nothing).",
  "# From `plan --parents`: set-parent only. Edit `parent`, or set the action to keep. `to` is only shown.",
  "# questions: what a rewrite may send to a web search. Delete any you don't want sent.",
  "# Running `plan` again replaces this file, keeping the questions or parents of notes that haven't changed.",
  "",
].join("\n");

export function renderPlan(plan: MigrationPlan): string {
  const { version, branches, entries, areas } = plan;
  return `${HEADER}${stringify({ version, ...(branches.length > 0 ? { branches } : {}), entries, ...(areas.length > 0 ? { areas } : {}) }, { lineWidth: 0 })}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function strOf(o: Record<string, unknown>, k: string, where: string, problems: string[], required = true): string | undefined {
  const v = o[k];
  if (v === undefined || v === null) {
    if (required) problems.push(`${where}: missing \`${k}\``);
    return undefined;
  }
  if (typeof v !== "string" || (required && v.trim() === "")) { problems.push(`${where}: \`${k}\` must be a${required ? " non-empty" : ""} string`); return undefined; }
  return v;
}

/** A list of texts. Every item deleted leaves an empty list; the key deleted leaves none. */
function listOf(o: Record<string, unknown>, k: string, where: string, problems: string[]): string[] | undefined {
  const v = o[k];
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (Array.isArray(v) && v.every((x): x is string => typeof x === "string")) return v;
  problems.push(`${where}: \`${k}\` must be a list of texts`);
  return undefined;
}

export type ParsedPlan = { ok: true; plan: MigrationPlan } | { ok: false; problems: string[] };

/** Parse and validate a plan file's text. Every problem is listed, so one edit pass can fix them all. */
export function parsePlan(text: string, existingFolders: ReadonlySet<string>): ParsedPlan {
  const problems: string[] = [];
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    return { ok: false, problems: [`the plan isn't valid YAML: ${e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e)}`] };
  }
  if (!isObj(raw)) return { ok: false, problems: ["the plan must be a YAML mapping with `version`, `branches` and `entries`"] };
  if (raw["version"] === 1) return { ok: false, problems: ["this plan is version 1, from an earlier Mycelia; run `plan` again to make a new one"] };
  if (raw["version"] !== PLAN_VERSION) problems.push(`\`version\` must be ${String(PLAN_VERSION)}`);
  const branches: PlanBranch[] = [];
  for (const [i, b] of (Array.isArray(raw["branches"]) ? raw["branches"] : []).entries()) {
    const where = `branches[${String(i)}]`;
    if (!isObj(b)) { problems.push(`${where}: must be a mapping`); continue; }
    const p = strOf(b, "path", where, problems);
    const description = strOf(b, "description", where, problems);
    const scope = strOf(b, "scope", where, problems);
    const parent = b["parent"] === undefined ? undefined : strOf(b, "parent", where, problems);
    if (b["parent"] === undefined) problems.push(`${where}: missing \`parent\`: the area this subject sits under, or for a topic its subject's hub or a note in it`);
    if (p === undefined || description === undefined || scope === undefined || parent === undefined) continue;
    if (!isBranchPath(p)) problems.push(`${where}: \`path\` "${p}" must be lower-case \`subject\` or \`subject/topic\``);
    else branches.push({ path: p, description, scope, parent });
  }
  if (raw["entries"] !== undefined && !Array.isArray(raw["entries"])) problems.push("`entries` must be a list");
  const known = new Set([...existingFolders, ...branches.map((b) => b.path)]);
  const entries: PlanEntry[] = [];
  const seen = new Set<string>();
  for (const [i, e] of (Array.isArray(raw["entries"]) ? raw["entries"] : []).entries()) {
    const where = `entries[${String(i)}]`;
    if (!isObj(e)) { problems.push(`${where}: must be a mapping`); continue; }
    const slug = strOf(e, "slug", where, problems);
    const p = strOf(e, "path", where, problems);
    const sha = strOf(e, "sha256", where, problems);
    const action = strOf(e, "action", where, problems);
    const why = strOf(e, "why", where, problems, false) ?? "";
    if (slug === undefined || p === undefined || sha === undefined || action === undefined) continue;
    const label = `${where} (${slug})`;
    if (!SLUG.test(slug)) { problems.push(`${label}: \`slug\` isn't a note name`); continue; }
    if (seen.has(slug)) problems.push(`${label}: slug appears twice`);
    seen.add(slug);
    if (!p.startsWith("30-resources/") || p.includes("..") || !p.endsWith(".md")) problems.push(`${label}: \`path\` must be a note under 30-resources/`);
    if (!SHA.test(sha)) problems.push(`${label}: \`sha256\` must be 64 hex digits (copy it from the plan; don't edit it)`);
    if (!(ACTIONS as readonly string[]).includes(action)) { problems.push(`${label}: unknown action "${action}" (use ${ACTIONS.join(", ")})`); continue; }
    const entry: PlanEntry = { slug, path: p, sha256: sha, action: action as Action, why };
    const to = strOf(e, "to", label, problems, false);
    if (to !== undefined) {
      if (!isBranchPath(to)) problems.push(`${label}: \`to\` "${to}" must be lower-case \`subject\` or \`subject/topic\``);
      else {
        entry.to = to;
        // A new L2 needs its L1 too; an unknown branch must be declared under `branches`.
        const missing = to.split("/").map((_, n, a) => a.slice(0, n + 1).join("/")).filter((x) => !known.has(x));
        if (missing.length > 0) problems.push(`${label}: branch "${missing[0] ?? to}" doesn't exist; add it under \`branches\``);
      }
    }
    for (const k of ["capture", "merge_into", "redirect", "parent"] as const) {
      const v = strOf(e, k, label, problems, false);
      if (v !== undefined) entry[k] = v;
    }
    if (entry.parent !== undefined && !SLUG.test(entry.parent)) problems.push(`${label}: \`parent\` must be one note's name, without brackets or a folder`);
    if (entry.action === "set-parent" && entry.parent === undefined) problems.push(`${label}: set-parent needs \`parent\`; use keep to leave the note as it is`);
    if (entry.action === "move" && entry.parent !== undefined) problems.push(`${label}: a move doesn't set a parent; use set-parent, which also moves the note to its parent's folder`);
    for (const k of ["unlink", "left_alone"] as const) {
      const v = listOf(e, k, label, problems);
      if (v !== undefined) entry[k] = v;
    }
    if (entry.unlink !== undefined && entry.action !== "set-parent" && entry.action !== "keep") problems.push(`${label}: only set-parent takes \`unlink\``);
    if (entry.action === "move" && entry.to === undefined) problems.push(`${label}: a move needs \`to\``);
    if (entry.action === "merge" && entry.merge_into === undefined) problems.push(`${label}: a merge needs \`merge_into\``);
    if (entry.action === "merge" && entry.merge_into === slug) problems.push(`${label}: a note can't merge into itself`);
    if (entry.action === "rebuild" && entry.capture === undefined) problems.push(`${label}: a rebuild needs \`capture\` (the archived capture); use rewrite when there is none`);
    if (entry.capture !== undefined && !entry.capture.startsWith("40-archive/capture/")) problems.push(`${label}: \`capture\` must be under 40-archive/capture/`);
    const si = e["split_into"];
    if (si !== undefined) {
      if (Array.isArray(si) && si.every((x): x is string => typeof x === "string")) entry.split_into = si;
      else problems.push(`${label}: \`split_into\` must be a list of titles`);
    }
    const q = e["questions"] === null ? [] : e["questions"]; // `questions:` with every item deleted
    if (q !== undefined) {
      if (Array.isArray(q) && q.every((x): x is string => typeof x === "string") && q.length <= 12) entry.questions = q;
      else problems.push(`${label}: \`questions\` must be a list of at most 12 strings`);
    }
    if (typeof e["questions_dropped"] === "number") entry.questions_dropped = e["questions_dropped"];
    if (e["research_off"] === true) entry.research_off = true;
    if (needsQuestions(entry) && entry.questions === undefined) problems.push(`${label}: \`questions\` is missing; the note itself is the source, so say what may be searched (an empty list sends nothing). Re-run \`plan\` to fill it`);
    entries.push(entry);
  }
  if (raw["areas"] !== undefined && raw["areas"] !== null && !Array.isArray(raw["areas"])) problems.push("`areas` must be a list");
  const areas: PlanArea[] = [];
  for (const [i, a] of (Array.isArray(raw["areas"]) ? raw["areas"] : []).entries()) {
    const where = `areas[${String(i)}]`;
    if (!isObj(a)) { problems.push(`${where}: must be a mapping`); continue; }
    const slug = strOf(a, "slug", where, problems);
    const p = strOf(a, "path", where, problems);
    const sha = strOf(a, "sha256", where, problems);
    const why = strOf(a, "why", where, problems, false) ?? "";
    const link = listOf(a, "link", where, problems) ?? [];
    const unlink = listOf(a, "unlink", where, problems) ?? [];
    const left = listOf(a, "left_alone", where, problems);
    if (slug === undefined || p === undefined || sha === undefined) continue;
    if (!p.startsWith("20-areas/") || p.includes("..") || path.posix.basename(p) !== `${slug}.md`) problems.push(`${where} (${slug}): \`path\` must be the area's note under 20-areas/`);
    if (!SHA.test(sha)) problems.push(`${where} (${slug}): \`sha256\` must be 64 hex digits (copy it from the plan; don't edit it)`);
    if (seen.has(slug)) problems.push(`${where} (${slug}): slug appears twice`);
    seen.add(slug);
    areas.push({ slug, path: p, sha256: sha, why, link, unlink, ...(left ? { left_alone: left } : {}) });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, plan: { version: PLAN_VERSION, branches, entries, areas } };
}

/** The note itself is what a model reads (and may research), so the plan must show the questions first. */
export function needsQuestions(e: Pick<PlanEntry, "action" | "capture">): boolean {
  return e.action === "rewrite" || e.action === "merge" || (e.action === "split" && e.capture === undefined);
}
