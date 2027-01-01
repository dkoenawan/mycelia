// The note pipeline (#52, #53, #66): plan, research, overlap, ask the vault, place, fold or
// draft, review, revise. Every model step is a separate call through the provider seam,
// validated before its output is used. Only the reader call sees the vault; the others get
// its cited answers, and any note text they need, as data. Code decides what the model can't be trusted with: which
// branch exists, which link is a wikilink and which a `related` slug, whether
// a topic is already owned, and whether the standard (know check) passes.
// Nothing here writes to the vault; it returns what to write.
import path from "node:path";
import { checkIndex, similarity, typesDiffer, words } from "../domain/check.ts";
import { archiveCopy, buildFold, FOLD_ARCHIVE_DIR } from "../domain/fold.ts";
import { asKind, isTreeCode, KIND_SECTIONS, OVERLAP_THRESHOLD, principlesOf, type Kind, type KnowIndex, type KnowNote } from "../domain/model.ts";
import type { VaultIndex } from "../domain/names.ts";
import { noteFromText } from "../domain/note.ts";
import { declarePrinciple, linkForm, openPrinciples } from "../domain/principles.ts";
import type { ItemRecord, ResearchStats } from "../domain/record.ts";
import { resourceSlugBase, sanitize } from "../domain/render.ts";
import { branchDir, NoteTree, pagePath, type NewNote } from "../domain/tree.ts";
import { askVault, READ_LIMITS, renderAnswers, type CitedAnswer, type Question } from "./ask.ts";
import type { AskDetails, SideAsk } from "./asks.ts";
import { checkPlaced, explanationParent, layOut, namedParent, parentProblem, pathNames, usableHubs, type Layout, type NewPage } from "./place.ts";
import { applyEdits, renderPages, renderPlanned, type LinkEdit, type LinkEnd, type NoteSource, type PlannedFold, type PlannedLink, type PlannedNote, type PlannedPage } from "./planned.ts";
import { AgentItemError, NO_ACCESS, type AgentProvider, type ResearchedSource, type ResearchPort, type Stage, type VaultAccess, type VaultFiles } from "./ports.ts";
import { buildPrompt, dataLine, type BuiltPrompt } from "./prompt.ts";
import { SearchIndex } from "./search.ts";
import {
  draftSchema, FOLD_SCHEMA, MAX_REVISIONS, MAX_TOPICS, parseRawOutput, PLACE_SCHEMA, PLAN_SCHEMA, REVIEW_SCHEMA, validateDraft, validateFold,
  validatePlace, validatePlan, validateReview, type Draft, type Fold, type Nonces, type Placed, type Placement, type Plan, type Principle, type PrinciplePlacement,
  type Review, type Validation,
} from "./stages.ts";

/** Per-call limits: more room than the old single call, since each step now does one job. */
export const STAGE_LIMITS: Record<Stage, { maxTurns: number; timeoutMs: number }> = {
  plan: { maxTurns: 3, timeoutMs: 300_000 },
  search: { maxTurns: 4, timeoutMs: 90_000 },
  read: READ_LIMITS,
  place: { maxTurns: 20, timeoutMs: 600_000 },
  fold: { maxTurns: 20, timeoutMs: 900_000 },
  draft: { maxTurns: 20, timeoutMs: 900_000 },
  review: { maxTurns: 3, timeoutMs: 600_000 },
  parents: { maxTurns: 3, timeoutMs: 600_000 },
};

export const NEIGHBOUR_LIMIT = 5;

export interface Source {
  url: string;
  text: string;
}

export interface ComposeInput {
  files: VaultFiles;
  runDate: string;
  provider: AgentProvider;
  vault: VaultIndex;
  research: ResearchPort;
  vaultAccess: VaultAccess;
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
  /** Migration (#54) only: every new note goes in this branch ("" = unfiled), never folds, and the first keeps this slug. */
  migrate?: { branch: string; reuseSlug: string; /** Notes this run replaces: left out of the index, so the new note isn't judged against its own earlier version. */ removed: readonly string[]; /** The area the note's path ends in: its page lists the subject, so the note isn't linked to it. */ ownArea?: string | undefined };
}

export type Composed =
  | { kind: "ready"; notes: PlannedNote[]; pages: PlannedPage[]; folds: PlannedFold[]; links: PlannedLink[]; edits: LinkEdit[]; asks: SideAsk[]; extra: Partial<ItemRecord>; urls: string[] }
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
  research: ResearchStats | null;
  scopes: { topic: string; decision: string; reason: string }[];
  principles: NonNullable<ItemRecord["principles"]>;
}

function extraOf(t: Tally): Partial<ItemRecord> {
  return {
    reads: t.reads, denied: t.denied, usage: { ...t.usage, calls: t.calls }, injectionSuspected: t.injection, stageCalls: { ...t.stages },
    ...(t.research ? { research: t.research } : {}), ...(t.scopes.length > 0 ? { scopes: t.scopes } : {}),
    ...(t.principles.length > 0 ? { principles: t.principles } : {}),
  };
}

const kindOf = (n: KnowNote): string => fmLine(n, "kind") || "untyped";

/** The fold's `##` headings, from the same table the gate reads. */
function foldSections(owner: KnowNote): string[] {
  const kind = asKind(owner.fm?.["kind"]);
  return kind ? [`A new section must be one of this ${kind}'s: ${KIND_SECTIONS[kind].order.join(", ")}.`] : ["This note has no type yet: add lines inside its existing sections, and no new section."];
}

const branchOf = (n: KnowNote): string => (n.folders.length > 0 ? n.folders.join("/") : "(unfiled)");

const fmLine = (n: KnowNote, key: string): string => {
  const v = n.fm?.[key];
  return typeof v === "string" ? v : "";
};

function describeNote(n: KnowNote): string {
  return dataLine(`${n.slug} | ${branchOf(n)} | ${kindOf(n)} | ${fmLine(n, "description")} | scope: ${fmLine(n, "scope")}`, 800);
}

const isHub = (n: KnowNote): boolean => n.fm?.["type"] === "hub";

/** A note's place for the place step: its path, or its folder while it has no parent. */
const whereOf = (tree: NoteTree, n: KnowNote): string => (tree.parentOf(n) === null ? branchOf(n) : pathNames(tree, n).join(" > "));

const describePlaced = (tree: NoteTree, n: KnowNote): string => dataLine(`${n.slug} | ${whereOf(tree, n)} | ${kindOf(n)} | ${fmLine(n, "description")} | scope: ${fmLine(n, "scope")}`, 800);

/** Fold numbers from `b` into `a`. */
function addUsage(a: Record<string, number>, b: Record<string, number>): void {
  for (const [k, v] of Object.entries(b)) if (typeof v === "number" && Number.isFinite(v)) a[k] = (a[k] ?? 0) + v;
}

export async function composeNotes(i: ComposeInput): Promise<Composed> {
  const tally: Tally = { calls: 0, reads: 0, denied: 0, usage: {}, injection: false, stages: {}, research: null, scopes: [], principles: [] };
  try {
    return await run(i, tally);
  } catch (e) {
    if (e instanceof Stop) return e.result;
    throw e;
  }
}

/** Tally one call's tool use and spend. */
function count(i: ComposeInput, t: Tally, stage: Stage, res: { toolCalls: { tool: string; path: string; allowed: boolean }[]; usage: Record<string, number> }): void {
  t.reads += res.toolCalls.filter((c) => c.allowed).length;
  t.denied += res.toolCalls.filter((c) => !c.allowed).length;
  for (const c of res.toolCalls) i.log(`  ${stage} ${c.allowed ? "read" : "DENIED"} ${c.tool} ${c.path}`);
  addUsage(t.usage, res.usage);
}

/** One research step, tallied. */
async function doResearch(i: ComposeInput, t: Tally, req: Parameters<ResearchPort["research"]>[0]): Promise<ResearchedSource[]> {
  const found = await i.research.research(req);
  const a = t.research;
  const b = found.stats;
  t.research = !a ? b : {
    rounds: a.rounds, searches: a.searches + b.searches, pages: a.pages + b.pages, pagesFailed: a.pagesFailed + b.pagesFailed,
    queriesDropped: a.queriesDropped + b.queriesDropped, droppedReasons: [...a.droppedReasons, ...b.droppedReasons], timedOut: a.timedOut || b.timedOut,
  };
  t.calls += found.calls;
  if (found.calls > 0) t.stages["search"] = (t.stages["search"] ?? 0) + found.calls;
  addUsage(t.usage, found.usage);
  return found.sources;
}

/** Every call but the reader runs with no tools (#66). */
async function call<T>(
  i: ComposeInput, t: Tally, stage: Stage, built: BuiltPrompt, schema: Record<string, unknown>,
  validate: (raw: unknown) => Validation<T>,
): Promise<T> {
  let res;
  const limits = STAGE_LIMITS[stage];
  t.calls++;
  t.stages[stage] = (t.stages[stage] ?? 0) + 1;
  try {
    res = await i.provider.run({ stage, systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: schema, access: NO_ACCESS, maxTurns: limits.maxTurns, timeoutMs: limits.timeoutMs });
  } catch (e) {
    if (e instanceof AgentItemError) throw new Stop({ kind: "fail", error: `${stage}: ${e.message}`, strike: true, extra: extraOf(t) });
    throw e; // ProviderUnavailable and anything unexpected stop the run
  }
  count(i, t, stage, res);
  const raw = res.output ?? parseRawOutput(res.rawText);
  if (raw && typeof raw === "object" && (raw as Record<string, unknown>)["injection_suspected"] === true) t.injection = true;
  const v = validate(raw);
  if (!v.ok) throw new Stop({ kind: "fail", error: `${stage}: model output invalid: ${v.problems.join("; ")}`, strike: true, extra: extraOf(t) });
  return v.value;
}

/**
 * Ask the vault (#66): one reader call, one question per topic. A migration's reader doesn't see
 * the notes the entry replaces, so a note isn't judged against its own earlier version.
 */
async function readVault(i: ComposeInput, t: Tally, questions: readonly Question[]): Promise<CitedAnswer[]> {
  const access: VaultAccess = { ...i.vaultAccess, excluded: [...i.vaultAccess.excluded, ...(i.migrate?.removed ?? []).map((r) => path.join(i.vaultAccess.root, r))] };
  t.calls++;
  t.stages["read"] = (t.stages["read"] ?? 0) + 1;
  try {
    const r = await askVault(i.provider, i.files, access, questions);
    count(i, t, "read", r);
    if (r.injectionSuspected) t.injection = true;
    for (const a of r.answers) i.log(`  read ${a.id}: ${String(a.answer.length)} chars, cites ${a.cites.map((c) => c.slug).join(", ") || "none"}`);
    return r.answers;
  } catch (e) {
    if (e instanceof AgentItemError) throw new Stop({ kind: "fail", error: e.message.startsWith("read:") ? e.message : `read: ${e.message}`, strike: true, extra: extraOf(t) });
    throw e;
  }
}

/** The reader's question about one topic: what the vault already says, and who owns what. */
function topicQuestion(topic: Plan["topics"][number], n: number): Question {
  return {
    id: `topic-${String(n)}`,
    text: `What do existing notes say about "${topic.title}" (covers: ${topic.covers})? Name the notes that own this topic, the closest broader note it would sit inside, or the topics next to it, with what each covers and leaves out, and the facts they hold that a new note on it must agree with.`,
  };
}

function principleQuestion(p: Principle, n: number): Question {
  return {
    id: `principle-${String(n)}`,
    text: `Which existing explanation notes cover the principle "${p.title}" (covers: ${p.covers})? Name each, with what it already says about it.`,
  };
}

/** One principle's explanation, as the notes that rest on it link to it. */
interface Shared {
  slug: string;
  covers: string;
  /** Its folder, or "". */
  branch: string;
  /** False: no note yet, so its users keep an open link. */
  written: boolean;
  /** The planned how-to topics that rest on it. */
  users: number[];
  /** A new explanation note, a fold into an existing one, or the ask a failed draft raises. */
  note?: PlannedNote;
  rel?: string;
  fold?: FoldTarget;
  ask?: SideAsk;
}

interface SharedJob {
  plan: Plan;
  want: Principle;
  p: PrinciplePlacement;
  fresh: readonly Fresh[];
  /** The capture's principles already handled. */
  earlier: readonly Shared[];
  toFold: readonly FoldTarget[];
  resources: KnowNote[];
  explanations: readonly KnowNote[];
  open: ReadonlyMap<string, KnowNote[]>;
  researched: readonly ResearchedSource[];
  urls: readonly string[];
  index: KnowIndex;
  reserved: string[];
  /** The notes and pages planned so far, with this explanation under `parent` when a name is given. */
  layout: (explanation?: NewNote) => Layout;
  /** What a placement's `parent` stands for. */
  parentOf: (ref: string) => string | null;
  reader: { known: string; cited: KnowNote[] };
}

/** Reuse first; else write from the capture, then from research; else leave the link open (#73). */
async function sharedExplanation(i: ComposeInput, t: Tally, j: SharedJob): Promise<Shared | null> {
  const { want, p } = j;
  const titled = resourceSlugBase(want.title, i.itemStem);
  const view = { title: want.title, kind: "explanation" as const, covers: want.covers, questions: want.questions };
  const record = (slug: string, outcome: "reused" | "written" | "open", findings?: string[]): void => {
    t.principles.push({ slug, outcome, reason: p.reason, ...(findings ? { findings } : {}) });
    i.log(`  principle ${slug}: ${outcome} (${oneLineOf(p.reason)})`);
  };
  const placement: Placement = { topic: -1, decision: "standalone", reason: p.reason, owner: "", addition: "", widenedTitle: "", widenedCovers: "", parent: p.parent, proposedBranch: p.proposedBranch, targets: [], neighbours: [], fills: "" };

  // Another principle or topic of this capture already claims the name: that is the same note.
  const wanted = p.owner || titled;
  const twin = j.earlier.find((s) => s.slug === wanted);
  if (twin) {
    twin.users = [...new Set([...twin.users, ...want.usedBy])];
    return null;
  }
  const planned = j.fresh.find((f) => f.slug === wanted && f.view.kind === "explanation");
  if (planned) return { slug: planned.slug, covers: planned.view.covers, branch: planned.branch, written: true, users: want.usedBy, rel: planned.rel };

  const existing = j.explanations.find((n) => n.slug === wanted);
  if (existing) {
    record(existing.slug, "reused");
    const addition = sanitize(p.addition, j.urls).trim();
    const folding = want.stated && addition !== "" && !j.toFold.some((f) => f.owner.slug === existing.slug);
    return {
      slug: existing.slug, covers: fmLine(existing, "scope") || want.covers, branch: existing.folders.join("/"), written: true, users: want.usedBy, rel: existing.path,
      ...(folding ? { fold: { topic: -1, placement, owner: existing, view, addition } } : {}),
    };
  }

  const users = j.fresh.filter((f) => want.usedBy.includes(f.topic));
  const slug = j.open.has(p.owner) ? p.owner : i.vault.uniqueStem(titled);
  const stillOpen: Shared = { slug, covers: want.covers, branch: "", written: false, users: want.usedBy };
  const own = await doResearch(i, t, { topics: [{ title: want.title, questions: want.questions }], openQuestions: [] });
  if (!want.stated && own.length === 0) {
    record(slug, "open");
    return stillOpen;
  }

  // The closest page that fits, else the first hub above a note that rests on it. Never that note.
  const resting = [...users.map((f) => j.layout().at(f.slug)), ...j.toFold.filter((f) => want.usedBy.includes(f.topic)).map((f) => f.owner), ...(j.open.get(slug) ?? [])];
  const parent = explanationParent(j.layout(), (up) => j.layout({ slug, parent: up }), slug, j.parentOf(p.parent), resting);
  const sits = placeOf(j.layout({ slug, parent }), slug);
  const { rel, branch } = sits;
  i.vault.add(rel);
  j.reserved.push(rel);
  const pages = [...j.researched, ...own.filter((s) => !j.researched.some((r) => r.url === s.url))];
  const urls = [...new Set([...j.urls, ...pages.map((s) => s.url)])];
  const f: Fresh = { topic: -1, placement, slug, ...sits, view, widenedFrom: "" };
  let findings: string[];
  try {
    const out = await draftSet(i, t, [{ plan: j.plan, f, siblings: users, resources: j.resources, candidates: [], researched: pages, urls, index: j.index, ...j.reader, restsOn: [], principle: true }]);
    if ("notes" in out && out.notes[0]) {
      record(slug, "written");
      return {
        slug, covers: want.covers, branch, written: true, users: want.usedBy, rel, note: { ...out.notes[0], urls },
        ...(parent === null ? { ask: { kind: "branch", note: slug, text: sanitize(p.proposedBranch, [], { singleLine: true }), archivedLinkTarget: i.archivedLinkTarget } } : {}),
      };
    }
    findings = "hold" in out ? out.hold.findings ?? [] : [];
  } catch (e) {
    if (!(e instanceof Stop) || e.result.kind !== "fail") throw e;
    findings = [e.result.error];
  }
  i.vault.remove(rel);
  record(slug, "open", findings);
  // The capture had something to say and it didn't become a note: tell the operator, don't drop it quietly.
  return { ...stillOpen, ...(want.stated ? { ask: { kind: "principle", note: slug, text: findings.map((x) => `- ${oneLineOf(x)}`).join("\n"), archivedLinkTarget: i.archivedLinkTarget } } : {}) };
}

interface LinkJob {
  notes: readonly PlannedNote[];
  folds: readonly PlannedFold[];
  principles: readonly Shared[];
  fresh: readonly Fresh[];
  toFold: readonly FoldTarget[];
  open: ReadonlyMap<string, KnowNote[]>;
}

/** Both directions of every link to a principle, in the order they are written. */
function principleLinks(j: LinkJob): LinkEdit[] {
  const edits: LinkEdit[] = [];
  for (const p of j.principles) {
    const to: LinkEnd = { slug: p.slug, ...(p.written && p.rel && !j.notes.some((n) => n.slug === p.slug) ? { rel: p.rel } : {}) };
    const users: LinkEnd[] = [
      ...j.fresh.filter((f) => p.users.includes(f.topic)).map((f) => ({ slug: f.slug })),
      // A how-to folded into an existing note: that note rests on it, if the fold landed.
      ...j.toFold.filter((f) => p.users.includes(f.topic) && j.folds.some((x) => x.rel === f.owner.path)).map((f) => ({ rel: f.owner.path, slug: f.owner.slug })),
    ];
    for (const u of users) {
      edits.push({ how: "declare", at: u, to });
      if (p.written && p.rel) edits.push({ how: "link", at: to, to: u });
    }
  }
  // A new explanation that open links were waiting for lists the notes already resting on it.
  for (const n of j.notes) for (const u of j.open.get(n.slug) ?? []) edits.push({ how: "answer", at: { slug: n.slug }, to: { rel: u.path, slug: u.slug } });
  return edits;
}

function sourceBlocks(i: ComposeInput, wrap: BuiltPrompt["wrap"], extra: readonly ResearchedSource[]): string[] {
  const out = [wrap("capture", i.itemName, i.itemText)];
  for (const s of i.sources) out.push("", wrap("url", s.url, s.text));
  for (const s of extra) out.push("", wrap("research", s.url, s.text));
  return out;
}

interface Fresh {
  topic: number;
  placement: Placement;
  slug: string;
  /** Where it goes, from its parent. */
  rel: string;
  branch: string;
  parent: string | null;
  path: string[];
  /** The area its path starts at, or null. */
  area: string | null;
  /** What this note covers: the planned topic, or the broader concept it was widened to. */
  view: Plan["topics"][number];
  /** The fragment's own title when the note was widened from it, else "". */
  widenedFrom: string;
}

type Place = Pick<Fresh, "rel" | "branch" | "parent" | "path" | "area">;

/** Where a new note of the layout goes. One with no parent that can be used is unfiled. */
function placeOf(layout: Layout, slug: string): Place {
  const n = layout.at(slug);
  const { tree } = layout;
  return { rel: n.path, branch: n.folders.join("/"), parent: tree.parentOf(n)?.slug ?? null, path: pathNames(tree, n), area: tree.areaOf(n)?.slug ?? null };
}

/** An area's own path ends in it, so a note under it doesn't list it too. */
const shownTargets = (named: readonly string[], area: string | null): string[] => named.filter((t) => t !== area);

interface FoldTarget {
  topic: number;
  placement: Placement;
  owner: KnowNote;
  view: Plan["topics"][number];
  /** The sanitised "what to add" from the place step. */
  addition: string;
}

async function run(i: ComposeInput, t: Tally): Promise<Composed> {
  const urls = [...i.urls];
  let researched: ResearchedSource[] = [];

  // 1. Plan: sees only the capture. No vault, no tools, because its questions will reach the web.
  const planPrompt = buildPrompt("plan", (w) => [`The captured item is ${JSON.stringify(i.itemName)}.`, "", ...sourceBlocks(i, w, [])]);
  const plan: Plan = await call(i, t, "plan", planPrompt, PLAN_SCHEMA, (raw) => validatePlan(raw, nonceSet(planPrompt)));
  // A migration writes no links into other notes: what the old note says about a principle becomes its own topic.
  const fromPrinciple = new Map<number, number[]>();
  if (i.migrate) {
    for (const p of plan.principles.filter((x) => x.stated).slice(0, MAX_TOPICS - plan.topics.length)) fromPrinciple.set(plan.topics.push({ title: p.title, kind: "explanation", covers: p.covers, questions: p.questions }) - 1, p.usedBy);
    plan.principles = [];
  }
  i.log(`  plan: ${String(plan.topics.length)} topic(s)${plan.thin ? ", thin" : ""}${plan.principles.length > 0 ? `, ${String(plan.principles.length)} principle(s)` : ""}`);

  // 2. Research (only when thin, and only when the config switches it on: off by default, #73). The call has no vault access; pages come back as untrusted data.
  if (plan.thin) {
    const found = await doResearch(i, t, { topics: plan.topics.map((x) => ({ title: x.title, questions: x.questions })), openQuestions: plan.openQuestions });
    if (found.length > 0) {
      researched = found;
      for (const s of found) if (!urls.includes(s.url)) urls.push(s.url);
    } else i.log("  thin, and no research pages: writing a short note from the source alone");
  }

  // 3. Overlap: look each topic up before anything is written (code, not the model).
  const index = i.files.notes();
  const carried = [...new Set(index.notes.filter((n) => i.migrate?.removed.includes(n.path)).flatMap((n) => principlesOf(n.fm)))];
  if (i.migrate) index.notes = index.notes.filter((n) => !i.migrate?.removed.includes(n.path));
  const resources = index.notes.filter((n) => n.kind === "resource" && n.fm?.["type"] !== "hub");
  const search = new SearchIndex(resources);
  const candidates = plan.topics.map((topic) => search.rank(`${topic.title} ${topic.covers}`, NEIGHBOUR_LIMIT).map((h) => h.note));
  const now = new NoteTree(index.notes);
  const hubs = usableHubs(now, index.notes);

  const explanations = resources.filter((n) => n.fm?.["type"] === "resource" && (asKind(n.fm["kind"]) === "explanation" || n.fm["kind"] === "concept"));
  const explanationSearch = new SearchIndex(explanations);
  const open = i.migrate ? new Map<string, KnowNote[]>() : openPrinciples(index, (s) => i.vault.resolves(s));

  // 4. Ask the vault, then place: fragment or thing. Place sees the reader's answers, not the vault.
  const questions = [...plan.topics.map(topicQuestion), ...plan.principles.map(principleQuestion)];
  const answers = await readVault(i, t, questions);
  const cites = (id: string): KnowNote[] => [...new Set((answers.find((x) => x.id === id)?.cites ?? []).map((c) => c.slug))]
    .map((slug) => index.notes.find((n) => n.slug === slug && n.kind === "resource")).filter((n): n is KnowNote => n !== undefined);
  const placePromptFor = (earlier: { answer: Placed; problems: string[] } | null): BuiltPrompt => buildPrompt("place", (w) => [
    "Hubs you may use as a parent (name — path — description | scope):",
    ...(hubs.length > 0 ? hubs.map((h) => `- ${dataLine(`${h.slug} — ${whereOf(now, h)} — ${fmLine(h, "description")} | scope: ${fmLine(h, "scope")}`, 700)}`) : ["- (none)"]), "",
    "Areas and projects (slug — kind — description):",
    ...i.targets.map((x) => `- ${dataLine(`${x.slug} — ${x.kind} — ${x.description || "(no description)"}`)}`), "",
    ...(i.fixedTargets.length > 0 ? [`Fixed targets: the capture links these, so use exactly these as "targets": ${i.fixedTargets.join(", ")}`, ""] : []),
    "Topics, with the existing notes that look closest or that the reader cited (name | path | type | description | scope):",
    ...plan.topics.flatMap((topic, n) => [
      `- topic ${String(n)} (${topic.kind}): ${dataLine(topic.title, 120)} — covers: ${dataLine(topic.covers, 300)}`,
      ...(candidates[n] ?? []).map((c) => `    closest: ${describePlaced(now, c)}`),
      ...cites(`topic-${String(n)}`).filter((c) => !isHub(c) && !(candidates[n] ?? []).includes(c)).map((c) => `    cited: ${describePlaced(now, c)}`),
    ]), "",
    ...(plan.principles.length > 0 ? [
      "Principles, with the existing explanation notes that look closest (name | path | type | description | scope):",
      ...plan.principles.flatMap((p, n) => [
        `- principle ${String(n)}: ${dataLine(p.title, 120)} — covers: ${dataLine(p.covers, 300)} — used by topic(s) ${p.usedBy.join(", ")}${p.stated ? "" : " — the capture says nothing about it"}`,
        ...explanationSearch.rank(`${p.title} ${p.covers}`, NEIGHBOUR_LIMIT).map((h) => `    closest: ${describePlaced(now, h.note)}`),
      ]), "",
    ] : []),
    ...(open.size > 0 ? ["Open principle links: explanations other notes rest on that aren't written yet (slug — the notes that rest on it):", ...[...open].map(([slug, users]) => `- ${dataLine(slug, 120)} — ${users.map((u) => `${u.slug} (${branchOf(u)})`).join(", ")}`), ""] : []),
    "What the vault holds on each topic, from the reader (answers cite the notes they come from):",
    w("vault", "reader", renderAnswers(questions, answers)), "",
    ...sourceBlocks(i, w, researched),
    ...(earlier ? ["", "Your previous answer and what is wrong with it. Answer again in full, with every point settled:", w("draft", "previous", JSON.stringify(earlier.answer, null, 2)), w("findings", "check", earlier.problems.map((x) => `- ${x}`).join("\n"))] : []),
  ]);
  const askPlace = (p: BuiltPrompt): Promise<Placed> => call(i, t, "place", p, PLACE_SCHEMA, (raw) => validatePlace(raw, {
    ...nonceSet(p), topics: plan.topics.length, targetSlugs: i.targets.map((x) => x.slug), fixedTargets: i.fixedTargets,
    resourceSlugs: resources.map((n) => n.slug),
    principles: plan.principles.length, explanationSlugs: explanations.map((n) => n.slug), openPrinciples: [...open.keys()],
  }));
  /** A note has one type, so a how-to is never folded into its explanation (#73): it gets its own note. */
  const ownNotes = (a: Placed): Placed => ({ ...a, placements: a.placements.map((p) => {
    const other = p.decision === "fold" ? resources.find((n) => n.slug === p.owner) : undefined;
    const kind = asKind(other?.fm?.["kind"]);
    if (!other || !kind || kind === plan.topics[p.topic]?.kind) return p;
    i.log(`  place: ${other.slug} is ${kind}, not ${plan.topics[p.topic]?.kind ?? ""}: writing a separate note`);
    return { ...p, decision: "standalone", reason: `${other.slug} is another type (${kind})`, owner: "", addition: "", neighbours: [...new Set([other.slug, ...p.neighbours])].slice(0, NEIGHBOUR_LIMIT) };
  }) });
  // The areas the capture names itself: a parent under one of them comes first.
  const areas = i.fixedTargets.filter((s) => i.targets.some((x) => x.slug === s && x.kind === "area"));
  let placed = ownNotes(await askPlace(placePromptFor(null)));
  let pages: NewPage[] = [];
  if (!i.migrate) {
    const check = (): ReturnType<typeof checkPlaced> => checkPlaced(index.notes, placed, areas, (name) => i.vault.resolves(name));
    let found = check();
    if (found.wrong.length + found.better.length > 0) {
      for (const x of [...found.wrong, ...found.better]) i.log(`  place: ${x}`);
      placed = ownNotes(await askPlace(placePromptFor({ answer: placed, problems: [...found.wrong, ...found.better] })));
      found = check();
    }
    if (found.wrong.length > 0) throw new Stop({ kind: "fail", error: `place: model output invalid: ${found.wrong.join("; ")}`, strike: true, extra: extraOf(t) });
    pages = found.pages;
  }

  const asks: SideAsk[] = [];
  const fresh: Fresh[] = [];
  const toFold: FoldTarget[] = [];
  const reserved: string[] = [];
  const release = (): void => { for (const r of reserved) i.vault.remove(r); };
  // The pages come first, so no note of the capture takes one's name.
  for (const p of pages) { const rel = pagePath(branchDir([p.slug])); i.vault.add(rel); reserved.push(rel); }
  try {
    for (const p of placed.placements) {
      const topic = plan.topics[p.topic];
      if (!topic) continue;
      t.scopes.push({ topic: topic.title, decision: p.decision, reason: p.reason });
      const restedOnBy = fromPrinciple.get(p.topic);
      if (p.decision === "fold" && restedOnBy) {
        // An existing explanation already owns it: the rebuilt how-to links that one.
        for (const u of placed.placements) if (restedOnBy.includes(u.topic)) u.neighbours = [...new Set([p.owner, ...u.neighbours])].slice(0, NEIGHBOUR_LIMIT);
        continue;
      }
      if (p.decision === "fold" && i.migrate) {
        throw new Stop({ kind: "fail", error: `another note (${p.owner}) owns "${topic.title}"; change the plan (merge or retire) instead of rebuilding`, strike: false, extra: extraOf(t) });
      }
      if (p.decision === "fold") {
        const owner = resources.find((n) => n.slug === p.owner);
        const addition = sanitize(p.addition, urls).trim();
        // A correction note (type: feedback) is never folded into, and one capture folds into a note once.
        if (!owner || owner.fm?.["type"] === "feedback" || toFold.some((f) => f.owner.slug === owner.slug)) {
          asks.push({ kind: "overlap", note: p.owner, text: addition, archivedLinkTarget: i.archivedLinkTarget });
          continue;
        }
        toFold.push({ topic: p.topic, placement: p, owner, view: topic, addition });
        continue;
      }
      const widened = p.decision === "widen";
      const view = widened ? { ...topic, title: p.widenedTitle, covers: p.widenedCovers } : topic;
      const reuse = i.migrate !== undefined && fresh.length === 0 && i.migrate.reuseSlug !== "" && i.vault.stemPaths(i.migrate.reuseSlug).length === 0;
      const titled = resourceSlugBase(view.title, i.itemStem);
      const explains = view.kind === "explanation";
      // An open principle's name is kept for its explanation.
      const wanted = explains && open.has(p.fills) ? p.fills : !explains && open.has(titled) ? `${titled}-${view.kind}` : titled;
      const slug = reuse && i.migrate ? i.migrate.reuseSlug : i.vault.uniqueStem(wanted);
      // Its name is taken now. Its folder follows from its parent, once every note of the capture has a name.
      const branch = i.migrate?.branch ?? "";
      const rel = `${branchDir(branch === "" ? [] : branch.split("/"))}/${slug}.md`;
      i.vault.add(rel);
      reserved.push(rel);
      fresh.push({ topic: p.topic, placement: p, slug, rel, branch, parent: null, path: [slug], area: i.migrate?.ownArea ?? null, view, widenedFrom: widened ? topic.title : "" });
    }
    const parentOf = (ref: string): string | null => namedParent(ref, pages, (n) => fresh.find((f) => f.topic === n)?.slug ?? placed.placements.find((p) => p.topic === n)?.owner);
    /** The new notes so far, explanations included. */
    const added: NewNote[] = i.migrate ? [] : fresh.map((f) => ({ slug: f.slug, parent: parentOf(f.placement.parent) }));
    const layout = (more?: NewNote): Layout => layOut(index.notes, pages, more ? [...added, more] : added);
    const sits = layout();
    if (!i.migrate) for (const f of fresh) {
      const problem = parentProblem(sits.tree, sits.at(f.slug));
      if (problem !== null) throw new Stop({ kind: "fail", error: `place: ${f.slug}: ${problem}`, strike: true, extra: extraOf(t) });
      i.vault.remove(f.rel);
      Object.assign(f, placeOf(sits, f.slug));
      i.vault.add(f.rel);
      reserved.push(f.rel);
    }

    const readerOn = (id: string): { known: string; cited: KnowNote[] } => {
      const q = questions.find((x) => x.id === id);
      const known = answers.find((x) => x.id === id);
      return {
        known: q && known ? renderAnswers([q], [known]) : "",
        cited: cites(id),
      };
    };

    // 5. Each principle's one explanation: reuse it, write it, or leave the link open (#73).
    // Written before the how-tos, so they know what it owns. It never holds the capture.
    const principles: Shared[] = [];
    const principleNotes: PlannedNote[] = [];
    for (const p of placed.principles) {
      const want = plan.principles[p.principle];
      if (!want) continue;
      const shared = await sharedExplanation(i, t, { plan, want, p, fresh, earlier: principles, toFold, resources, explanations, open, researched, urls, index, reserved, layout, parentOf, reader: readerOn(`principle-${String(p.principle)}`) });
      if (!shared) continue;
      principles.push(shared);
      if (shared.note) { principleNotes.push(shared.note); added.push({ slug: shared.note.slug, parent: shared.note.parent }); }
      if (shared.fold) toFold.push(shared.fold);
      if (shared.ask) asks.push(shared.ask);
    }

    // 6. Draft, review, revise: the capture's new notes as one set (#66).
    const set = await draftSet(i, t, fresh.map((f) => ({
      plan, f, siblings: fresh.filter((o) => o !== f), resources, candidates: candidates[f.topic] ?? [], researched, urls, index,
      ...readerOn(`topic-${String(f.topic)}`),
      restsOn: principles.filter((p) => p.written && p.users.includes(f.topic)),
    })));
    if ("hold" in set) { release(); return { kind: "hold", details: set.hold, extra: extraOf(t) }; }
    const notes = set.notes;
    const accepted = notes.map((n) => noteFromText(n.rel, n.text, "resource", n.branch ? n.branch.split("/") : []));
    for (const f of fresh) {
      if (f.parent === null && !i.migrate) asks.push({ kind: "branch", note: f.slug, text: sanitize(f.placement.proposedBranch, [], { singleLine: true }), archivedLinkTarget: i.archivedLinkTarget });
    }

    // 7. Fold: add to the owner, additively, or raise one ask.
    const folds: PlannedFold[] = [];
    for (const target of toFold) {
      const stem = i.vault.uniqueStem(`${target.owner.slug}-${i.runDate}`);
      const archiveRel = `${FOLD_ARCHIVE_DIR}/${stem}.md`;
      i.vault.add(archiveRel);
      reserved.push(archiveRel);
      const own = target.topic < 0;
      const out = await foldNote(i, t, { target, resources, researched: own ? [] : researched, urls: own ? i.urls : urls, index, accepted, archiveRel, archiveStem: stem });
      if ("ask" in out) { asks.push(out.ask); i.vault.remove(archiveRel); continue; }
      folds.push(out.fold);
    }
    const all = [...notes, ...principleNotes];
    const rebuilt = all[fresh.findIndex((f) => f.view.kind === "how-to" || f.view.kind === "tutorial")];
    if (rebuilt) for (const slug of carried) {
      const known = explanations.find((n) => n.slug === slug);
      rebuilt.text = declarePrinciple(rebuilt.text, slug, known ? linkForm(rebuilt.branch, known.folders.join("/")) : "link");
    }
    const edits = i.migrate ? [] : principleLinks({ notes: all, folds, principles, fresh, toFold, open });
    const links = applyEdits(edits, all, folds, (rel) => i.files.read(rel));
    const written = renderPages(pages, all, index.notes, i.runDate);
    for (const p of pages) if (!written.some((w) => w.slug === p.slug)) i.vault.remove(pagePath(branchDir([p.slug])));
    return { kind: "ready", notes: all, pages: written, folds, links, edits, asks, extra: extraOf(t), urls };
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
  f: Fresh;
  siblings: Fresh[];
  resources: KnowNote[];
  candidates: KnowNote[];
  researched: readonly ResearchedSource[];
  urls: readonly string[];
  index: KnowIndex;
  /** The reader's cited answer on this topic, rendered; "" when there is none. */
  known: string;
  /** The resource notes (hubs included) the reader cited on this topic: the draft may name them in leaves_out. */
  cited: KnowNote[];
  /** Explanations this note rests on: they own the reasons behind its steps. */
  restsOn: readonly { slug: string; covers: string; branch: string }[];
  /** This note is a principle's shared explanation. */
  principle?: boolean;
}

/**
 * The standard's gate in code: know check on the rendered note. No length floor: a short capture makes a short note (#73).
 * Its place in the tree doesn't count here: place.ts checked its parent, which may be a note of the same capture that isn't in the index.
 */
export function gate(rel: string, text: string, folders: string[], job: { index: KnowIndex; accepted: readonly KnowNote[]; vault: VaultIndex }): string[] {
  const cand = noteFromText(rel, text, "resource", folders);
  const idx: KnowIndex = { notes: [...job.index.notes, ...job.accepted, cand], folders: job.index.folders };
  const found = checkIndex(idx, { resolves: (t) => job.vault.resolves(t) })
    .filter((f) => (f.path === rel || f.message.includes(rel)) && !(f.code === "unfiled" && folders.length === 0) && !isTreeCode(f.code));
  const out = found.map((f) => `standard (${f.code}): ${f.message}`);
  return out;
}

/** One note of the set being drafted, and where it stands. */
interface Slot {
  job: DraftJob;
  folders: string[];
  /** The latest draft and its rendered text; null before the first. */
  draft: Draft | null;
  text: string;
  source: NoteSource | null;
  /** Findings against the latest draft; empty once it passed. */
  findings: string[];
  passed: boolean;
  /** Sibling slugs this note was already told to give way to. */
  yielded: Set<string>;
  /** The findings the latest draft was revised against; empty for a first draft. */
  revisedFor: string[];
}

/**
 * Draft, gate and review a capture's new notes as one set (#66). Each note is gated on its own
 * against the vault, then the set is checked together: when two siblings overlap, the broader one
 * is revised with the other's scope as its boundary (both, if the same pair overlaps again). A note
 * that passed stays passed unless the set check reopens it. Nothing is accepted until every note
 * passes; MAX_REVISIONS rounds of revision apply to the set.
 */
async function draftSet(i: ComposeInput, t: Tally, jobs: DraftJob[]): Promise<{ notes: PlannedNote[] } | { hold: AskDetails }> {
  const slots: Slot[] = jobs.map((job) => ({ job, folders: job.f.branch ? job.f.branch.split("/") : [], draft: null, text: "", source: null, findings: [], passed: false, yielded: new Set(), revisedFor: [] }));
  for (let round = 0; round <= MAX_REVISIONS; round++) {
    const redrafted = slots.filter((s) => !s.passed);
    for (const s of redrafted) {
      const prev = s.draft ? { draft: s.draft, findings: s.findings } : null;
      s.revisedFor = prev?.findings ?? [];
      const d = await draftOnce(i, t, s.job, prev);
      s.draft = d.draft;
      s.text = d.text;
      s.source = d.source;
      s.findings = gate(s.job.f.rel, s.text, s.folders, { index: s.job.index, accepted: [], vault: i.vault });
    }
    for (const [a, b] of siblingOverlaps(slots)) {
      const again = a.yielded.has(b.job.f.slug) || b.yielded.has(a.job.f.slug);
      const broader = words(noteOf(a)).size >= words(noteOf(b)).size ? a : b;
      for (const [s, other] of again ? [[a, b], [b, a]] as const : [[broader, broader === a ? b : a]] as const) {
        s.passed = false;
        s.yielded.add(other.job.f.slug);
        s.findings.push(`overlap: this note overlaps its sibling ${other.job.f.slug}, which covers ${other.draft?.covers ?? other.job.f.view.covers}. Keep to this note's own topic, leave that to ${other.job.f.slug}, and name it in leaves_out.`);
      }
    }
    for (const s of slots) {
      if (s.passed || s.findings.length > 0 || !s.draft) continue;
      const review = await reviewNote(i, t, s.job, { text: s.text, draft: s.draft, neighbours: notesShown(s.job), folders: s.folders, earlier: s.revisedFor });
      if (review.verdict === "pass") s.passed = true;
      else s.findings = review.findings.map((x) => `${x.type}: ${x.detail}`);
    }
    if (slots.every((s) => s.passed)) {
      return { notes: slots.flatMap(({ job: { f }, text, source }) => (source === null ? [] : [{
        rel: f.rel, slug: f.slug, branch: f.branch, text, targets: shownTargets(f.placement.targets, f.area), unfiled: f.branch === "",
        parent: f.parent, path: f.path, named: f.placement.targets, source,
      }])) };
    }
    for (const s of slots) {
      if (s.passed) continue;
      i.log(`  draft ${s.job.f.slug} round ${String(round + 1)} failed: ${String(s.findings.length)} finding(s)`);
      for (const f of s.findings) i.log(`    - ${oneLineOf(f).slice(0, 240)}`);
    }
  }
  const failing = slots.filter((s) => !s.passed);
  const drafts = failing.map((s) => ({ slug: s.job.f.slug, text: s.text }));
  const findings = failing.flatMap((s) => s.findings.map((f) => (slots.length > 1 ? `${s.job.f.slug}: ${f}` : f))).slice(0, 12);
  // A thin capture whose note still doesn't pass: hold, listing what more material would have to answer.
  const first = jobs[0];
  if (first?.plan.thin && first.researched.length === 0) return { hold: { reason: "thin", questions: [...first.plan.openQuestions, ...failing.flatMap((s) => s.job.f.view.questions)].slice(0, 8), findings, drafts } };
  const codeOnly = failing.every((s) => s.findings.every((f) => f.startsWith("standard (") || f.startsWith("overlap: this note overlaps its sibling")));
  return { hold: { reason: codeOnly ? "check-failed" : "review-failed", findings, drafts } };
}

const noteOf = (s: Slot): KnowNote => noteFromText(s.job.f.rel, s.text, "resource", s.folders);

/** Pairs of siblings in the set whose latest drafts likely cover one topic (know check's overlap rule). */
function siblingOverlaps(slots: readonly Slot[]): [Slot, Slot][] {
  const sets = slots.map((s) => words(noteOf(s)));
  const out: [Slot, Slot][] = [];
  for (let a = 0; a < slots.length; a++) {
    for (let b = a + 1; b < slots.length; b++) {
      const x = slots[a];
      const y = slots[b];
      if (x && y && !typesDiffer(noteOf(x), noteOf(y)) && similarity(sets[a] ?? new Set(), sets[b] ?? new Set()) >= OVERLAP_THRESHOLD) out.push([x, y]);
    }
  }
  return out;
}

/** Every existing note the drafter was shown, so the reviewer judges leaves_out against the same list. */
function notesShown(j: DraftJob): KnowNote[] {
  const n = neighboursOf(j);
  return [...n, ...j.cited.filter((c) => !n.some((x) => x.slug === c.slug))];
}

function neighboursOf(j: DraftJob): KnowNote[] {
  const slugs = [...new Set([...j.f.placement.neighbours, ...j.candidates.slice(0, 3).map((c) => c.slug)])].slice(0, NEIGHBOUR_LIMIT);
  return slugs.map((s) => j.resources.find((n) => n.slug === s)).filter((n): n is KnowNote => !!n);
}

/** One draft (or revision) of one note, rendered as it would be written. */
async function draftOnce(i: ComposeInput, t: Tally, j: DraftJob, prev: { draft: Draft; findings: string[] } | null): Promise<{ draft: Draft; text: string; source: NoteSource }> {
  const { f } = j;
  const kind: Kind = f.view.kind;
  const slugBranch = new Map<string, string>();
  for (const n of [...j.resources, ...j.cited]) slugBranch.set(n.slug, n.folders[0] ?? "");
  for (const s of j.siblings) slugBranch.set(s.slug, s.branch.split("/")[0] ?? "");
  for (const p of j.restsOn) slugBranch.set(p.slug, p.branch.split("/")[0] ?? "");
  const neighbours = neighboursOf(j);
  const cited = j.cited.filter((c) => !neighbours.some((n) => n.slug === c.slug));
  // The reader's citations are notes the draft has been told about, so it may name them too (#66 real-sample run).
  const linkable = [...neighbours.map((n) => n.slug), ...cited.map((n) => n.slug), ...j.siblings.map((s) => s.slug), ...j.restsOn.map((p) => p.slug)];

  const dp = buildPrompt("draft", (w) => [
    `Topic: ${dataLine(f.view.title, 120)} — covers: ${dataLine(f.view.covers, 300)}`,
    ...(f.widenedFrom ? [`This topic was widened from the fragment ${JSON.stringify(dataLine(f.widenedFrom, 120))}: write the broader note, with the fragment as one part of it.`] : []),
    `Questions the note must answer: ${f.view.questions.map((q) => dataLine(q, 200)).join(" | ") || "(none listed)"}`,
    `Type: ${kind}. Required sections: ${KIND_SECTIONS[kind].required.join(", ")}. Leave these "" unless the sources fill them: ${KIND_SECTIONS[kind].order.filter((s) => !KIND_SECTIONS[kind].required.includes(s)).join(", ")}.`,
    `Sits inside: ${f.parent === null ? (f.branch || "(nothing yet: this note will sit unfiled)") : dataLine(f.path.slice(0, -1).join(" > "), 400)}`, "",
    "Neighbouring notes (slug | branch | type | description | scope). Name one in leaves_out only to say it owns what this note leaves out:",
    ...(neighbours.length > 0 || cited.length > 0 ? [...neighbours, ...cited].map((n) => `- ${describeNote(n)}`) : ["- (none)"]),
    "Other notes made from this capture, written alongside this one (slug — type — covers). Each owns its own topic; leave it to them:",
    ...(j.siblings.length > 0 ? j.siblings.map((s) => `- ${s.slug} — ${s.view.kind} — ${dataLine(s.view.covers, 300)}`) : ["- (none)"]), "",
    ...(j.restsOn.length > 0 ? ["Explanation notes this note rests on (slug — covers). They own the reasons behind the steps: leave those to them, and name one in leaves_out:", ...j.restsOn.map((p) => `- ${p.slug} — ${dataLine(p.covers, 300)}`), ""] : []),
    ...(j.principle ? ["This note is the shared explanation of a principle that the other notes' steps rest on. Write what happens and why, not the steps. Use the capture first; research pages fill only what it doesn't say.", ""] : []),
    ...(j.known ? ["What the vault already says on this topic, from the reader. Use it to stay consistent; it is not a source:", w("vault", "reader", j.known), ""] : []),
    ...sourceBlocks(i, w, j.researched),
    ...(prev ? ["", "Your previous draft and the findings against it. Write a new full draft that fixes every finding:", w("draft", "previous", JSON.stringify(prev.draft, null, 2)), w("findings", "review", prev.findings.map((x) => `- ${x}`).join("\n"))] : []),
  ]);
  const draft = await call(i, t, "draft", dp, draftSchema(kind), (raw) => validateDraft(raw, { ...nonceSet(dp), kind, linkable }));

  // Links: same branch is a wikilink, anything else a `related` slug. Code decides, in renderPlanned.
  const subjectOf = (slug: string): string => slugBranch.get(slug) ?? "";
  const l1 = f.branch.split("/")[0] ?? "";
  const sameBranch = (slug: string): boolean => l1 !== "" && subjectOf(slug) === l1;
  // Search hits are only candidates the drafter may name; a note links what the placement, the capture or the draft chose.
  const lk = [...new Set([...f.placement.neighbours, ...j.siblings.map((s) => s.slug), ...draft.leavesOut.map((l) => l.slug)])].sort();
  const source: NoteSource = {
    input: { slug: f.slug, date: i.runDate, kind, description: draft.description, covers: draft.covers, leavesOut: draft.leavesOut, aliases: draft.aliases, sections: draft.sections, archivedLinkTarget: i.archivedLinkTarget, urls: j.urls },
    linked: [...lk.filter(sameBranch), ...lk.filter((s) => !sameBranch(s)).slice(0, 5)],
  };
  return { draft, source, text: renderPlanned(source, { parent: f.parent, branch: f.branch, targets: shownTargets(f.placement.targets, f.area) }, subjectOf) };
}

/**
 * The draft as the reviewer judges it. The Sources and Related sections are rendered by code (every
 * address the capture carried; the links, areas and projects placement chose), and a draft can't
 * change them, so each is replaced by a count. A reviewer shown them failed sound notes for pages
 * no sentence cited and for an area link, round after round (#66 live run).
 */
export function forReview(text: string): string {
  return text.replace(/^## (Sources|Related)\n[\s\S]*?(?=^## |(?![\s\S]))/gm, (m, h: string) => `## ${h}\n\n(${String((m.match(/^- /gm) ?? []).length)} entries, written by code; not for review)\n\n`);
}

async function reviewNote(i: ComposeInput, t: Tally, j: DraftJob, d: { text: string; draft: Draft; neighbours: readonly KnowNote[]; folders: string[]; earlier?: readonly string[] }): Promise<Review> {
  const rp = buildPrompt("review", (w) => [
    `Topic: ${dataLine(j.f.view.title, 120)} — type: ${j.f.view.kind}.`,
    ...(j.f.widenedFrom ? [`Widened from the fragment ${JSON.stringify(dataLine(j.f.widenedFrom, 120))}. Fail it ("scope") if it is more than one level broader, or leaves the fragment out.`] : []),
    `The sections of a ${j.f.view.kind} note: ${KIND_SECTIONS[j.f.view.kind].order.join(", ")}.`, "",
    "Scopes of neighbouring notes and of the capture's other notes (slug | branch | type | description | scope):",
    w("neighbours", "vault", [...d.neighbours.map(describeNote), ...j.siblings.map((s) => dataLine(`${s.slug} | (new) | ${s.view.kind} | ${s.view.covers}`)), ...j.restsOn.map((p) => dataLine(`${p.slug} | (explanation this note rests on) | explanation | ${p.covers}`))].join("\n") || "(none)"), "",
    "Sources:", ...sourceBlocks(i, w, j.researched), "",
    "Draft note, as it will be written, with its code-rendered Sources list left out:", w("draft", j.f.slug, forReview(d.text)),
    ...(d.earlier && d.earlier.length > 0 ? ["", "This draft is a revision. The findings it was revised against:", w("findings", "earlier", d.earlier.map((x) => `- ${x}`).join("\n"))] : []),
  ]);
  return call(i, t, "review", rp, REVIEW_SCHEMA, (raw) => validateReview(raw, nonceSet(rp)));
}

interface FoldJob {
  target: FoldTarget;
  resources: KnowNote[];
  researched: readonly ResearchedSource[];
  urls: readonly string[];
  index: KnowIndex;
  accepted: readonly KnowNote[];
  archiveRel: string;
  archiveStem: string;
}

/** know check findings the fold adds to the owner (the ones it already had don't count against it). */
function foldGate(owner: KnowNote, original: string, text: string, j: FoldJob, vault: VaultIndex): string[] {
  const found = (t: string): string[] => {
    const idx: KnowIndex = { notes: [...j.index.notes.filter((n) => n.path !== owner.path), ...j.accepted, noteFromText(owner.path, t, "resource", owner.folders)], folders: j.index.folders };
    return checkIndex(idx, { resolves: (x) => vault.resolves(x) })
      .filter((f) => f.path === owner.path || f.message.includes(owner.path))
      .map((f) => `standard (${f.code}): ${f.message}`);
  };
  const before = new Set(found(original));
  return found(text).filter((m) => !before.has(m));
}

const oneLineOf = (s: string): string => sanitize(s, [], { singleLine: true });

/**
 * Fold a fragment into its owner (#53). The model returns the note's whole body; code checks that
 * every existing line survives unchanged and in order and that the result passes the standard, and a
 * separate review call judges what was added. A contradiction, or a fold that can't pass review,
 * becomes one ask, and the owner is untouched.
 */
async function foldNote(i: ComposeInput, t: Tally, j: FoldJob): Promise<{ fold: PlannedFold } | { ask: SideAsk }> {
  const { owner, view, addition } = j.target;
  const original = i.files.read(owner.path);
  const ask = (kind: SideAsk["kind"], text: string): { ask: SideAsk } => {
    i.log(`  fold ${owner.slug}: ${kind} ask: ${oneLineOf(text).slice(0, 240)}`);
    return { ask: { kind, note: owner.slug, text, archivedLinkTarget: i.archivedLinkTarget } };
  };
  const neighbours = j.target.placement.neighbours.filter((s) => s !== owner.slug).map((s) => j.resources.find((n) => n.slug === s)).filter((n): n is KnowNote => !!n);
  const relatedPool = j.resources.filter((n) => n.slug !== owner.slug);

  let prev: { body: string; findings: string[] } | null = null;
  for (let attempt = 0; attempt <= MAX_REVISIONS; attempt++) {
    const fp = buildPrompt("fold", (w) => [
      `Topic: ${dataLine(view.title, 120)} — covers: ${dataLine(view.covers, 300)}`,
      `Note to fold into: ${owner.slug} (branch ${branchOf(owner)}, type ${kindOf(owner)})`,
      `What the fold should add: ${dataLine(addition, 800)}`,
      ...foldSections(owner),
      "Other notes you may name in related (slug | branch | type | description | scope):",
      ...(neighbours.length > 0 ? neighbours.map((n) => `- ${describeNote(n)}`) : ["- (none listed; any existing resource slug is allowed)"]), "",
      "The note, whole:", w("note", owner.slug, original), "",
      ...sourceBlocks(i, w, j.researched),
      ...(prev ? ["", "Your previous body and the findings against it. Write a new full body that fixes every finding, keeping every existing line:", w("draft", "previous", prev.body), w("findings", "review", prev.findings.map((x) => `- ${x}`).join("\n"))] : []),
    ]);
    const fold: Fold = await call(i, t, "fold", fp, FOLD_SCHEMA, (raw) => validateFold(raw, { ...nonceSet(fp), resourceSlugs: relatedPool.map((n) => n.slug) }));
    if (fold.contradictions.length > 0) {
      return ask("contradiction", fold.contradictions.map((c) => `- The note says: ${oneLineOf(c.existing)}\n  The capture says: ${oneLineOf(c.added)}`).join("\n"));
    }
    const sourceLines = [
      `- Added ${i.runDate} from [[${i.archivedLinkTarget}]]`,
      ...j.urls.filter((u) => !original.includes(`<${u}>`)).map((u) => `- <${u}>`),
    ];
    const built = buildFold({ original, body: fold.body, scope: fold.scope, related: fold.related, runDate: i.runDate, urls: j.urls, sourceLines });
    let findings: string[];
    if (!built.ok) findings = built.problems;
    else {
      findings = foldGate(owner, original, built.text, j, i.vault);
      if (findings.length === 0) {
        const review = await reviewFold(i, t, j, { original, text: built.text, added: built.added });
        if (review.verdict === "pass") {
          return { fold: { rel: owner.path, slug: owner.slug, original, text: built.text, archiveRel: j.archiveRel, archiveText: archiveCopy(original, j.archiveStem) } };
        }
        if (review.findings.some((f) => f.type === "contradiction")) {
          return ask("contradiction", review.findings.filter((f) => f.type === "contradiction").map((f) => `- ${f.detail}`).join("\n"));
        }
        findings = review.findings.map((x) => `${x.type}: ${x.detail}`);
      }
    }
    i.log(`  fold ${owner.slug} attempt ${String(attempt + 1)} failed: ${String(findings.length)} finding(s)`);
    for (const f of findings) i.log(`    - ${oneLineOf(f).slice(0, 240)}`);
    prev = { body: fold.body, findings };
  }
  return ask("overlap", addition);
}

async function reviewFold(i: ComposeInput, t: Tally, j: FoldJob, d: { original: string; text: string; added: readonly string[] }): Promise<Review> {
  const { owner, view } = j.target;
  const rp = buildPrompt("review", (w) => [
    `Topic: ${dataLine(view.title, 120)} — fold into ${owner.slug}, type ${kindOf(owner)}.`,
    "This is a fold: judge the added lines against the existing note and the sources.", "",
    "Scopes of neighbouring notes (slug | branch | type | description | scope):",
    w("neighbours", "vault", j.resources.filter((n) => n.slug !== owner.slug).slice(0, NEIGHBOUR_LIMIT).map(describeNote).join("\n") || "(none)"), "",
    "Sources:", ...sourceBlocks(i, w, j.researched), "",
    "The existing note, before the fold:", w("note", owner.slug, d.original),
    "Lines the fold adds:", w("added", owner.slug, d.added.join("\n") || "(none)"),
  ]);
  return call(i, t, "review", rp, REVIEW_SCHEMA, (raw) => validateReview(raw, nonceSet(rp)));
}
