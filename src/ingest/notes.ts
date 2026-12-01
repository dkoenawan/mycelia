// The note pipeline (#52): plan, overlap, place, draft, review, revise. Every
// model step is a separate call through the provider seam, validated before its
// output is used. Code decides what the model can't be trusted with: which
// branch exists, which link is a wikilink and which a `related` slug, whether
// a topic is already owned, and whether the standard (know check) passes.
// Nothing here writes to the vault; it returns what to write.
import path from "node:path";
import { AgentItemError, type AgentProvider, type ReadScope, type Stage } from "./agent/provider.ts";
import { readIndex, noteFromText } from "../know/adapters/disk.ts";
import { checkIndex } from "../know/application/check.ts";
import { SearchIndex } from "../know/application/search.ts";
import { HUB_END, HUB_START, type KnowIndex, type KnowNote } from "../know/domain/model.ts";
import type { AskDetails, SideAsk } from "./asks.ts";
import type { ItemRecord } from "./ledger.ts";
import { buildPrompt, dataLine, type BuiltPrompt } from "./prompt.ts";
import { resourceSlugBase, renderNote, sanitize, type NoteInput } from "./render.ts";
import type { ResearchedSource, ResearchPort } from "./research.ts";
import {
  DRAFT_SCHEMA, MAX_REVISIONS, OPTIONAL_FIELDS, PLACE_SCHEMA, PLAN_SCHEMA, REVIEW_SCHEMA, SECTION_FIELDS,
  parseRawOutput, validateDraft, validatePlace, validatePlan, validateReview,
  type Draft, type Kind, type Nonces, type Placement, type Plan, type Review, type Validation,
} from "./stages.ts";
import type { VaultIndex } from "./vault.ts";

/** Per-call limits: more room than the old single call, since each step now does one job. */
export const STAGE_LIMITS: Record<Stage, { maxTurns: number; timeoutMs: number }> = {
  plan: { maxTurns: 3, timeoutMs: 300_000 },
  place: { maxTurns: 20, timeoutMs: 600_000 },
  draft: { maxTurns: 20, timeoutMs: 900_000 },
  review: { maxTurns: 3, timeoutMs: 600_000 },
};

/** A note shorter than this (characters across its sections) restates its source, it doesn't teach the topic. */
export const MIN_NOTE_CHARS = 1200;
/** A section shorter than this says nothing. */
export const MIN_SECTION_CHARS = 60;
export const NEIGHBOUR_LIMIT = 5;

export interface Source {
  url: string;
  text: string;
}

export interface ComposeInput {
  root: string;
  runDate: string;
  provider: AgentProvider;
  vault: VaultIndex;
  research: ResearchPort;
  readScope: ReadScope;
  itemName: string;
  itemStem: string;
  itemText: string;
  sources: readonly Source[];
  /** Areas and projects, canonical slugs with a one-line description. */
  targets: readonly { slug: string; kind: string; description: string; relPath: string }[];
  fixedTargets: readonly string[];
  archivedRel: string;
  archivedLinkTarget: string;
  urls: readonly string[];
  log: (msg: string) => void;
}

export interface PlannedNote {
  rel: string;
  slug: string;
  branch: string;
  text: string;
  targets: string[];
  /** True when the note deliberately has no branch (filed in the resources root, with a branch ask). */
  unfiled: boolean;
}

export type Composed =
  | { kind: "ready"; notes: PlannedNote[]; asks: SideAsk[]; extra: Partial<ItemRecord>; urls: string[] }
  | { kind: "hold"; details: AskDetails; extra: Partial<ItemRecord> }
  | { kind: "fail"; error: string; strike: boolean; extra: Partial<ItemRecord> };

class Stop extends Error {
  readonly result: Composed;
  constructor(result: Composed) {
    super("stop");
    this.result = result;
  }
}

interface Tally {
  calls: number;
  reads: number;
  denied: number;
  usage: Record<string, number>;
  injection: boolean;
  stages: Record<string, number>;
}

function extraOf(t: Tally): Partial<ItemRecord> {
  return { reads: t.reads, denied: t.denied, usage: { ...t.usage, calls: t.calls }, injectionSuspected: t.injection, stageCalls: { ...t.stages } };
}

const branchOf = (n: KnowNote): string => (n.folders.length > 0 ? n.folders.join("/") : "(unfiled)");

const fmLine = (n: KnowNote, key: string): string => {
  const v = n.fm?.[key];
  return typeof v === "string" ? v : "";
};

function describeNote(n: KnowNote): string {
  return dataLine(`${n.slug} | ${branchOf(n)} | ${fmLine(n, "description")} | scope: ${fmLine(n, "scope")}`, 700);
}

function branchList(index: KnowIndex): { name: string; description: string }[] {
  const byPath = new Map(index.notes.map((n) => [n.path, n]));
  const out: { name: string; description: string }[] = [];
  for (const f of index.folders) {
    if (f.depth > 2) continue;
    const hub = byPath.get(`${f.path}/${path.posix.basename(f.path)}.md`);
    // A branch needs a hub with its markers, so the ingester can list the new note in it.
    if (!hub || hub.fm === null || !hub.text.includes(HUB_START) || !hub.text.includes(HUB_END)) continue;
    out.push({ name: f.path.replace(/^30-resources\//, ""), description: dataLine(`${fmLine(hub, "description")} | scope: ${fmLine(hub, "scope")}`, 500) });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Fold numbers from `b` into `a`. */
function addUsage(a: Record<string, number>, b: Record<string, number>): void {
  for (const [k, v] of Object.entries(b)) if (typeof v === "number" && Number.isFinite(v)) a[k] = (a[k] ?? 0) + v;
}

export async function composeNotes(i: ComposeInput): Promise<Composed> {
  const tally: Tally = { calls: 0, reads: 0, denied: 0, usage: {}, injection: false, stages: {} };
  try {
    return await run(i, tally);
  } catch (e) {
    if (e instanceof Stop) return e.result;
    throw e;
  }
}

async function call<T>(
  i: ComposeInput, t: Tally, stage: Stage, built: BuiltPrompt, schema: Record<string, unknown>, scope: ReadScope | null,
  validate: (raw: unknown) => Validation<T>,
): Promise<T> {
  let res;
  const limits = STAGE_LIMITS[stage];
  t.calls++;
  t.stages[stage] = (t.stages[stage] ?? 0) + 1;
  try {
    res = await i.provider.run({ stage, systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: schema, readScope: scope, maxTurns: limits.maxTurns, timeoutMs: limits.timeoutMs });
  } catch (e) {
    if (e instanceof AgentItemError) throw new Stop({ kind: "fail", error: `${stage}: ${e.message}`, strike: true, extra: extraOf(t) });
    throw e; // ProviderUnavailable and anything unexpected stop the run
  }
  t.reads += res.toolCalls.filter((c) => c.allowed).length;
  t.denied += res.toolCalls.filter((c) => !c.allowed).length;
  for (const c of res.toolCalls) i.log(`  ${stage} ${c.allowed ? "read" : "DENIED"} ${c.tool} ${c.path}`);
  addUsage(t.usage, res.usage);
  const raw = res.output ?? parseRawOutput(res.rawText);
  if (raw && typeof raw === "object" && (raw as Record<string, unknown>)["injection_suspected"] === true) t.injection = true;
  const v = validate(raw);
  if (!v.ok) throw new Stop({ kind: "fail", error: `${stage}: model output invalid: ${v.problems.join("; ")}`, strike: true, extra: extraOf(t) });
  return v.value;
}

function sourceBlocks(i: ComposeInput, wrap: BuiltPrompt["wrap"], extra: readonly ResearchedSource[]): string[] {
  const out = [wrap("capture", i.itemName, i.itemText)];
  for (const s of i.sources) out.push("", wrap("url", s.url, s.text));
  for (const s of extra) out.push("", wrap("research", s.url, s.text));
  return out;
}

async function run(i: ComposeInput, t: Tally): Promise<Composed> {
  const urls = [...i.urls];
  let researched: ResearchedSource[] = [];

  // 1. Plan: sees only the capture. No vault, no tools, because its questions will reach the web.
  const planPrompt = buildPrompt("plan", (w) => [`The captured item is ${JSON.stringify(i.itemName)}.`, "", ...sourceBlocks(i, w, [])]);
  const plan: Plan = await call(i, t, "plan", planPrompt, PLAN_SCHEMA, null, (raw) => validatePlan(raw, nonceSet(planPrompt)));
  i.log(`  plan: ${String(plan.topics.length)} topic(s)${plan.thin ? ", thin" : ""}`);

  if (plan.thin) {
    const found = await i.research.research({ topics: plan.topics.map((x) => ({ title: x.title, questions: x.questions })), openQuestions: plan.openQuestions });
    if (!found || found.length === 0) {
      const questions = [...plan.openQuestions, ...plan.topics.flatMap((x) => x.questions)].slice(0, 8);
      return { kind: "hold", details: { reason: "thin", questions }, extra: extraOf(t) };
    }
    researched = found;
    for (const s of found) if (!urls.includes(s.url)) urls.push(s.url);
  }

  // 2. Overlap: look each topic up before anything is written (code, not the model).
  const index = readIndex(i.root);
  const resources = index.notes.filter((n) => n.kind === "resource" && n.fm?.["type"] !== "hub");
  const search = new SearchIndex(resources);
  const candidates = plan.topics.map((topic) => search.rank(`${topic.title} ${topic.covers}`, NEIGHBOUR_LIMIT).map((h) => h.note));
  const branches = branchList(index);

  // 3. Place: sees the vault (read-only), never the web.
  const placePrompt = buildPrompt("place", (w) => [
    `Vault root: ${i.readScope.root}`, "",
    "Branches you may use (subject or subject/topic — hub description | scope):",
    ...(branches.length > 0 ? branches.map((b) => `- ${dataLine(b.name, 120)} — ${b.description}`) : ["- (none: leave branch empty and propose one)"]), "",
    "Areas and projects (slug — kind — description):",
    ...i.targets.map((x) => `- ${dataLine(`${x.slug} — ${x.kind} — ${x.description || "(no description)"}`)}`), "",
    ...(i.fixedTargets.length > 0 ? [`Fixed targets: the capture links these, so use exactly these as "targets": ${i.fixedTargets.join(", ")}`, ""] : []),
    "Topics, with the existing notes that look closest (slug | branch | description | scope):",
    ...plan.topics.flatMap((topic, n) => [
      `- topic ${String(n)}: ${dataLine(topic.title, 120)} — covers: ${dataLine(topic.covers, 300)}`,
      ...(candidates[n] ?? []).map((c) => `    closest: ${describeNote(c)}`),
    ]), "",
    ...sourceBlocks(i, w, researched),
  ]);
  const placed = await call(i, t, "place", placePrompt, PLACE_SCHEMA, i.readScope, (raw) => validatePlace(raw, {
    ...nonceSet(placePrompt), topics: plan.topics.length, targetSlugs: i.targets.map((x) => x.slug), fixedTargets: i.fixedTargets,
    resourceSlugs: resources.map((n) => n.slug), branches: branches.map((b) => b.name),
  }));

  const asks: SideAsk[] = [];
  const fresh: { topic: number; placement: Placement; slug: string; rel: string }[] = [];
  const reserved: string[] = [];
  const release = (): void => { for (const r of reserved) i.vault.remove(r); };
  try {
    for (const p of placed.placements) {
      const topic = plan.topics[p.topic];
      if (!topic) continue;
      if (p.decision === "owned") {
        // Already owned: no second note. The proposed addition goes to the operator (#53 folds it in).
        asks.push({ kind: "overlap", note: p.owner, text: sanitize(p.addition, urls).trim(), archivedLinkTarget: i.archivedLinkTarget });
        continue;
      }
      const slug = i.vault.uniqueStem(resourceSlugBase(topic.title, i.itemStem));
      const rel = p.branch ? `30-resources/${p.branch}/${slug}.md` : `30-resources/${slug}.md`;
      i.vault.add(rel);
      reserved.push(rel);
      fresh.push({ topic: p.topic, placement: p, slug, rel });
    }

    // 4. Draft, review, revise: each note on its own, at most MAX_REVISIONS revisions.
    const accepted: KnowNote[] = [];
    const notes: PlannedNote[] = [];
    for (const f of fresh) {
      const topic = plan.topics[f.topic];
      if (!topic) continue;
      const siblings = fresh.filter((o) => o !== f);
      const note = await draftNote(i, t, { plan, f, siblings, topic, resources, candidates: candidates[f.topic] ?? [], researched, urls, index, accepted });
      if ("hold" in note) { release(); return { kind: "hold", details: note.hold, extra: extraOf(t) }; }
      accepted.push(noteFromText(f.rel, note.planned.text, "resource", f.placement.branch ? f.placement.branch.split("/") : []));
      notes.push(note.planned);
      if (f.placement.branch === "") asks.push({ kind: "branch", note: f.slug, text: sanitize(f.placement.proposedBranch, [], { singleLine: true }), archivedLinkTarget: i.archivedLinkTarget });
    }
    return { kind: "ready", notes, asks, extra: extraOf(t), urls };
  } catch (e) {
    release();
    throw e;
  }
}

/** The nonces of a built prompt, as the validators want them. */
function nonceSet(p: BuiltPrompt): Nonces {
  return { canary: p.canary, all: [p.canary, p.blockNonce] };
}

interface DraftJob {
  plan: Plan;
  f: { topic: number; placement: Placement; slug: string; rel: string };
  siblings: { topic: number; placement: Placement; slug: string; rel: string }[];
  topic: Plan["topics"][number];
  resources: KnowNote[];
  candidates: KnowNote[];
  researched: readonly ResearchedSource[];
  urls: readonly string[];
  index: KnowIndex;
  accepted: readonly KnowNote[];
}

/** The standard's gate in code: know check on the rendered note, plus a substance floor. */
export function gate(rel: string, text: string, folders: string[], job: { index: KnowIndex; accepted: readonly KnowNote[]; vault: VaultIndex }): string[] {
  const cand = noteFromText(rel, text, "resource", folders);
  const idx: KnowIndex = { notes: [...job.index.notes, ...job.accepted, cand], folders: job.index.folders };
  const found = checkIndex(idx, { resolves: (t) => job.vault.resolves(t) })
    .filter((f) => (f.path === rel || f.message.includes(rel)) && !(f.code === "unfiled" && folders.length === 0));
  const out = found.map((f) => `standard (${f.code}): ${f.message}`);
  const body = cand.body;
  const sections = SECTION_FIELDS.flatMap(([, heading]) => {
    const m = new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m").exec(body);
    return m ? [{ heading, chars: (m[1] ?? "").trim().length }] : [];
  });
  for (const s of sections) if (s.chars < MIN_SECTION_CHARS) out.push(`standard (substance): "${s.heading}" is under ${String(MIN_SECTION_CHARS)} characters; say what a reader needs`);
  const total = sections.reduce((n, s) => n + s.chars, 0);
  if (total < MIN_NOTE_CHARS) out.push(`standard (substance): the sections hold ${String(total)} characters, under ${String(MIN_NOTE_CHARS)}; this restates the source instead of teaching the topic`);
  return out;
}

async function draftNote(i: ComposeInput, t: Tally, j: DraftJob): Promise<{ planned: PlannedNote } | { hold: AskDetails }> {
  const { f } = j;
  const kind: Kind = f.placement.kind;
  const folders = f.placement.branch ? f.placement.branch.split("/") : [];
  const slugBranch = new Map<string, string>();
  for (const n of j.resources) slugBranch.set(n.slug, n.folders[0] ?? "");
  for (const s of j.siblings) slugBranch.set(s.slug, s.placement.branch.split("/")[0] ?? "");
  const l1 = folders[0] ?? "";
  const neighbourSlugs = [...new Set([...f.placement.neighbours, ...j.candidates.slice(0, 3).map((c) => c.slug)])].slice(0, NEIGHBOUR_LIMIT);
  const neighbours = neighbourSlugs.map((s) => j.resources.find((n) => n.slug === s)).filter((n): n is KnowNote => !!n);
  const linkable = [...neighbours.map((n) => n.slug), ...j.siblings.map((s) => s.slug)];
  const optional = OPTIONAL_FIELDS[kind];
  const may = SECTION_FIELDS.filter(([k]) => optional.includes(k)).map(([, h]) => h);

  let prev: { draft: Draft; findings: string[] } | null = null;
  let findings: string[] = [];
  for (let attempt = 0; attempt <= MAX_REVISIONS; attempt++) {
    // Draft (or revise).
    const dp = buildPrompt("draft", (w) => [
      `Vault root: ${i.readScope.root}`, "",
      `Topic: ${dataLine(j.topic.title, 120)} — covers: ${dataLine(j.topic.covers, 300)}`,
      `Questions the note must answer: ${j.topic.questions.map((q) => dataLine(q, 200)).join(" | ") || "(none listed)"}`,
      `Kind: ${kind}. Sections you may leave empty: ${may.length > 0 ? may.join(", ") : "none, write every section"}.`,
      `Branch: ${f.placement.branch || "(none: this note will sit unfiled)"}`, "",
      "Neighbouring notes (slug | branch | description | scope). Name one in leaves_out only to say it owns what this note leaves out:",
      ...(neighbours.length > 0 ? neighbours.map((n) => `- ${describeNote(n)}`) : ["- (none)"]),
      "Other notes made from this capture (slug — covers):",
      ...(j.siblings.length > 0 ? j.siblings.map((s) => `- ${s.slug} — ${dataLine(j.plan.topics[s.topic]?.covers ?? "", 300)}`) : ["- (none)"]), "",
      ...sourceBlocks(i, w, j.researched),
      ...(prev ? ["", "Your previous draft and the findings against it. Write a new full draft that fixes every finding:", w("draft", "previous", JSON.stringify(prev.draft, null, 2)), w("findings", "review", prev.findings.map((x) => `- ${x}`).join("\n"))] : []),
    ]);
    const draft = await call(i, t, "draft", dp, DRAFT_SCHEMA, i.readScope, (raw) => validateDraft(raw, { ...nonceSet(dp), kind, linkable }));

    // Links: same branch is a wikilink, anything else a `related` slug. Code decides.
    const sameBranch = (slug: string): boolean => l1 !== "" && slugBranch.get(slug) === l1;
    const leavesOut = draft.leavesOut.map((l) => ({ ...l, sameBranch: sameBranch(l.slug) }));
    const lk = new Set([...neighbourSlugs, ...j.siblings.map((s) => s.slug), ...draft.leavesOut.map((l) => l.slug)]);
    const links = [...lk].filter(sameBranch).sort();
    const related = [...lk].filter((s) => !sameBranch(s)).sort().slice(0, 5);
    const input: NoteInput = {
      slug: f.slug, date: i.runDate, kind, description: draft.description, covers: draft.covers, leavesOut, aliases: draft.aliases,
      sections: draft.sections, background: draft.background, links, related, targets: f.placement.targets,
      archivedLinkTarget: i.archivedLinkTarget, urls: j.urls,
    };
    const text = renderNote(input);

    // Gate in code, then the review as a separate call (skipped when the code gate already fails).
    findings = gate(f.rel, text, folders, { index: j.index, accepted: j.accepted, vault: i.vault });
    if (findings.length === 0) {
      const review = await reviewNote(i, t, j, { text, draft, neighbours, folders });
      if (review.verdict === "pass") return { planned: { rel: f.rel, slug: f.slug, branch: f.placement.branch, text, targets: f.placement.targets, unfiled: f.placement.branch === "" } };
      findings = review.findings.map((x) => `${x.type}: ${x.detail}`);
    }
    i.log(`  draft ${f.slug} attempt ${String(attempt + 1)} failed: ${String(findings.length)} finding(s)`);
    prev = { draft, findings };
  }
  return { hold: { reason: "review-failed", findings: findings.slice(0, 8) } };
}

async function reviewNote(i: ComposeInput, t: Tally, j: DraftJob, d: { text: string; draft: Draft; neighbours: readonly KnowNote[]; folders: string[] }): Promise<Review> {
  const rp = buildPrompt("review", (w) => [
    `Topic: ${dataLine(j.topic.title, 120)} — kind: ${j.f.placement.kind}.`,
    `Sections this kind may drop: ${OPTIONAL_FIELDS[j.f.placement.kind].join(", ") || "none"}.`, "",
    "Scopes of neighbouring notes and of the capture's other notes (slug | branch | description | scope):",
    w("neighbours", "vault", [...d.neighbours.map(describeNote), ...j.siblings.map((s) => dataLine(`${s.slug} | (new) | ${j.plan.topics[s.topic]?.covers ?? ""}`))].join("\n") || "(none)"), "",
    "Sources:", ...sourceBlocks(i, w, j.researched), "",
    "Draft note, as it will be written:", w("draft", j.f.slug, d.text),
    "Background the draft declares:", w("background", j.f.slug, d.draft.background.map((b) => `- ${b}`).join("\n") || "(none)"),
  ]);
  return call(i, t, "review", rp, REVIEW_SCHEMA, null, (raw) => validateReview(raw, nonceSet(rp)));
}
