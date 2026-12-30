// One capture through the pipeline (DES-002): classify, fetch if thin, fixed targets,
// agent step, then a draft that waits for review. Landing an approved draft plans the
// whole change, applies it, re-hashes, checks, and commits or rolls back. Only the agent
// step is model-driven, and it is composeNotes in src/notes.
import path from "node:path";
import {
  addBacklink, ARCHIVE_CAPTURE_DIR, archiveBase, checkHold, checkIngest, composeNotes, extractUrls, INBOX_DIR, isThin, itemStem, keptUrls, noteFromText,
  parseWikilinks, planAsk, planHubs, planResolvedAsks, readOrNull, renderSideAsk, setFrontmatterKey, sha256, splitFrontmatter, transact, type AskDetails,
  type ItemRecord, type OpenAsk, type PlannedNote, type PlanOp, type SourcesResult, type Target, type TargetIndex, type VaultIndex,
} from "../../notes/index.ts";
import { newDraft, outOfDate, type Draft, type Ready } from "./draft.ts";
import type { CaptureItem } from "./item.ts";
import type { CaptureContext } from "./ports.ts";

export const STRIKES_FOR_ASK = 3;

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

function base(ctx: CaptureContext, item: CaptureItem): Pick<ItemRecord, "event" | "run" | "item" | "sha256"> {
  return { event: "item", run: ctx.run, item: item.name, sha256: item.sha };
}

/** Wikilinks in the item that resolve to indexed targets (REQ-019). */
export function fixedTargets(text: string, vault: VaultIndex, index: TargetIndex): Target[] {
  const out: Target[] = [];
  for (const l of parseWikilinks(splitFrontmatter(text).body)) {
    const m = vault.matches(l.target);
    if (m.length !== 1) continue;
    const t = index.targets().find((x) => x.relPath === m[0]);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function refreshAsks(ctx: CaptureContext, removed: readonly string[], added?: OpenAsk): void {
  ctx.asks = ctx.asks.filter((a) => !removed.includes(a.rel) && a.rel !== added?.rel);
  if (added) ctx.asks.push(added);
}

/** Raise (or rewrite) the one ask for an item, in its own small transaction (DES-005). */
export async function holdItem(ctx: CaptureContext, item: CaptureItem, details: AskDetails, extra: Partial<ItemRecord> = {}): Promise<ItemOutcome> {
  const { op, rel } = planAsk({ item: item.name, sha: item.sha, runDate: ctx.runDate, details, asks: ctx.asks, ledger: ctx.ledger, vault: ctx.vault });
  const record: ItemRecord = { ...base(ctx, item), outcome: "held", reason: details.reason, ask: rel, ...(details.findings ? { findings: details.findings } : {}), ...extra };
  const created = op.op === "create";
  if (created) ctx.vault.add(rel);
  const res = await transact(
    ctx, item, [op], record,
    (txn) => checkHold({ kind: "hold", files: ctx.files, itemRel: item.rel, itemName: item.name, itemSha: item.sha, askRel: rel, ops: txn.journal.ops, allowed: new Set([rel]) }),
    async () => (await ctx.items.sha(item)) === item.sha,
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

async function fail(ctx: CaptureContext, item: CaptureItem, reason: string, strike: boolean, extra: Partial<ItemRecord> = {}): Promise<ItemOutcome> {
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
function hubOps(ctx: CaptureContext, notes: readonly PlannedNote[]): PlanOp[] {
  const index = ctx.files.notes();
  const added = notes.map((n) => noteFromText(n.rel, n.text, "resource", n.branch ? n.branch.split("/") : []));
  const touched = new Set(notes.filter((n) => n.branch !== "").map((n) => path.posix.dirname(n.rel)));
  return planHubs({ notes: [...index.notes, ...added], folders: index.folders }, (rel) => readOrNull(ctx.files, rel), ctx.runDate)
    .filter((w) => w.action === "updated" && w.text !== undefined && touched.has(path.posix.dirname(w.path)))
    .map((w): PlanOp => ({ op: "modify", path: w.path, content: w.text ?? "" }));
}

async function ingest(ctx: CaptureContext, item: CaptureItem, composed: Ready, archivedRel: string, archivedLinkTarget: string, undo: () => void, noteDate = ctx.runDate): Promise<ItemOutcome> {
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
    let content = ctx.files.read(t.relPath);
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
      kind: "ingest", files: ctx.files, runDate: noteDate, vault: ctx.vault, itemRel: item.rel, itemName: item.name, itemSha: item.sha,
      archivedRel, archivedLinkTarget, urls: composed.urls, notes: notes.map((n) => ({ rel: n.rel, slug: n.slug, unfiled: n.unfiled, targets: n.targets, ...(n.urls ? { urls: n.urls } : {}) })),
      links,
      folds: folds.map((f) => ({ rel: f.rel, archiveRel: f.archiveRel, original: f.original, text: f.text, archiveText: f.archiveText, ...(f.moved ? { moved: f.moved } : {}) })),
      hubs: hubs.flatMap((o) => (o.op === "modify" ? [o.path] : [])), askRels, backlinks, pre: txn.pre, ops: txn.journal.ops, allowed,
    }),
    async () => (await ctx.items.sha({ ...item, rel: archivedRel })) === item.sha,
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
export async function processItem(ctx: CaptureContext, item: CaptureItem): Promise<ItemOutcome> {
  const c = item.classification;
  if (c.kind === "unsupported") return holdItem(ctx, item, { reason: "unsupported", detail: c.detail });
  if (c.kind === "empty") return holdItem(ctx, item, { reason: "empty" });
  const text = c.text;
  const urls = extractUrls(text);
  let sources: SourcesResult["sources"] = [];
  if (isThin(text)) {
    const kept = keptUrls(text);
    const fetched = await ctx.web.fetch(urls.filter((u) => !kept.includes(u)));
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
      files: ctx.files, runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research: ctx.research,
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
export async function landDraft(ctx: CaptureContext, item: CaptureItem, draft: Draft): Promise<ItemOutcome> {
  const reason = outOfDate(ctx, draft, item);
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
export async function dropItem(ctx: CaptureContext, item: CaptureItem, reason: string): Promise<ItemOutcome> {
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
  const moved = async (): Promise<boolean> => (await ctx.items.sha({ ...item, rel: dst })) === sha;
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
