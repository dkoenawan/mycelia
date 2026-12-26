// The ingester's pipeline (DES-002). Phase 5, per item: classify, fetch if
// thin, fixed targets, agent step, plan, journal and apply, re-hash, check,
// then commit or roll back. Only the agent step is model-driven.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ProviderUnavailable, type AgentProvider } from "./agent/provider.ts";
import { ARCHIVE_CAPTURE_DIR, INBOX_DIR, itemStem, planAsk, planResolvedAsks, renderSideAsk, type AskDetails, type OpenAsk } from "./asks.ts";
import { addBacklink } from "./backlinks.ts";
import { currentSha, listCapture, select, type CaptureItem } from "./capture.ts";
import { checkHold, checkIngest } from "./check.ts";
import { extractUrls, fetchSources, isThin, keptUrls, type SourcesResult } from "./fetch.ts";
import { setFrontmatterKey } from "./fold.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { noteFromText, readIndex } from "../know/adapters/disk.ts";
import { planHubs } from "../know/application/hubs.ts";
import { RollbackConflict, sha256, type Journal, type PlanOp, type Txn } from "./journal.ts";
import type { ItemRecord, Ledger } from "./ledger.ts";
import { LockHeld } from "./lock.ts";
import { composeNotes, type PlannedNote } from "./notes.ts";
import { archiveBase } from "./render.ts";
import { noResearch, type ResearchPort } from "./research.ts";
import { newDraft, outOfDate, type Draft, type DraftStore, type Ready } from "./review.ts";
import { CantStart, ingestPreflight, openIngestSession, type IngestSession } from "./session.ts";
import type { FlatTargetIndex, Target } from "./targets.ts";
import { parseWikilinks, type VaultIndex } from "./vault.ts";

export const STRIKES_FOR_ASK = 3;

export interface ItemContext {
  root: string;
  run: string;
  runDate: string;
  vault: VaultIndex;
  targets: FlatTargetIndex;
  asks: OpenAsk[];
  ledger: Ledger;
  journal: Journal;
  provider: AgentProvider;
  env: NodeJS.ProcessEnv;
  log: (msg: string) => void;
  /** Where a thin capture's questions go (#53). Defaults to none: the note is written from the source alone. */
  research?: ResearchPort;
  /**
   * Where a finished draft waits for the operator's approval (#96). Every session sets it, so
   * nothing a session processes lands unapproved. Null files straight away: only the pipeline's
   * own unit tests do that.
   */
  review: DraftStore | null;
  /** Test seam: runs after each applied operation. */
  onApplyStep?: (i: number) => Promise<void> | void;
  /** Test seam: runs after apply, before the re-hash and check. */
  afterApply?: () => Promise<void> | void;
}

export type ItemOutcome =
  | { kind: "ingested"; record: ItemRecord; resource: string; resources: string[] }
  /** Written and checked, waiting for approval. Nothing in the vault changed. */
  | { kind: "drafted"; record: ItemRecord; draft: Draft }
  /** An approval of a draft the vault has moved on from. Nothing landed; it is drafted again. */
  | { kind: "stale"; record: ItemRecord; reason: string }
  | { kind: "dropped"; record: ItemRecord }
  | { kind: "held"; record: ItemRecord; ask: string }
  | { kind: "failed"; record: ItemRecord; ask?: string }
  | { kind: "network-deferred"; item: CaptureItem; failures: SourcesResult["failures"] };

/** A fault that must stop the run (D12): exit 4, no strike. */
export class RunAbort extends Error {
  override name = "RunAbort";
}

function base(ctx: ItemContext, item: CaptureItem): Pick<ItemRecord, "event" | "run" | "item" | "sha256"> {
  return { event: "item", run: ctx.run, item: item.name, sha256: item.sha };
}

/** Wikilinks in the item that resolve to indexed targets (REQ-019). */
export function fixedTargets(text: string, vault: VaultIndex, index: FlatTargetIndex): Target[] {
  const out: Target[] = [];
  for (const l of parseWikilinks(splitFrontmatter(text).body)) {
    const m = vault.matches(l.target);
    if (m.length !== 1) continue;
    const t = index.targets().find((x) => x.relPath === m[0]);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

async function rollbackOrAbort(ctx: ItemContext, txn: Txn): Promise<void> {
  try {
    await ctx.journal.rollback(txn.journal);
  } catch (e) {
    if (e instanceof RollbackConflict) throw new RunAbort(e.message);
    throw e;
  }
}

/** Journal, apply, then commit with `record` if `check` finds nothing; otherwise roll back. */
export async function transact(
  ctx: ItemContext, item: Pick<CaptureItem, "name" | "sha">, plan: PlanOp[], record: ItemRecord,
  check: (txn: Txn) => Promise<string[]>, stillThere: () => Promise<boolean>,
): Promise<{ ok: true } | { ok: false; reason: string; strike: boolean }> {
  const txn = await ctx.journal.begin({ run: ctx.run, item: item.name, itemSha: item.sha }, plan);
  try {
    await ctx.journal.apply(txn, ctx.onApplyStep);
  } catch (e) {
    await rollbackOrAbort(ctx, txn);
    return { ok: false, reason: `apply failed: ${e instanceof Error ? e.message : String(e)}`, strike: false };
  }
  await ctx.afterApply?.();
  if (!(await stillThere())) {
    await rollbackOrAbort(ctx, txn);
    return { ok: false, reason: "changed-during-run", strike: false };
  }
  const problems = await check(txn);
  if (problems.length > 0) {
    await rollbackOrAbort(ctx, txn);
    return { ok: false, reason: problems.join("; "), strike: true };
  }
  await ctx.journal.commit(() => ctx.ledger.append(record));
  return { ok: true };
}

function refreshAsks(ctx: ItemContext, removed: readonly string[], added?: OpenAsk): void {
  ctx.asks = ctx.asks.filter((a) => !removed.includes(a.rel) && a.rel !== added?.rel);
  if (added) ctx.asks.push(added);
}

/** Raise (or rewrite) the one ask for an item, in its own small transaction (DES-005). */
export async function holdItem(ctx: ItemContext, item: CaptureItem, details: AskDetails, extra: Partial<ItemRecord> = {}): Promise<ItemOutcome> {
  const { op, rel } = planAsk({ item: item.name, sha: item.sha, runDate: ctx.runDate, details, asks: ctx.asks, ledger: ctx.ledger, vault: ctx.vault });
  const record: ItemRecord = { ...base(ctx, item), outcome: "held", reason: details.reason, ask: rel, ...(details.findings ? { findings: details.findings } : {}), ...extra };
  const created = op.op === "create";
  if (created) ctx.vault.add(rel);
  const res = await transact(
    ctx, item, [op], record,
    (txn) => checkHold({ kind: "hold", root: ctx.root, itemRel: item.rel, itemName: item.name, itemSha: item.sha, askRel: rel, ops: txn.journal.ops, allowed: new Set([rel]) }),
    async () => (await currentSha(ctx.root, item)) === item.sha,
  );
  if (!res.ok) {
    if (created) ctx.vault.remove(rel);
    const failed: ItemRecord = { ...base(ctx, item), outcome: "failed", reason: res.reason, ...(res.strike ? { strike: true } : {}), ...extra };
    await ctx.ledger.append(failed);
    return { kind: "failed", record: failed };
  }
  refreshAsks(ctx, [], { rel, item: item.name, sha: item.sha, reason: details.reason, created: ctx.runDate });
  ctx.log(`held ${item.name}: ${details.reason} (${rel})`);
  return { kind: "held", record, ask: rel };
}

async function fail(ctx: ItemContext, item: CaptureItem, reason: string, strike: boolean, extra: Partial<ItemRecord> = {}): Promise<ItemOutcome> {
  const record: ItemRecord = { ...base(ctx, item), outcome: "failed", reason, ...(strike ? { strike: true } : {}), ...extra };
  await ctx.ledger.append(record);
  ctx.log(`failed ${item.name}: ${reason}`);
  if (strike && ctx.ledger.strikes(item.name) >= STRIKES_FOR_ASK) {
    const held = await holdItem(ctx, item, { reason: "check-failed", lastFailure: reason });
    if (held.kind === "held") return { kind: "failed", record, ask: held.ask };
  }
  return { kind: "failed", record };
}

/** Create-op paths of the hubs the new notes belong to, rewritten between their markers (`know hubs`, same transaction). */
function hubOps(ctx: ItemContext, notes: readonly PlannedNote[]): PlanOp[] {
  const index = readIndex(ctx.root);
  const added = notes.map((n) => noteFromText(n.rel, n.text, "resource", n.branch ? n.branch.split("/") : []));
  const touched = new Set(notes.filter((n) => n.branch !== "").map((n) => path.posix.dirname(n.rel)));
  const read = (rel: string): string | null => {
    try { return readFileSync(path.join(ctx.root, rel), "utf8"); } catch { return null; }
  };
  return planHubs({ notes: [...index.notes, ...added], folders: index.folders }, read, ctx.runDate)
    .filter((w) => w.action === "updated" && w.text !== undefined && touched.has(path.posix.dirname(w.path)))
    .map((w): PlanOp => ({ op: "modify", path: w.path, content: w.text ?? "" }));
}

async function ingest(ctx: ItemContext, item: CaptureItem, composed: Ready, archivedRel: string, archivedLinkTarget: string, undo: () => void, noteDate = ctx.runDate): Promise<ItemOutcome> {
  const { notes, folds, links } = composed;
  const added: string[] = [];
  const reg = (rel: string): void => { ctx.vault.add(rel); added.push(rel); };
  const plan: PlanOp[] = notes.map((n) => ({ op: "create", path: n.rel, content: n.text }));
  const hubs = hubOps(ctx, notes);
  plan.push(...hubs);
  // Folds: the owner is rewritten (additively) and its earlier version kept in 40-archive/, in the same transaction.
  for (const f of folds) {
    reg(f.archiveRel);
    plan.push({ op: "create", path: f.archiveRel, content: f.archiveText }, { op: "modify", path: f.rel, content: f.text });
  }
  // Links to a principle's explanation in notes this capture doesn't otherwise touch (#73).
  for (const l of links) plan.push({ op: "modify", path: l.rel, content: l.text });
  // Side asks: raised in the same transaction, so a capture's notes and asks land or roll back together.
  const askRels: string[] = [];
  for (const a of composed.asks) {
    const stem = ctx.vault.uniqueStem(`${ctx.runDate}-ask-${a.kind}-${a.note}`);
    const rel = `${INBOX_DIR}/${stem}.md`;
    reg(rel);
    askRels.push(rel);
    plan.push({ op: "create", path: rel, content: renderSideAsk({ stem, date: ctx.runDate, ask: a }) });
  }
  // Areas and projects get one back-link per note that names them.
  const chosen = new Map<string, Target>();
  for (const n of notes) for (const slug of n.targets) {
    const t = ctx.targets.bySlug(slug);
    if (t) chosen.set(t.relPath, t);
  }
  const backlinks: { relPath: string; slugs: string[] }[] = [];
  for (const t of chosen.values()) {
    let content = await readFile(path.join(ctx.root, t.relPath), "utf8");
    const pre = content;
    const slugs = notes.filter((n) => n.targets.includes(t.slug)).map((n) => n.slug);
    for (const slug of slugs) content = addBacklink(content, slug).content;
    if (content !== pre) plan.push({ op: "modify", path: t.relPath, content });
    backlinks.push({ relPath: t.relPath, slugs });
  }
  const resolved = planResolvedAsks(item.name, ctx.asks, ctx.ledger, ctx.vault);
  plan.push(...resolved.ops);
  plan.push({ op: "move", src: item.rel, dst: archivedRel });
  const allowed = new Set([
    ...notes.map((n) => n.rel), ...folds.flatMap((f) => [f.rel, f.archiveRel]), ...hubs.flatMap((o) => (o.op === "modify" ? [o.path] : [])), ...links.map((l) => l.rel), ...askRels, item.rel, archivedRel, ...chosen.keys(),
    ...resolved.ops.flatMap((o) => (o.op === "move" ? [o.src, o.dst] : [])),
  ]);
  const askSrcs = resolved.ops.flatMap((o) => (o.op === "move" ? [o.src] : []));
  const rels = notes.map((n) => n.rel);
  const record: ItemRecord = {
    ...base(ctx, item), outcome: "ingested", ...(rels[0] ? { resource: rels[0] } : {}), resources: rels, targets: [...chosen.keys()], archived: archivedRel,
    ...(folds.length > 0 ? { folds: folds.map((f) => f.rel), foldArchives: folds.map((f) => f.archiveRel) } : {}),
    ...(links.length > 0 ? { linked: links.map((l) => l.rel) } : {}),
    ...(askRels.length > 0 ? { asksRaised: askRels } : {}), ...(resolved.dsts.length > 0 ? { asksArchived: resolved.dsts } : {}), ...composed.extra,
  };
  const res = await transact(
    ctx, item, plan, record,
    (txn) => checkIngest({
      kind: "ingest", root: ctx.root, runDate: noteDate, vault: ctx.vault, itemRel: item.rel, itemName: item.name, itemSha: item.sha,
      archivedRel, archivedLinkTarget, urls: composed.urls, notes: notes.map((n) => ({ rel: n.rel, slug: n.slug, unfiled: n.unfiled, targets: n.targets, ...(n.urls ? { urls: n.urls } : {}) })),
      links,
      folds: folds.map((f) => ({ rel: f.rel, archiveRel: f.archiveRel, original: f.original, text: f.text, archiveText: f.archiveText, ...(f.moved ? { moved: f.moved } : {}) })),
      hubs: hubs.flatMap((o) => (o.op === "modify" ? [o.path] : [])), askRels, backlinks, pre: txn.pre, ops: txn.journal.ops, allowed,
    }),
    async () => (await currentSha(ctx.root, { ...item, rel: archivedRel })) === item.sha,
  );
  if (!res.ok) {
    // Undo the in-memory index changes too.
    for (const r of added) ctx.vault.remove(r);
    for (const n of notes) ctx.vault.remove(n.rel);
    undo();
    for (const o of resolved.ops) if (o.op === "move") { ctx.vault.remove(o.dst); ctx.vault.add(o.src); }
    return fail(ctx, item, res.reason, res.strike, composed.extra);
  }
  refreshAsks(ctx, askSrcs);
  ctx.log(`ingested ${item.name} -> ${rels.join(", ") || "(no new note)"}${folds.length > 0 ? ` and folded into ${folds.map((f) => f.rel).join(", ")}` : ""}${askRels.length > 0 ? ` and ${String(askRels.length)} ask(s)` : ""}`);
  return { kind: "ingested", record, resource: rels[0] ?? "", resources: rels };
}

/** Process one selected item. Throws ProviderUnavailable or RunAbort to stop the run. */
export async function processItem(ctx: ItemContext, item: CaptureItem): Promise<ItemOutcome> {
  const c = item.classification;
  if (c.kind === "unsupported") return holdItem(ctx, item, { reason: "unsupported", detail: c.detail });
  if (c.kind === "empty") return holdItem(ctx, item, { reason: "empty" });
  const text = c.text;
  const urls = extractUrls(text);
  let sources: SourcesResult["sources"] = [];
  if (isThin(text)) {
    const kept = keptUrls(text);
    const fetched = await fetchSources(urls.filter((u) => !kept.includes(u)), ctx.env);
    if (fetched.failures.length > 0) {
      if (fetched.failures.every((f) => f.level === "connection")) return { kind: "network-deferred", item, failures: fetched.failures };
      return holdItem(ctx, item, { reason: "fetch-failed", failures: fetched.failures });
    }
    sources = fetched.sources;
  }
  const fixed = fixedTargets(text, ctx.vault, ctx.targets);
  // Reserve the archive name first, so the notes' source links resolve to it (REQ-022).
  const ext = path.extname(item.name).slice(1);
  const stem = itemStem(item.name);
  const archiveName = ctx.vault.uniqueFileName(archiveBase(stem), ext, [item.rel]);
  const archivedRel = `${ARCHIVE_CAPTURE_DIR}/${archiveName}`;
  const archivedLinkTarget = ext.toLowerCase() === "md" ? archiveName.slice(0, -3) : archiveName;
  ctx.vault.remove(item.rel);
  ctx.vault.add(archivedRel);
  const undo = (): void => { ctx.vault.remove(archivedRel); ctx.vault.add(item.rel); };
  let composed;
  try {
    composed = await composeNotes({
      root: ctx.root, runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research: ctx.research ?? noResearch,
      vaultAccess: ctx.targets.vaultAccess(), itemName: item.name, itemStem: stem, itemText: text, sources, targets: ctx.targets.targets(),
      fixedTargets: fixed.map((t) => t.slug), archivedRel, archivedLinkTarget, urls, log: ctx.log,
    });
  } catch (e) {
    undo();
    throw e; // ProviderUnavailable and anything unexpected stop the run
  }
  if (composed.kind !== "ready") undo();
  if (composed.kind === "fail") return fail(ctx, item, composed.error, composed.strike, composed.extra);
  if (composed.kind === "hold") return holdItem(ctx, item, composed.details, composed.extra);
  if (ctx.review === null) return ingest(ctx, item, composed, archivedRel, archivedLinkTarget, undo);
  // Stop here: keep what would be written, and put the in-memory index back as it was.
  for (const n of composed.notes) ctx.vault.remove(n.rel);
  undo();
  const draft = newDraft({ item: item.name, sha: item.sha, runDate: ctx.runDate, created: ctx.run, archivedRel, archivedLinkTarget, composed });
  const record: ItemRecord = { ...base(ctx, item), outcome: "drafted", draft: draft.id, ...composed.extra };
  await ctx.review.save(draft);
  await ctx.ledger.append(record);
  ctx.log(`drafted ${item.name}: waiting for review (${draft.id})`);
  return { kind: "drafted", record, draft };
}

/** What the drafting calls cost and did is on the `drafted` record; the `ingested` one doesn't count it twice. */
function landingExtra(extra: Partial<ItemRecord>): Partial<ItemRecord> {
  const counted = new Set(["usage", "stageCalls", "research", "reads", "denied", "injectionSuspected"]);
  return Object.fromEntries(Object.entries(extra).filter(([k]) => !counted.has(k)));
}

/** Land an approved draft: re-check it against the vault, then file it with the usual journal, check and undo (#96). */
export async function landDraft(ctx: ItemContext, item: CaptureItem, draft: Draft): Promise<ItemOutcome> {
  const reason = await outOfDate(ctx, draft, item);
  if (reason !== null) {
    const record: ItemRecord = { ...base(ctx, item), outcome: "stale", reason, draft: draft.id };
    await ctx.ledger.append(record);
    await ctx.review?.remove(item.name);
    ctx.log(`not landed ${item.name}: ${reason}; it will be drafted again`);
    return { kind: "stale", record, reason };
  }
  ctx.vault.remove(item.rel);
  ctx.vault.add(draft.archivedRel);
  for (const n of draft.composed.notes) ctx.vault.add(n.rel);
  const undo = (): void => { ctx.vault.remove(draft.archivedRel); ctx.vault.add(item.rel); };
  const composed: Ready = { ...draft.composed, extra: { ...landingExtra(draft.composed.extra), draft: draft.id } };
  const out = await ingest(ctx, item, composed, draft.archivedRel, draft.archivedLinkTarget, undo, draft.runDate);
  await ctx.review?.remove(item.name);
  return out;
}

/** Move a capture the operator doesn't want to the archive, with the reason written into it (#95). */
export async function dropItem(ctx: ItemContext, item: CaptureItem, reason: string): Promise<ItemOutcome> {
  const ext = path.extname(item.name).slice(1);
  const dst = `${ARCHIVE_CAPTURE_DIR}/${ctx.vault.uniqueFileName(archiveBase(itemStem(item.name)), ext, [item.rel])}`;
  const plan: PlanOp[] = [];
  let sha = item.sha;
  if (item.classification.kind === "supported" && item.classification.ext === "md") {
    const { yaml, body } = splitFrontmatter(item.classification.text);
    const fm = setFrontmatterKey(setFrontmatterKey(yaml ?? "", "dropped", ctx.runDate), "dropped_reason", reason);
    const content = `---\n${fm.trim()}\n---\n${body}`;
    sha = sha256(content);
    plan.push({ op: "modify", path: item.rel, content });
  }
  const resolved = planResolvedAsks(item.name, ctx.asks, ctx.ledger, ctx.vault);
  plan.push(...resolved.ops, { op: "move", src: item.rel, dst });
  const record: ItemRecord = { ...base(ctx, item), outcome: "dropped", reason, archived: dst, ...(resolved.dsts.length > 0 ? { asksArchived: resolved.dsts } : {}) };
  const moved = async (): Promise<boolean> => (await currentSha(ctx.root, { ...item, rel: dst })) === sha;
  const res = await transact(ctx, item, plan, record, async () => ((await moved()) ? [] : [`${dst} isn't the dropped capture`]), moved);
  if (!res.ok) {
    for (const o of resolved.ops) if (o.op === "move") { ctx.vault.remove(o.dst); ctx.vault.add(o.src); }
    const failed: ItemRecord = { ...base(ctx, item), outcome: "failed", reason: res.reason };
    await ctx.ledger.append(failed);
    return { kind: "failed", record: failed };
  }
  ctx.vault.remove(item.rel);
  ctx.vault.add(dst);
  refreshAsks(ctx, resolved.ops.flatMap((o) => (o.op === "move" ? [o.src] : [])));
  await ctx.review?.remove(item.name);
  ctx.log(`dropped ${item.name} -> ${dst}`);
  return { kind: "dropped", record };
}

// --- The run (DES-001, DES-002) -------------------------------------------

export const EXIT = { ok: 0, itemFailed: 1, cantStart: 2, locked: 3, abort: 4 } as const;
export const START_CUTOFF_MS = 40 * 60 * 1000;
export const STATE_DIR = ".state/ingest-inbox";
export const LEDGER_REL = `${STATE_DIR}/ledger.jsonl`;

/** Paths that must be gitignored before the ingester writes anything (REQ-034). */
export const IGNORE_PROBES = [
  "00-inbox/capture/probe.md", "00-inbox/probe.md", "30-resources/probe.md", "40-archive/capture/probe.md",
  "40-archive/notes/probe.md", ".state/capture/drafts/probe.json", "20-areas/probe.md", "10-projects/probe.md", "daily/probe.md", LEDGER_REL,
];

export interface RunOptions {
  root: string;
  provider: AgentProvider;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  log?: (msg: string) => void;
  preflightOnly?: boolean;
  /** Runs before each capture and once at the end, under the run's lock: decisions made meanwhile land here (#95). */
  between?: (session: IngestSession) => Promise<void>;
  /** Install SIGINT/SIGTERM handlers that release the lock (the CLI does; tests don't). */
  signals?: boolean;
}

/** One run of the ingester: open a session, select, process each, close (#21 DES-001). Returns the exit code. */
export async function runIngest(o: RunOptions): Promise<number> {
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  if (o.preflightOnly) {
    try {
      const pre = await ingestPreflight(o.root, o.provider);
      for (const w of pre.targets.warnings) log(`WARN: ${w}`);
      log(`preflight ok: ${String(pre.targets.targets().length)} areas and projects, provider ${o.provider.name} ready`);
      return EXIT.ok;
    } catch (e) {
      if (e instanceof CantStart) {
        log(`ERROR: ${e.message}`);
        return EXIT.cantStart;
      }
      throw e;
    }
  }

  let session: IngestSession;
  try {
    session = await openIngestSession({ root: o.root, provider: o.provider, env: o.env ?? process.env, now, log, signals: o.signals ?? false });
  } catch (e) {
    if (e instanceof CantStart) {
      log(`ERROR: ${e.message}`);
      return EXIT.cantStart;
    }
    if (e instanceof LockHeld) {
      log(`ERROR: ${e.message}. Nothing was changed.`);
      return EXIT.locked;
    }
    if (e instanceof RunAbort) return EXIT.abort; // recovery hit operator edits; the session raised the ask
    throw e;
  }
  try {
    // Select (DES-004). A capture whose draft is waiting for review isn't drafted again.
    const waiting = new Set<string>();
    const items = await listCapture(o.root);
    for (const i of items) if (await session.drafts.current(i)) waiting.add(i.name);
    const sel = select(items.filter((i) => !waiting.has(i.name)), session.asks);
    session.skippedHeld = sel.skippedHeld;
    if (waiting.size > 0) log(`${String(waiting.size)} draft(s) waiting for review`);
    const guarded = async (work: () => Promise<unknown>): Promise<boolean> => {
      try {
        await work();
        return true;
      } catch (e) {
        if (e instanceof ProviderUnavailable || e instanceof RunAbort) {
          log(`ERROR: stopping the run (${e.name}): ${e.message}. No strike recorded; remaining items stay eligible.`);
          session.markAborted();
          return false;
        }
        throw e;
      }
    };
    const between = (): Promise<void> => o.between?.(session) ?? Promise.resolve();
    let going = true;
    if (sel.deferred > 0) log(`${String(sel.deferred)} eligible item(s) left for later runs (10 per run)`);
    for (const item of sel.selected) {
      if (now().getTime() - session.started.getTime() >= START_CUTOFF_MS) {
        log("40 minutes have passed; leaving the remaining items for the next run");
        break;
      }
      going = await guarded(async () => {
        await between();
        // It may have been dropped or changed since this run listed it.
        if ((await currentSha(o.root, item)) === item.sha) await session.process(item);
      });
      if (!going) break;
    }
    if (going) await guarded(between);
    return (await session.close()).exit;
  } finally {
    await session.dispose();
  }
}
