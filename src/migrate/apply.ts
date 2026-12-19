// `know migrate apply` (#54): one plan entry at a time, each in the ingester's lock, journal,
// check and rollback. Rebuild, rewrite, merge and split go through the #52/#53 pipeline
// (composeNotes). Nothing here chooses a path or writes a file except through a journaled plan.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ProviderUnavailable } from "../ingest/agent/provider.ts";
import { ARCHIVE_CAPTURE_DIR, INBOX_DIR, itemStem, renderAsk, renderSideAsk, type AskDetails } from "../ingest/asks.ts";
import { addBacklink } from "../ingest/backlinks.ts";
import { extractUrls, fetchSources, isThin } from "../ingest/fetch.ts";
import { setFrontmatterKey } from "../ingest/fold.ts";
import { splitFrontmatter } from "../ingest/frontmatter.ts";
import { sha256File, type JournalOp, type PlanOp } from "../ingest/journal.ts";
import { composeNotes, type Composed, type PlannedNote, type Source } from "../ingest/notes.ts";
import { noResearch, type ResearchPort, type ResearchRequest } from "../ingest/research.ts";
import { transact, RunAbort, type ItemContext } from "../ingest/run.ts";
import type { ItemRecord } from "../ingest/ledger.ts";
import { noteFromText, readIndex } from "../know/adapters/disk.ts";
import { checkIndex } from "../know/application/check.ts";
import { planHubs, scaffold } from "../know/application/hubs.ts";
import { RESOURCES_DIR, type KnowIndex, type KnowNote } from "../know/domain/model.ts";
import { VaultIndex } from "../ingest/vault.ts";
import { inboundFiles, retarget, unresolvedLinks } from "./links.ts";
import { MODEL_ACTIONS, type MigrationPlan, type PlanBranch, type PlanEntry } from "./model.ts";

export const ARCHIVE_NOTES_DIR = "40-archive/notes";

export type EntryStatus = "applied" | "already" | "kept" | "held" | "blocked" | "failed";
export interface EntryResult {
  slug: string;
  action: PlanEntry["action"];
  status: EntryStatus;
  reason: string;
}

const itemOf = (e: PlanEntry): string => `migrate:${e.slug}`;

/** The research a rewrite may do is exactly the questions the plan showed the operator. */
export function approvedResearch(port: ResearchPort, questions: readonly string[]): ResearchPort {
  return {
    research: (req: ResearchRequest) => port.research({
      topics: req.topics.map((t, n) => ({ title: t.title, questions: n === 0 ? [...questions] : [] })),
      openQuestions: [],
    }),
  };
}

const dirOf = (rel: string): string => path.posix.dirname(rel);
/** Branch folders (`30-resources/a`, `30-resources/a/b`) from the top down to a note's own folder. */
function branchDirs(rel: string): string[] {
  const parts = dirOf(rel).split("/").slice(1);
  return parts.map((_, n) => `${RESOURCES_DIR}/${parts.slice(0, n + 1).join("/")}`);
}

const hubPath = (dir: string): string => `${dir}/${path.posix.basename(dir)}.md`;

function customizeHub(text: string, def: PlanBranch | undefined): string {
  if (!def) return text;
  const s = splitFrontmatter(text);
  if (s.yaml === null) return text;
  let yaml = setFrontmatterKey(s.yaml, "description", def.description);
  yaml = setFrontmatterKey(yaml, "scope", def.scope);
  const body = s.body.replace(/^_Operator: say what this branch covers[^\n]*_$/m, () => def.scope);
  return `---\n${yaml}---\n${body}`;
}

/**
 * Hub operations for one entry: the hubs of every folder a removed or added note touches are
 * regenerated (`know hubs` rules), and a missing hub is created from the plan's branch.
 */
export function hubOps(root: string, removed: readonly string[], added: readonly PlannedNote[], branches: readonly PlanBranch[], today: string): PlanOp[] {
  const index = readIndex(root);
  const addedNotes = added.map((n) => noteFromText(n.rel, n.text, "resource", n.rel.split("/").slice(1, -1)));
  const touched = new Set([...removed, ...added.map((n) => n.rel)].flatMap(branchDirs));
  const onDisk = (rel: string): string | null => {
    try { return readFileSync(path.join(root, rel), "utf8"); } catch { return null; }
  };
  const folders = [...index.folders];
  const known = new Set(folders.map((f) => f.path));
  const fresh = new Map<string, string>();
  for (const d of touched) {
    if (!known.has(d)) { known.add(d); folders.push({ path: d, depth: d.split("/").length - 1 }); }
    if (onDisk(hubPath(d)) === null) fresh.set(hubPath(d), customizeHub(scaffold(path.posix.basename(d), today), branches.find((b) => `${RESOURCES_DIR}/${b.path}` === d)));
  }
  const hubNotes = [...fresh].map(([p, t]) => noteFromText(p, t, "resource", p.split("/").slice(1, -1)));
  const idx: KnowIndex = { notes: [...index.notes.filter((n) => !removed.includes(n.path)), ...addedNotes, ...hubNotes], folders };
  const ops: PlanOp[] = [];
  for (const w of planHubs(idx, (rel) => onDisk(rel) ?? fresh.get(rel) ?? null, today)) {
    if (!touched.has(dirOf(w.path)) || w.action === "skipped") continue;
    const isNew = fresh.has(w.path);
    const text = w.text ?? (isNew ? fresh.get(w.path) : undefined);
    if (text === undefined) continue;
    ops.push({ op: isNew ? "create" : "modify", path: w.path, content: text });
  }
  // Parents before children, so a hub is created after the folder above it was.
  return ops.sort((a, b) => (("path" in a ? a.path : "") < ("path" in b ? b.path : "") ? -1 : 1));
}

/** Check that every journaled operation left the file the journal says it should (for a path written twice, its last write). */
async function verifyOps(root: string, ops: readonly JournalOp[]): Promise<string[]> {
  const problems: string[] = [];
  const last = new Map<string, number>();
  ops.forEach((o, i) => { if (o.op !== "move") last.set(o.path, i); });
  for (const [i, o] of ops.entries()) {
    if (o.op !== "move" && last.get(o.path) !== i) continue;
    if (o.op === "create" && (await sha256File(path.join(root, o.path))) !== o.sha) problems.push(`${o.path} isn't what was planned`);
    else if (o.op === "modify" && (await sha256File(path.join(root, o.path))) !== o.postSha) problems.push(`${o.path} isn't what was planned`);
    else if (o.op === "move" && ((await sha256File(path.join(root, o.dst))) !== o.sha || existsSync(path.join(root, o.src)))) problems.push(`${o.src} didn't move to ${o.dst}`);
  }
  return problems;
}

export interface EntryEnv {
  ctx: ItemContext;
  plan: MigrationPlan;
  /** Which entries of this run have been applied, for the summary. */
  log: (msg: string) => void;
}

const today = (ctx: ItemContext): string => ctx.runDate;

function readNote(root: string, rel: string): KnowNote {
  return noteFromText(rel, readFileSync(path.join(root, rel), "utf8"), "resource", rel.split("/").slice(1, -1));
}

/** One archived-note path nothing else uses: `40-archive/notes/<slug>-<date>[-N].md`. */
function archiveFor(ctx: ItemContext, slug: string): { rel: string; stem: string } {
  const stem = ctx.vault.uniqueStem(`${slug}-${today(ctx)}`);
  return { rel: `${ARCHIVE_NOTES_DIR}/${stem}.md`, stem };
}

interface Built {
  ops: PlanOp[];
  /** Notes written, for the ledger and the per-entry check. */
  written: string[];
  /** Where the old note ended up: its bytes must match the plan's hash. */
  archived: string;
  extra?: Partial<ItemRecord>;
  targets?: string[];
  /** Paths that leave the vault index when the entry commits. */
  gone?: string[];
  /** A move's new path: it replaces the old one in the index. */
  kept?: string;
}

type Outcome =
  | { kind: "ops"; built: Built; undo: () => void }
  | { kind: "held"; details: AskDetails; extra: Partial<ItemRecord> }
  | { kind: "stop"; status: "blocked" | "failed"; reason: string; extra?: Partial<ItemRecord> };

const blocked = (reason: string): Outcome => ({ kind: "stop", status: "blocked", reason });

/** move: the note keeps its bytes and its name; only its folder changes. */
function planMove(env: EntryEnv, e: PlanEntry): Outcome {
  const { ctx, plan } = env;
  if (e.to === undefined) return blocked("a move needs `to`");
  const dst = `${RESOURCES_DIR}/${e.to}/${e.slug}.md`;
  if (existsSync(path.join(ctx.root, dst))) return blocked(`${dst} already exists`);
  const note = readNote(ctx.root, e.path);
  const moved = { rel: dst, slug: e.slug, branch: e.to, text: note.text, targets: [], unfiled: false } satisfies PlannedNote;
  const hubs = hubOps(ctx.root, [e.path], [moved], plan.branches, today(ctx));
  return { kind: "ops", built: { ops: [{ op: "move", src: e.path, dst }, ...hubs], written: [], archived: dst, kept: dst }, undo: () => { ctx.vault.remove(dst); ctx.vault.add(e.path); } };
}

/**
 * The notes that link to `slug`, to be pointed at `to`: blocked when some exist and there's nowhere
 * to point them. The rewrite itself is `withRedirect`, applied once the entry's other ops are known.
 */
function redirectTargets(ctx: ItemContext, slug: string, selfPaths: readonly string[], to: string | undefined): { files: string[]; to: string } | { blocked: string } {
  const files = inboundFiles(ctx.root, slug, selfPaths);
  if (files.length === 0) return { files, to: to ?? "" };
  if (to === undefined) return { blocked: `${files.length === 1 ? "1 note links" : `${String(files.length)} notes link`} to [[${slug}]] (${files.slice(0, 3).join(", ")}); set \`redirect\` to a slug to point them at, or change the action` };
  if (!ctx.vault.resolves(to)) return { blocked: `[[${to}]] doesn't resolve to a note, so links can't be pointed at it` };
  return { files, to };
}

/**
 * Point every link to `slug` in `files` at `to`, on top of `ops` (#82). A file the entry already
 * writes (a hub it regenerates, an area it backlinks) has the rewrite folded into that write, so a
 * path is written once per entry; any other file gets its own modify.
 */
export function withRedirect(root: string, ops: PlanOp[], files: readonly string[], slug: string, to: string): PlanOp[] {
  const out = [...ops];
  for (const f of files) {
    const i = out.findLastIndex((o) => o.op !== "move" && o.path === f);
    const o = out[i];
    if (o !== undefined && o.op !== "move") {
      const before = o.content.toString();
      const after = retarget(before, slug, to);
      if (after !== before) out[i] = { ...o, content: after };
      continue;
    }
    const before = readFileSync(path.join(root, f), "utf8");
    const after = retarget(before, slug, to);
    if (after !== before) out.push({ op: "modify", path: f, content: after });
  }
  return out;
}

function planRetire(env: EntryEnv, e: PlanEntry): Outcome {
  const { ctx, plan } = env;
  const links = redirectTargets(ctx, e.slug, [e.path], e.redirect);
  if ("blocked" in links) return blocked(links.blocked);
  const arch = archiveFor(ctx, e.slug);
  ctx.vault.add(arch.rel);
  const ops = withRedirect(ctx.root, [{ op: "move", src: e.path, dst: arch.rel }, ...hubOps(ctx.root, [e.path], [], plan.branches, today(ctx))], links.files, e.slug, links.to);
  return {
    kind: "ops",
    built: { ops, written: [], archived: arch.rel },
    undo: () => { ctx.vault.remove(arch.rel); },
  };
}

async function planCompose(env: EntryEnv, e: PlanEntry, research: ResearchPort): Promise<Outcome> {
  const { ctx, plan } = env;
  const note = readNote(ctx.root, e.path);
  const reserved: string[] = [];
  const reserve = (rel: string): void => { ctx.vault.add(rel); reserved.push(rel); };

  // The notes that leave 30-resources/, each with the archive name it gets. A merge retires two.
  let ownerNote = note;
  const sources: Source[] = [];
  let redirect: { files: string[]; slug: string; to: string } | null = null;
  if (e.action === "merge") {
    const owner = e.merge_into ?? "";
    const ownerPath = ctx.vault.stemPaths(owner).find((p) => p.startsWith(`${RESOURCES_DIR}/`));
    if (!ownerPath) return blocked(`merge target [[${owner}]] isn't a resource note`);
    ownerNote = readNote(ctx.root, ownerPath);
    if (ownerNote.fm?.["type"] === "feedback") return blocked(`[[${owner}]] is an operator correction; it is never rewritten`);
    const links = redirectTargets(ctx, e.slug, [e.path, ownerPath], owner);
    if ("blocked" in links) return blocked(links.blocked);
    redirect = { files: links.files, slug: e.slug, to: links.to };
    sources.push({ url: e.slug, text: note.text });
  }
  const removed = e.action === "merge" ? [ownerNote.path, e.path] : [e.path];
  const archives = new Map<string, { rel: string; stem: string }>();
  for (const r of removed) {
    const a = archiveFor(ctx, path.posix.basename(r, ".md"));
    archives.set(r, a);
    reserve(a.rel);
  }
  const undoReserved = (): void => { for (const r of reserved) ctx.vault.remove(r); };

  // The source the pipeline reads: the archived capture for a rebuild, otherwise the note it is rewriting.
  let itemName: string;
  let itemText: string;
  let archivedRel: string;
  let archivedLinkTarget: string;
  if (e.action !== "merge" && e.capture !== undefined) {
    const capAbs = path.join(ctx.root, e.capture);
    if (!existsSync(capAbs)) { undoReserved(); return blocked(`the archived capture ${e.capture} isn't there`); }
    itemName = path.posix.basename(e.capture);
    itemText = readFileSync(capAbs, "utf8");
    archivedRel = e.capture;
    archivedLinkTarget = /\.md$/i.test(itemName) ? itemName.slice(0, -3) : itemName;
    if (isThin(itemText)) {
      const fetched = await fetchSources(extractUrls(itemText), ctx.env);
      if (fetched.failures.length > 0) { undoReserved(); return { kind: "stop", status: "failed", reason: `couldn't fetch the capture's pages (${String(fetched.failures.length)} failed); try again later` }; }
      sources.push(...fetched.sources);
    }
  } else {
    const a = archives.get(ownerNote.path);
    itemName = `${ownerNote.slug}.md`;
    itemText = ownerNote.text;
    archivedRel = a?.rel ?? "";
    archivedLinkTarget = a?.stem ?? "";
  }

  // Free the old names in the index while the pipeline runs; undo puts them back.
  for (const r of removed) ctx.vault.remove(r);
  const undo = (): void => { undoReserved(); for (const r of removed) ctx.vault.add(r); };
  const keepSlug = ownerNote.slug;
  const folder = (e.action === "merge" ? undefined : e.to) ?? dirOf(ownerNote.path).replace(new RegExp(`^${RESOURCES_DIR}/?`), "");
  let composed: Composed;
  try {
    composed = await composeNotes({
      root: ctx.root, runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research,
      vaultAccess: ctx.targets.vaultAccess(), itemName, itemStem: itemStem(itemName), itemText, sources, targets: ctx.targets.targets(),
      fixedTargets: [], archivedRel, archivedLinkTarget, urls: extractUrls(itemText), log: ctx.log,
      migrate: { branch: folder, reuseSlug: keepSlug, removed },
    });
  } catch (err) {
    undo();
    throw err;
  }
  const fail = (reason: string): Outcome => { undo(); return { kind: "stop", status: "failed", reason }; };
  if (composed.kind === "hold") { undo(); return { kind: "held", details: composed.details, extra: composed.extra }; }
  if (composed.kind !== "ready") { undo(); return { kind: "stop", status: "failed", reason: composed.error, extra: composed.extra }; }
  const notes = composed.notes;
  if (notes.length === 0) return fail("the pipeline wrote no note");
  if (e.action === "split" && notes.length < 2) return fail("the pipeline found one topic, not several; keep the note or change the action");
  if (notes[0]?.slug !== keepSlug) return fail(`the pipeline didn't keep the name [[${keepSlug}]], so links to it would break`);

  // A note that is replaced where it stands is archived by copy and then modified, so the journal can roll it back;
  // one that leaves its path is moved to the archive first.
  const inPlace = new Set(notes.map((n) => n.rel).filter((rel) => removed.includes(rel)));
  const ops: PlanOp[] = removed.map((r): PlanOp => (inPlace.has(r)
    ? { op: "create", path: archives.get(r)?.rel ?? "", content: readFileSync(path.join(ctx.root, r)) }
    : { op: "move", src: r, dst: archives.get(r)?.rel ?? "" }));
  for (const n of notes) ops.push(inPlace.has(n.rel) ? { op: "modify", path: n.rel, content: n.text } : { op: "create", path: n.rel, content: n.text });
  ops.push(...hubOps(ctx.root, removed, notes, plan.branches, today(ctx)));
  const chosen = new Map<string, string[]>();
  for (const n of notes) for (const slug of n.targets) {
    const t = ctx.targets.bySlug(slug);
    if (t) chosen.set(t.relPath, [...(chosen.get(t.relPath) ?? []), n.slug]);
  }
  for (const [relPath, slugs] of chosen) {
    const before = readFileSync(path.join(ctx.root, relPath), "utf8");
    let after = before;
    for (const slug of slugs) after = addBacklink(after, slug).content;
    if (after !== before) ops.push({ op: "modify", path: relPath, content: after });
  }
  // Before the asks and the archive moves below, so a linking file that is moved later is rewritten first.
  if (redirect !== null) ops.splice(0, ops.length, ...withRedirect(ctx.root, ops, redirect.files, redirect.slug, redirect.to));
  for (const a of composed.asks) {
    const stem = ctx.vault.uniqueStem(`${ctx.runDate}-ask-${a.kind}-${a.note}`);
    const rel = `${INBOX_DIR}/${stem}.md`;
    reserve(rel);
    ops.push({ op: "create", path: rel, content: renderSideAsk({ stem, date: ctx.runDate, ask: a }) });
  }
  // The entry's earlier hold asks are resolved now: they move to the archive, as a held capture's do.
  const resolved = existsSync(path.join(ctx.root, INBOX_DIR))
    ? readdirSync(path.join(ctx.root, INBOX_DIR)).filter((f) => f.endsWith(`-migrate-${e.slug}.md`)).map((f) => `${INBOX_DIR}/${f}`)
    : [];
  for (const src of resolved) {
    const dst = `${ARCHIVE_CAPTURE_DIR}/${ctx.vault.uniqueStem(path.posix.basename(src, ".md"), [src])}.md`;
    reserve(dst);
    ops.push({ op: "move", src, dst });
  }
  for (const n of notes) reserve(n.rel);
  return {
    kind: "ops",
    built: { ops, written: notes.map((n) => n.rel), archived: archives.get(e.path)?.rel ?? "", extra: composed.extra, targets: [...chosen.keys()], gone: [...removed.filter((r) => !inPlace.has(r)), ...resolved] },
    undo,
  };
}

/** A new branch's hub is named for its folder; another note with that name would make `[[name]]` ambiguous. */
function branchClash(ctx: ItemContext, e: PlanEntry): string | null {
  if (e.to === undefined) return null;
  const parts = e.to.split("/");
  for (let k = 1; k <= parts.length; k++) {
    const dir = `${RESOURCES_DIR}/${parts.slice(0, k).join("/")}`;
    const name = parts[k - 1] ?? "";
    if (existsSync(path.join(ctx.root, hubPath(dir)))) continue;
    const other = ctx.vault.stemPaths(name)[0];
    if (other !== undefined) return `the branch "${parts.slice(0, k).join("/")}" would have a hub named [[${name}]], which ${other} already is; rename the branch in the plan`;
  }
  return null;
}

/**
 * Apply one entry. Never throws for an entry's own trouble: the result says what happened.
 * ProviderUnavailable and RunAbort propagate, they stop the run.
 */
export async function applyEntry(env: EntryEnv, e: PlanEntry): Promise<EntryResult> {
  const { ctx } = env;
  const done = (status: EntryStatus, reason: string): EntryResult => ({ slug: e.slug, action: e.action, status, reason });
  if (e.action === "keep") return done("kept", e.why);
  // Done only if an earlier run applied this same action to these bytes (#81): a move leaves a
  // note's bytes as they were, so a later rebuild or rewrite of that note is still to do.
  if (ctx.ledger.itemRecords(itemOf(e)).some((r) => r.outcome === "ingested" && r.sha256 === e.sha256 && (r.migrated === undefined || r.migrated === e.action))) return done("already", "applied by an earlier run");
  const abs = path.join(ctx.root, e.path);
  const sha = await sha256File(abs);
  if (sha === null) return done("blocked", `${e.path} is gone and no earlier run applied it; run \`plan\` again`);
  if (sha !== e.sha256) return done("blocked", `${e.path} changed after the plan was made; run \`plan\` again`);
  const note = readNote(ctx.root, e.path);
  if (note.fm?.["type"] === "feedback" && MODEL_ACTIONS.includes(e.action)) return done("blocked", "an operator correction (type: feedback) is never rewritten by a model; use move or keep");
  if (note.fm?.["type"] === "hub") return done("blocked", "a hub is generated by `know hubs`, not migrated");

  const clash = branchClash(ctx, e);
  if (clash !== null) return done("blocked", clash);
  const before = unresolvedLinks(ctx.root);
  let outcome: Outcome;
  switch (e.action) {
    case "move": outcome = planMove(env, e); break;
    case "retire": outcome = planRetire(env, e); break;
    default: {
      const base = ctx.research ?? noResearch;
      outcome = await planCompose(env, e, e.questions !== undefined ? approvedResearch(base, e.questions) : base);
    }
  }
  if (outcome.kind === "held") return holdEntry(env, e, outcome.details, outcome.extra);
  if (outcome.kind === "stop") {
    // A failure after model calls still records what they cost.
    const rec: ItemRecord = { event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "failed", reason: outcome.reason, migrated: e.action, ...outcome.extra };
    await ctx.ledger.append(rec);
    return done(outcome.status, outcome.reason);
  }
  const { built, undo } = outcome;
  const record: ItemRecord = {
    event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "ingested", reason: `migrated: ${e.action}`, migrated: e.action,
    resources: built.written, archived: built.archived, ...(built.targets ? { targets: built.targets } : {}), ...built.extra,
  };
  const res = await transact(
    ctx, { name: itemOf(e), sha: e.sha256 }, built.ops, record,
    async (txn) => {
      const problems = await verifyOps(ctx.root, txn.journal.ops);
      const now = unresolvedLinks(ctx.root);
      for (const k of now) if (!before.has(k)) problems.push(`a link that resolved no longer does: [[${k.split("\0")[1] ?? ""}]] in ${k.split("\0")[0] ?? ""}`);
      if (built.written.length > 0) {
        const index = readIndex(ctx.root);
        const vault = VaultIndex.build(ctx.root);
        for (const f of checkIndex(index, { resolves: (t) => vault.resolves(t) })) {
          if (built.written.includes(f.path) && !["overlap", "unfiled", "crowded"].includes(f.code)) problems.push(`standard (${f.code}): ${f.message}`);
        }
      }
      return problems;
    },
    async () => (await sha256File(path.join(ctx.root, built.archived))) === e.sha256,
  );
  if (!res.ok) {
    undo();
    await ctx.ledger.append({ event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "failed", reason: res.reason, migrated: e.action });
    return done("failed", res.reason);
  }
  // The in-memory index follows the disk: the old note is gone from its path, the new ones are in.
  for (const g of built.gone ?? [e.path]) ctx.vault.remove(g);
  if (built.kept) ctx.vault.add(built.kept);
  ctx.log(`${e.action} ${e.slug}: ${built.written.length > 0 ? built.written.join(", ") : built.archived}`);
  return done("applied", built.written.length > 0 ? `wrote ${built.written.join(", ")}` : "done");
}

/**
 * A held entry (#66): the note stays as it is, and the operator gets the same ask a held capture
 * gets, with the findings and the last drafts, in one journaled write. A rerun on the same day
 * rewrites that ask instead of adding another. The ledger record carries the findings.
 */
async function holdEntry(env: EntryEnv, e: PlanEntry, details: AskDetails, extra: Partial<ItemRecord>): Promise<EntryResult> {
  const { ctx } = env;
  const stem = `${ctx.runDate}-migrate-${e.slug}`;
  const rel = `${INBOX_DIR}/${stem}.md`;
  const abs = path.join(ctx.root, rel);
  const exists = existsSync(abs);
  const created = exists ? (/^created: (\S+)$/m.exec(readFileSync(abs, "utf8"))?.[1] ?? ctx.runDate) : ctx.runDate;
  const content = renderAsk({ stem, created, updated: ctx.runDate, item: path.posix.basename(e.path), sha: e.sha256, details });
  if (!exists) ctx.vault.add(rel);
  const record: ItemRecord = {
    event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "held", reason: details.reason, migrated: e.action, ask: rel,
    ...extra, ...(details.findings ? { findings: details.findings } : {}),
  };
  const res = await transact(
    ctx, { name: itemOf(e), sha: e.sha256 }, [exists ? { op: "modify", path: rel, content } : { op: "create", path: rel, content }], record,
    (txn) => verifyOps(ctx.root, txn.journal.ops),
    async () => (await sha256File(path.join(ctx.root, e.path))) === e.sha256,
  );
  const reason = `held (${details.reason}): see ${rel}`;
  if (!res.ok) {
    if (!exists) ctx.vault.remove(rel);
    await ctx.ledger.append({ event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "failed", reason: res.reason, migrated: e.action });
    return { slug: e.slug, action: e.action, status: "failed", reason: res.reason };
  }
  ctx.log(`${e.action} ${e.slug}: ${reason}`);
  return { slug: e.slug, action: e.action, status: "held", reason };
}

export { ProviderUnavailable, RunAbort };
