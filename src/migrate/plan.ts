// `know migrate plan` (#54): read the vault, propose one action per resource and the
// branches, write one YAML file under .state/know/. Every choice is a deterministic rule
// over the notes; the only model-written part is a rewrite's research questions, and those
// are reused from the previous plan while the note's hash is unchanged.
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  AgentItemError, ARCHIVE_CAPTURE_DIR, buildPrompt, checkIndex, dataLine, gate, NO_ACCESS, parseRawOutput, parseWikilinks, PLAN_SCHEMA, sha256, validatePlan, type AgentProvider,
  type KnowNote, type VaultIndex,
} from "../notes/index.ts";
import { atomicWrite, buildNames, loadResearchConfig, readIndex, screenQuery } from "../notes/adapters.ts";
import { inboundFiles } from "./links.ts";
import { needsQuestions, parsePlan, PLAN_REL, PLAN_VERSION, renderPlan, type MigrationPlan, type PlanBranch, type PlanEntry } from "./model.ts";

/** A note with fewer words than this, no capture and nothing linking to it has nothing to rewrite from. */
export const TINY_WORDS = 15;
export const MAX_QUESTIONS = 6;

const isHub = (n: KnowNote): boolean => n.fm?.["type"] === "hub";
const isFeedback = (n: KnowNote): boolean => n.fm?.["type"] === "feedback";
const wordCount = (s: string): number => (s.match(/\S+/g) ?? []).length;

/** The archived capture a note was built from: the first link in its text that lands in 40-archive/capture/. */
export function captureOf(n: KnowNote, vault: VaultIndex): string | undefined {
  for (const l of parseWikilinks(n.body)) {
    const hit = vault.matches(l.target).find((p) => p.startsWith(`${ARCHIVE_CAPTURE_DIR}/`) && /\.(md|txt)$/i.test(p));
    if (hit) return hit;
  }
  return undefined;
}

/** The branch an unfiled note belongs under: the first area or project it names. */
function branchFor(n: KnowNote, areaSlugs: ReadonlySet<string>): string | undefined {
  for (const l of parseWikilinks(n.body)) {
    const slug = (l.target.split("/").pop() ?? l.target).replace(/\.md$/i, "").toLowerCase();
    // A hub is named for its folder, and a note's name must be unique: so the branch is never the area's own name.
    if (areaSlugs.has(slug)) return `${slug}-notes`;
  }
  return undefined;
}

const folderOf = (n: KnowNote): string => n.folders.join("/");

/** Why a note fails the standard's content rules, ignoring links and overlap (those are other notes' business). */
function shallowReasons(n: KnowNote, index: ReturnType<typeof readIndex>, vault: VaultIndex): string[] {
  return gate(n.path, n.text, n.folders, { index: { notes: index.notes.filter((x) => x.path !== n.path), folders: index.folders }, accepted: [], vault })
    .filter((m) => /^standard \((frontmatter|scope|sections)\)/.test(m))
    .map((m) => /^standard \(([a-z]+)\)/.exec(m)?.[1] ?? "");
}

/** Questions to research, as the plan stage would ask them of this note. Null when the model call failed. */
export async function proposeQuestions(provider: AgentProvider, n: KnowNote, extra = ""): Promise<string[] | null> {
  const built = buildPrompt("plan", (w) => [`The captured item is ${JSON.stringify(`${n.slug}.md`)}. It is an existing note being rewritten.`, "", w("capture", `${n.slug}.md`, `${n.text}${extra}`)]);
  try {
    const res = await provider.run({ stage: "plan", systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: PLAN_SCHEMA, access: NO_ACCESS, maxTurns: 3, timeoutMs: 300_000 });
    const v = validatePlan(res.output ?? parseRawOutput(res.rawText), { canary: built.canary, all: [built.canary, built.blockNonce] });
    if (!v.ok) return null;
    return [...v.value.openQuestions, ...v.value.topics.flatMap((t) => t.questions)].map((q) => dataLine(q, 200)).filter((q) => q !== "");
  } catch (e) {
    if (e instanceof AgentItemError) return null;
    throw e;
  }
}

export interface PlanInput {
  root: string;
  /** Needed only when a rewrite has no cached questions. */
  provider: AgentProvider | null;
  /** The previous plan's text, if any: questions are reused from entries whose note hash hasn't changed. */
  previous: string | null;
  log: (msg: string) => void;
}

export async function buildPlan(i: PlanInput): Promise<MigrationPlan> {
  const index = readIndex(i.root);
  const vault = buildNames(i.root);
  const existingFolders = new Set(index.folders.map((f) => f.path.replace(/^30-resources\//, "")));
  const areas = new Set(index.notes.filter((n) => n.kind === "area").map((n) => n.slug));
  const areaSlugs = new Set(index.notes.filter((n) => n.kind !== "resource").map((n) => n.slug.toLowerCase()));
  const resources = index.notes.filter((n) => n.kind === "resource" && !isHub(n)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const prev = new Map<string, PlanEntry>();
  if (i.previous !== null) {
    const parsed = parsePlan(i.previous, new Set([...existingFolders, ...allBranchPaths(i.previous)]));
    if (parsed.ok) for (const e of parsed.plan.entries) prev.set(`${e.slug}:${e.sha256}`, e);
  }

  // Overlapping notes: the earlier path owns the topic and the later one merges into it.
  const mergeInto = new Map<string, string>();
  const bySlug = new Map(resources.map((n) => [n.path, n]));
  for (const f of checkIndex({ notes: resources, folders: index.folders }, { resolves: (t) => vault.resolves(t) }).filter((x) => x.code === "overlap")) {
    const other = /overlaps (\S+) \(/.exec(f.message)?.[1];
    const a = bySlug.get(f.path);
    const b = other ? bySlug.get(other) : undefined;
    if (!a || !b || isFeedback(a) || isFeedback(b) || mergeInto.has(a.slug)) continue;
    const [owner, loser] = a.path < b.path ? [a, b] : [b, a];
    if (!mergeInto.has(owner.slug) && !mergeInto.has(loser.slug)) mergeInto.set(loser.slug, owner.slug);
  }

  const entries: PlanEntry[] = [];
  for (const n of resources) {
    const sha = sha256(readFileSync(path.join(i.root, n.path)));
    const base = { slug: n.slug, path: n.path, sha256: sha };
    const capture = captureOf(n, vault);
    const filed = n.folders.length > 0;
    const dest = filed ? folderOf(n) : branchFor(n, areaSlugs);
    const where = dest !== undefined ? { to: dest } : {};
    const placeOrKeep = (why: string): PlanEntry => (!filed && dest !== undefined ? { ...base, action: "move", why: `${why}; filed under ${dest}, the area it names`, to: dest } : { ...base, action: "keep", why });
    if (isFeedback(n)) { entries.push(placeOrKeep("operator correction: never rewritten by a model")); continue; }
    const into = mergeInto.get(n.slug);
    if (into !== undefined) { entries.push({ ...base, action: "merge", why: `overlaps ${into}, which owns the topic`, merge_into: into }); continue; }
    const shallow = shallowReasons(n, index, vault);
    if (shallow.length === 0) { entries.push(placeOrKeep("meets the standard")); continue; }
    const why = `shallow (${[...new Set(shallow)].join(", ")}; see \`know check\`)`;
    if (capture) entries.push({ ...base, action: "rebuild", why: `${why}; rebuilt from its archived capture`, capture, ...where });
    else if (wordCount(n.body) < TINY_WORDS && inboundFiles(i.root, n.slug, [n.path]).length === 0) entries.push({ ...base, action: "retire", why: `${why}; almost empty, no capture and nothing links to it` });
    else entries.push({ ...base, action: "rewrite", why: `${why}; no capture, so the note is the source`, ...where });
  }

  // Research questions, for entries where the note itself is what a model reads.
  const config = loadResearchConfig(i.root);
  for (const e of entries) {
    if (!needsQuestions(e)) continue;
    const cached = prev.get(`${e.slug}:${e.sha256}`);
    // A list left empty because research was off isn't the operator's choice: ask again once it is on.
    if (cached?.questions !== undefined && !(cached.research_off && config.enabled)) {
      e.questions = cached.questions;
      if (cached.questions_dropped !== undefined) e.questions_dropped = cached.questions_dropped;
      if (cached.research_off) e.research_off = true;
      continue;
    }
    if (!config.enabled) { e.questions = []; e.research_off = true; continue; }
    const note = bySlug.get(e.path);
    if (!note) continue;
    if (!i.provider) throw new Error(`${e.slug} needs research questions, and no model is available to propose them`);
    const extra = e.merge_into ? `\n\n(This note is to be merged into ${e.merge_into}.)` : "";
    const raw = await proposeQuestions(i.provider, note, extra);
    if (raw === null) {
      i.log(`  ${e.slug}: the model's questions couldn't be read; add some by hand, or leave none to send nothing`);
      e.questions = [];
      continue;
    }
    const kept = [...new Set(raw.filter((q) => screenQuery(q, config.blocklist) === null))].slice(0, MAX_QUESTIONS);
    e.questions = kept;
    const dropped = raw.filter((q) => screenQuery(q, config.blocklist) !== null).length;
    if (dropped > 0) e.questions_dropped = dropped;
  }

  // Branches the plan needs that don't exist yet, with their parents.
  const branches = new Map<string, PlanBranch>();
  for (const e of entries) {
    if (e.to === undefined) continue;
    const parts = e.to.split("/");
    for (let k = 1; k <= parts.length; k++) {
      const p = parts.slice(0, k).join("/");
      if (existingFolders.has(p) || branches.has(p)) continue;
      const name = parts[k - 1] ?? p;
      // The branch is named for its area (branchFor). One named for a project has no parent yet: the operator names it.
      const parent = k > 1 ? parts[k - 2] : [...areas].find((a) => `${a.toLowerCase()}-notes` === name);
      branches.set(p, { path: p, description: `Notes on ${name}.`, scope: `Covers notes filed under ${name}. Leaves out other subjects, which have their own branches.`, ...(parent !== undefined ? { parent } : {}) });
    }
  }
  // Retire first (so no new note links to a note that is about to go), then moves, then the model's work, merges last (their owner is settled).
  const order = (e: PlanEntry): number => ({ retire: 0, move: 1, keep: 1, "set-parent": 1, rebuild: 2, rewrite: 2, split: 2, merge: 3 })[e.action];
  entries.sort((a, b) => order(a) - order(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { version: PLAN_VERSION, branches: [...branches.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), entries, areas: [] };
}

/** Branch paths a previous plan declared, so its entries still parse when the folders aren't on disk yet. */
function allBranchPaths(text: string): string[] {
  return [...text.matchAll(/^\s*-?\s*path:\s*([a-z0-9][a-z0-9/-]*)\s*$/gm)].map((m) => m[1] ?? "").filter((p) => !p.startsWith("30-resources/") && !p.startsWith("40-archive/"));
}

export const planFile = (root: string): string => path.join(root, PLAN_REL);

/** Write the plan. The one write `plan` makes. */
export async function writePlan(root: string, plan: MigrationPlan): Promise<string> {
  const file = planFile(root);
  await mkdir(path.dirname(file), { recursive: true });
  await atomicWrite(file, renderPlan(plan));
  return file;
}

export function readPreviousPlan(root: string): string | null {
  const file = planFile(root);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/** Text used by the CLI's summary. */
export function summarise(plan: MigrationPlan): string[] {
  const counts = new Map<string, number>();
  for (const e of plan.entries) counts.set(e.action, (counts.get(e.action) ?? 0) + 1);
  return [
    `${String(plan.entries.length)} entries: ${[...counts].sort().map(([a, n]) => `${String(n)} ${a}`).join(", ") || "none"}`, `${String(plan.branches.length)} new branch(es) proposed`,
    ...plan.branches.filter((b) => b.parent === undefined).map((b) => `  ${b.path} needs a \`parent\` before you apply: name the area it sits under`),
  ];
}
