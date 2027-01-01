// `know migrate apply` (#54): one plan entry at a time, each in the ingester's lock, journal,
// check and rollback. Rebuild, rewrite, merge and split go through the #52/#53 pipeline
// (composeNotes). A parent (#116) is set by parents.ts's steps, written here. Nothing here chooses a path or writes a file except through a journaled plan.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildNames, readIndex, sha256File } from "../notes/adapters.ts";
import {
  addBacklink, ARCHIVE_CAPTURE_DIR, branchDir, checkIndex, checkTree, composeNotes, extractUrls, hubOps, INBOX_DIR, isThin, isTreeCode, itemStem, noteFromText, NoteTree, pagePath,
  parentSlug, placeNote, ProviderUnavailable, renderAsk, renderSideAsk, RESOURCES_DIR, RunAbort, transact, writeParent, type AskDetails, type Composed,
  type ItemRecord, type JournalOp, type KnowNote, type PlannedNote, type PlanOp, type ResearchPort, type ResearchRequest, type Source,
  type WriteContext,
} from "../notes/index.ts";
import { inboundFiles, pointsAt, retarget, unresolvedLinks } from "./links.ts";
import { MODEL_ACTIONS, type MigrationPlan, type PlanArea, type PlanEntry } from "./model.ts";
import { entryHash, isText, noteOf, notesFor, stepArea, stepParent, type Step } from "./parents.ts";

export const ARCHIVE_NOTES_DIR = "40-archive/notes";

export type EntryStatus = "applied" | "already" | "kept" | "held" | "blocked" | "failed";
export interface EntryResult {
  slug: string;
  action: PlanEntry["action"] | "area";
  status: EntryStatus;
  reason: string;
}

const itemOf = (e: PlanEntry): string => `migrate:${e.slug}`;
const areaItem = (a: PlanArea): string => `migrate-area:${a.slug}`;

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
  ctx: WriteContext;
  plan: MigrationPlan;
  /** Which entries of this run have been applied, for the summary. */
  log: (msg: string) => void;
}

const today = (ctx: WriteContext): string => ctx.runDate;

function readNote(root: string, rel: string): KnowNote {
  return noteFromText(rel, readFileSync(path.join(root, rel), "utf8"), "resource", rel.split("/").slice(1, -1));
}

/** One archived-note path nothing else uses: `40-archive/notes/<slug>-<date>[-N].md`. */
function archiveFor(ctx: WriteContext, slug: string): { rel: string; stem: string } {
  const stem = ctx.vault.uniqueStem(`${slug}-${today(ctx)}`);
  return { rel: `${ARCHIVE_NOTES_DIR}/${stem}.md`, stem };
}

interface Built {
  ops: PlanOp[];
  /** Notes written, for the ledger and the per-entry check. */
  written: string[];
  /** Where the old note ended up: its bytes must match the plan's hash, or `archivedSha` when that hash isn't of the whole file. */
  archived: string;
  archivedSha?: string;
  extra?: Partial<ItemRecord>;
  targets?: string[];
  /** Paths that leave the vault index when the entry commits. */
  gone?: string[];
  /** New paths of notes that moved: they replace the old ones in the index. */
  kept?: string[];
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
  const hubs = hubOps(ctx.files, { added: [moved], removed: [e.path], reach: "tree", branches: plan.branches }, today(ctx));
  return { kind: "ops", built: { ops: [{ op: "move", src: e.path, dst }, ...hubs], written: [], archived: dst, gone: [e.path], kept: [dst] }, undo: () => { ctx.vault.remove(dst); ctx.vault.add(e.path); } };
}

/** The files that point at a note that is about to go, and how each reads once they point elsewhere. */
interface Inbound { files: string[]; change: (text: string) => string }

/**
 * Links to `slug` go to `to`, and the notes inside it get the parent `childrenTo`. Blocked when there are
 * some and nowhere to point them. The rewrite itself is `withInbound`, applied once the entry's other ops are known.
 */
function inboundTo(ctx: WriteContext, slug: string, selfPaths: readonly string[], to: string | undefined, childrenTo: string | undefined): Inbound | { blocked: string } {
  const files = inboundFiles(ctx.root, slug, selfPaths);
  const how = files.map((f) => ({ f, ...pointsAt(readFileSync(path.join(ctx.root, f), "utf8"), slug) }));
  const linked = how.filter((x) => x.linked).map((x) => x.f);
  const children = how.filter((x) => x.child).map((x) => x.f);
  if (linked.length > 0 && to === undefined) return { blocked: `${linked.length === 1 ? "1 note links" : `${String(linked.length)} notes link`} to [[${slug}]] (${linked.slice(0, 3).join(", ")}); set \`redirect\` to a slug to point them at, or change the action` };
  if (children.length > 0 && childrenTo === undefined) return { blocked: `${children.length === 1 ? "1 note sits" : `${String(children.length)} notes sit`} inside [[${slug}]] (${children.slice(0, 3).join(", ")}), and it has no parent to give them; set \`parent\` to the note they go to` };
  for (const target of [...(linked.length > 0 ? [to] : []), ...(children.length > 0 ? [childrenTo] : [])]) {
    if (target !== undefined && !ctx.vault.resolves(target)) return { blocked: `[[${target}]] doesn't resolve to a note, so links can't be pointed at it` };
  }
  return {
    files,
    change: (text) => {
      const own = childrenTo !== undefined && pointsAt(text, slug).child ? writeParent(text, childrenTo) ?? text : text;
      return to === undefined ? own : retarget(own, slug, to);
    },
  };
}

/**
 * Change every file in `inbound` on top of `ops` (#82). A file the entry already writes (a hub it
 * regenerates, an area it backlinks) has the change folded into that write, so a path is written once
 * per entry; any other file gets its own modify.
 */
function withInbound(root: string, ops: PlanOp[], { files, change }: Inbound): PlanOp[] {
  const out = [...ops];
  for (const f of files) {
    const i = out.findLastIndex((o) => o.op !== "move" && o.path === f);
    const o = out[i];
    if (o !== undefined && o.op !== "move") {
      const before = o.content.toString();
      const after = change(before);
      if (after !== before) out[i] = { ...o, content: after };
      continue;
    }
    const before = readFileSync(path.join(root, f), "utf8");
    const after = change(before);
    if (after !== before) out.push({ op: "modify", path: f, content: after });
  }
  return out;
}

/** The resource notes among the inbound files as they will read, for the hubs that list them. */
function changedNotes(root: string, { files, change }: Inbound): { rel: string; text: string }[] {
  return files.filter((f) => f.startsWith(`${RESOURCES_DIR}/`)).map((f) => ({ rel: f, text: change(readFileSync(path.join(root, f), "utf8")) }));
}

/** An area lists the subjects in it: a subject hub this entry creates gets its line in the same change. */
function withHubLines(root: string, plan: MigrationPlan, ops: readonly PlanOp[]): PlanOp[] {
  const out = [...ops];
  for (const b of plan.branches) {
    const hub = pagePath(branchDir(b.path.split("/")));
    const area = readIndex(root).notes.find((n) => n.kind === "area" && n.slug.toLowerCase() === b.parent?.toLowerCase());
    if (area === undefined || !ops.some((o) => o.op === "create" && o.path === hub)) continue;
    const i = out.findLastIndex((o) => o.op === "modify" && o.path === area.path);
    const o = out[i];
    const before = o !== undefined && o.op === "modify" ? o.content.toString() : area.text;
    const after = addBacklink(before, path.posix.basename(hub, ".md")).content;
    if (after === before) continue;
    if (o !== undefined && o.op === "modify") out[i] = { ...o, content: after };
    else out.push({ op: "modify", path: area.path, content: after });
  }
  return out;
}

/** The two problems with a parent that a write may not add. Keyed by the note's name, which a move keeps. */
interface ParentProblem { slug: string; code: string; message: string }
function parentProblems(root: string): ParentProblem[] {
  return checkTree(readIndex(root)).filter((f) => f.code === "parent" || f.code === "folder")
    .map((f) => ({ slug: path.posix.basename(f.path, ".md"), code: f.code, message: `standard (${f.code}): ${f.path}: ${f.message}` }));
}

function planRetire(env: EntryEnv, e: PlanEntry): Outcome {
  const { ctx, plan } = env;
  const notes = notesFor(ctx.root, plan);
  const self = notes.find((n) => n.path === e.path);
  const ownParent = self && new NoteTree(notes).parentOf(self)?.slug;
  const inbound = inboundTo(ctx, e.slug, [e.path], e.redirect, e.parent ?? e.redirect ?? ownParent);
  if ("blocked" in inbound) return blocked(inbound.blocked);
  const arch = archiveFor(ctx, e.slug);
  ctx.vault.add(arch.rel);
  const ops = withInbound(ctx.root, [{ op: "move", src: e.path, dst: arch.rel }, ...hubOps(ctx.files, { added: [], removed: [e.path], edited: changedNotes(ctx.root, inbound), reach: "tree", branches: plan.branches }, today(ctx))], inbound);
  return {
    kind: "ops",
    built: { ops, written: [], archived: arch.rel, gone: [e.path] },
    undo: () => { ctx.vault.remove(arch.rel); },
  };
}

/** The parent a rewritten note gets: the plan's, or the one it has. */
interface Upward {
  /** The parent's name, or null for a note that has none. */
  parent: string | null;
  /** The parent can be used, so every note the entry makes takes it. */
  usable: boolean;
  /** The folder a parent named in the plan gives. */
  folder?: string;
  ownArea?: string | undefined;
}

function upwardOf(notes: readonly KnowNote[], n: KnowNote, e: PlanEntry): Upward | { blocked: string } {
  const own = notes.find((x) => x.path === n.path) ?? n;
  const tree = new NoteTree(notes);
  if (e.parent === undefined || e.action === "merge") {
    const parent = tree.parentOf(own);
    const at = own.folders.join("/");
    const belongs = tree.folderOf(own)?.join("/");
    if (e.action !== "merge" && e.to !== undefined && belongs !== undefined && e.to !== belongs && e.to !== at) return { blocked: `\`to\` says ${e.to}, but its parent [[${parent?.slug ?? ""}]] puts it in ${belongs || "the resources root, unfiled"}; change \`to\`, or give it another \`parent\`` };
    return { parent: parentSlug(own.fm), usable: parent !== null, ownArea: tree.areaOf(own)?.slug };
  }
  const placed = placeNote(notes, own, e.parent);
  if (!placed.ok) return { blocked: placed.problem };
  const folder = placed.note.folders.join("/");
  if (e.to !== undefined && e.to !== folder) return { blocked: `\`to\` says ${e.to}, but its parent [[${placed.parent.slug}]] puts it in ${folder || "the resources root, unfiled"}; change \`to\` or delete it` };
  if (placed.moves.length > 1) return { blocked: `[[${placed.parent.slug}]] moves this note and the notes inside it to another folder; use set-parent for that first` };
  return { parent: placed.parent.slug, usable: true, folder, ownArea: new NoteTree(placed.notes).areaOf(placed.note)?.slug };
}

async function planCompose(env: EntryEnv, e: PlanEntry, research: ResearchPort): Promise<Outcome> {
  const { ctx, plan } = env;
  const note = readNote(ctx.root, e.path);
  const reserved: string[] = [];
  const reserve = (rel: string): void => { ctx.vault.add(rel); reserved.push(rel); };

  // The notes that leave 30-resources/, each with the archive name it gets. A merge retires two.
  let ownerNote = note;
  const sources: Source[] = [];
  let inbound: Inbound | null = null;
  const notesNow = notesFor(ctx.root, plan);
  let childrenTo: string | undefined;
  if (e.action === "merge") {
    const owner = e.merge_into ?? "";
    const ownerPath = ctx.vault.stemPaths(owner).find((p) => p.startsWith(`${RESOURCES_DIR}/`));
    if (!ownerPath) return blocked(`merge target [[${owner}]] isn't a resource note`);
    ownerNote = readNote(ctx.root, ownerPath);
    if (ownerNote.fm?.["type"] === "feedback") return blocked(`[[${owner}]] is an operator correction; it is never rewritten`);
    const merged = notesNow.find((n) => n.path === e.path);
    childrenTo = e.parent ?? (merged && new NoteTree(notesNow).parentOf(merged)?.slug) ?? owner;
    const links = inboundTo(ctx, e.slug, [e.path, ownerPath], owner, childrenTo);
    if ("blocked" in links) return blocked(links.blocked);
    inbound = links;
    sources.push({ url: e.slug, text: note.text });
  }
  const up = upwardOf(notesNow, ownerNote, e);
  if ("blocked" in up) return blocked(up.blocked);
  // The note that keeps the topic may sit inside the one merged into it: then it is one of its children.
  if (e.action === "merge" && childrenTo !== undefined && up.parent?.toLowerCase() === e.slug.toLowerCase()) up.parent = childrenTo;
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
      const fetched = await ctx.web.fetch(extractUrls(itemText));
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
  const folder = (e.action === "merge" ? undefined : up.folder ?? e.to) ?? dirOf(ownerNote.path).replace(new RegExp(`^${RESOURCES_DIR}/?`), "");
  let composed: Composed;
  try {
    composed = await composeNotes({
      files: ctx.files, runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research,
      vaultAccess: ctx.targets.vaultAccess(), itemName, itemStem: itemStem(itemName), itemText, sources, targets: ctx.targets.targets(),
      fixedTargets: [], archivedRel, archivedLinkTarget, urls: extractUrls(itemText), log: ctx.log,
      migrate: { branch: folder, reuseSlug: keepSlug, removed, ownArea: up.ownArea },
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
  // The first note is the old one and keeps its parent as it was; the others take one that can be used.
  for (const [n, note] of notes.entries()) if (up.parent !== null && (n === 0 || up.usable)) note.text = writeParent(note.text, up.parent) ?? note.text;

  // A note that is replaced where it stands is archived by copy and then modified, so the journal can roll it back;
  // one that leaves its path is moved to the archive first.
  const inPlace = new Set(notes.map((n) => n.rel).filter((rel) => removed.includes(rel)));
  const ops: PlanOp[] = removed.map((r): PlanOp => (inPlace.has(r)
    ? { op: "create", path: archives.get(r)?.rel ?? "", content: readFileSync(path.join(ctx.root, r)) }
    : { op: "move", src: r, dst: archives.get(r)?.rel ?? "" }));
  for (const n of notes) ops.push(inPlace.has(n.rel) ? { op: "modify", path: n.rel, content: n.text } : { op: "create", path: n.rel, content: n.text });
  const edited = inbound === null ? [] : changedNotes(ctx.root, inbound);
  ops.push(...hubOps(ctx.files, { added: notes, removed, edited, reach: "tree", branches: plan.branches }, today(ctx)));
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
  if (inbound !== null) ops.splice(0, ops.length, ...withInbound(ctx.root, ops, inbound));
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
function branchClash(ctx: WriteContext, to: string | undefined): string | null {
  if (to === undefined || to === "") return null;
  const parts = to.split("/");
  for (let k = 1; k <= parts.length; k++) {
    const dir = `${RESOURCES_DIR}/${parts.slice(0, k).join("/")}`;
    const name = parts[k - 1] ?? "";
    if (existsSync(path.join(ctx.root, pagePath(dir)))) continue;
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
  if (e.action === "set-parent") return applyParent(env, e);
  // Done only if an earlier run applied this same action to these bytes (#81): a move leaves a
  // note's bytes as they were, so a later rebuild or rewrite of that note is still to do.
  if (ctx.ledger.itemRecords(itemOf(e)).some((r) => r.outcome === "ingested" && r.sha256 === e.sha256 && (r.migrated === undefined || r.migrated === e.action) && r.parent === e.parent)) return done("already", "applied by an earlier run");
  const abs = path.join(ctx.root, e.path);
  const sha = await sha256File(abs);
  if (sha === null) return done("blocked", `${e.path} is gone and no earlier run applied it; run \`plan\` again`);
  const note = readNote(ctx.root, e.path);
  if (note.fm?.["type"] === "hub") return done("blocked", "a hub is generated by `know hubs`, not migrated; only set-parent changes one");
  if (sha !== e.sha256) return done("blocked", `${e.path} changed after the plan was made; run \`plan\` again`);
  if (note.fm?.["type"] === "feedback" && MODEL_ACTIONS.includes(e.action)) return done("blocked", "an operator correction (type: feedback) is never rewritten by a model; use move or keep");

  const clash = branchClash(ctx, e.to);
  if (clash !== null) return done("blocked", clash);
  let outcome: Outcome;
  switch (e.action) {
    case "move": outcome = planMove(env, e); break;
    case "retire": outcome = planRetire(env, e); break;
    default: {
      outcome = await planCompose(env, e, e.questions !== undefined ? approvedResearch(ctx.research, e.questions) : ctx.research);
    }
  }
  if (outcome.kind === "held") return holdEntry(env, e, outcome.details, outcome.extra);
  if (outcome.kind === "stop") {
    // A failure after model calls still records what they cost.
    const rec: ItemRecord = { event: "item", run: ctx.run, item: itemOf(e), sha256: e.sha256, outcome: "failed", reason: outcome.reason, migrated: e.action, ...outcome.extra };
    await ctx.ledger.append(rec);
    return done(outcome.status, outcome.reason);
  }
  return land(env, { slug: e.slug, item: itemOf(e), sha: e.sha256, action: e.action, ...(e.parent !== undefined ? { parent: e.parent } : {}) }, outcome.built, outcome.undo);
}

/** What one landed change is recorded as. */
interface Landing { slug: string; item: string; sha: string; action: EntryResult["action"]; parent?: string; result?: string; note?: string }

/** Write one entry or area step: one journaled transaction, checked before it is committed, rolled back when something is off. */
async function land(env: EntryEnv, l: Landing, built: Built, undo: () => void): Promise<EntryResult> {
  const { ctx } = env;
  const done = (status: EntryStatus, reason: string): EntryResult => ({ slug: l.slug, action: l.action, status, reason });
  const before = unresolvedLinks(ctx.root);
  const parentsBefore = parentProblems(ctx.root);
  const key = { event: "item", run: ctx.run, item: l.item, sha256: l.sha, migrated: l.action, ...(l.parent !== undefined ? { parent: l.parent } : {}) } as const;
  const record: ItemRecord = {
    ...key, outcome: "ingested", reason: `migrated: ${l.action}`,
    resources: built.written, archived: built.archived, ...(built.targets ? { targets: built.targets } : {}), ...(l.result !== undefined ? { result: l.result } : {}), ...built.extra,
  };
  const res = await transact(
    ctx, { name: l.item, sha: l.sha }, withHubLines(ctx.root, env.plan, built.ops), record,
    async (txn) => {
      const problems = await verifyOps(ctx.root, txn.journal.ops);
      const now = unresolvedLinks(ctx.root);
      for (const k of now) if (!before.has(k)) problems.push(`a link that resolved no longer does: [[${k.split("\0")[1] ?? ""}]] in ${k.split("\0")[0] ?? ""}`);
      // A note whose parent was unusable before may show another problem now; that isn't this entry's doing.
      const known = (p: ParentProblem): boolean => parentsBefore.some((b) => b.slug === p.slug && (b.code === "parent" || b.code === p.code));
      problems.push(...parentProblems(ctx.root).filter((p) => !known(p)).map((p) => p.message));
      if (built.written.length > 0) {
        const index = readIndex(ctx.root);
        const vault = buildNames(ctx.root);
        for (const f of checkIndex(index, { resolves: (t) => vault.resolves(t) })) {
          if (built.written.includes(f.path) && !isTreeCode(f.code) && !["overlap", "unfiled", "crowded"].includes(f.code)) problems.push(`standard (${f.code}): ${f.message}`);
        }
      }
      return problems;
    },
    async () => (await sha256File(path.join(ctx.root, built.archived))) === (built.archivedSha ?? l.sha),
  );
  if (!res.ok) {
    undo();
    await ctx.ledger.append({ ...key, outcome: "failed", reason: res.reason });
    return done("failed", res.reason);
  }
  // The in-memory index follows the disk: the old note is gone from its path, the new ones are in.
  for (const g of built.gone ?? []) ctx.vault.remove(g);
  for (const k of built.kept ?? []) ctx.vault.add(k);
  const what = built.written.length > 0 ? built.written.join(", ") : built.archived;
  ctx.log(`${l.action} ${l.slug}: ${what}`);
  return done("applied", l.note ?? (built.written.length > 0 ? `wrote ${what}` : "done"));
}

/** The records of an earlier run of this same step: same note, text, action and parent. */
const doneBefore = (ctx: WriteContext, item: string, sha: string, action: EntryResult["action"], parent?: string): ItemRecord[] =>
  ctx.ledger.itemRecords(item).filter((r) => r.outcome === "ingested" && r.sha256 === sha && r.migrated === action && r.parent === parent);

/** The ops that write a step's note or area: its earlier version is archived first, byte for byte. */
function stepOps(ctx: WriteContext, s: Step): { ops: PlanOp[]; archived: string; undo: () => void } {
  const { before, after } = s;
  const [own, ...others] = s.moves;
  if (after.text === before.text) return { ops: s.moves.map((m) => ({ op: "move", src: m.from, dst: m.to })), archived: after.path, undo: () => undefined };
  const arch = archiveFor(ctx, before.slug);
  ctx.vault.add(arch.rel);
  const ops: PlanOp[] = own === undefined
    ? [{ op: "create", path: arch.rel, content: readFileSync(path.join(ctx.root, before.path)) }, { op: "modify", path: before.path, content: after.text }]
    : [{ op: "move", src: before.path, dst: arch.rel }, { op: "create", path: after.path, content: after.text }];
  return { ops: [...ops, ...others.map((m): PlanOp => ({ op: "move", src: m.from, dst: m.to }))], archived: arch.rel, undo: () => { ctx.vault.remove(arch.rel); } };
}

const CHANGED = "changed after the plan was made; run `plan --parents` again";
const NOT_TEXT = "isn't valid UTF-8, so it can't be written back unchanged; change it by hand";

/** set-parent: one line in the note, its folder, the plain links to its area, and the hub lists that follow. */
async function applyParent(env: EntryEnv, e: PlanEntry): Promise<EntryResult> {
  const { ctx, plan } = env;
  const done = (status: EntryStatus, reason: string): EntryResult => ({ slug: e.slug, action: e.action, status, reason });
  const notes = notesFor(ctx.root, plan);
  const n = noteOf(notes, e);
  if (n === undefined) return done("blocked", `${e.path} is gone; run \`plan --parents\` again`);
  if (n.fm?.["type"] === "feedback") return done("blocked", "an operator correction (type: feedback) needs no parent");
  if (!isText(ctx.root, n)) return done("blocked", `${n.path} ${NOT_TEXT}`);
  const earlier = doneBefore(ctx, itemOf(e), e.sha256, e.action, e.parent);
  const now = entryHash(n);
  // What an earlier run left may still have a link line waiting, so it can go on from there.
  if (now !== e.sha256 && !earlier.some((r) => r.result === now)) return earlier.length > 0 ? done("already", "applied by an earlier run") : done("blocked", `${n.path} ${CHANGED}`);
  const stepped = stepParent(notes, n, e);
  if (!stepped.ok) return done("blocked", stepped.reason);
  const { step } = stepped;
  const waiting = step.waiting.join("; ");
  if (step.after.text === n.text && step.moves.length === 0) return done("already", [earlier.length > 0 ? "applied by an earlier run" : "it has this parent", waiting].filter((x) => x !== "").join("; "));
  const clash = branchClash(ctx, step.after.folders.join("/"));
  if (clash !== null) return done("blocked", clash);
  const taken = step.moves.find((m) => existsSync(path.join(ctx.root, m.to)));
  if (taken) return done("blocked", `${taken.to} already exists`);

  const own = stepOps(ctx, step);
  const from = [n.path, ...step.moves.slice(1).map((m) => m.from)];
  const added = [step.after, ...step.moves.slice(1).flatMap((m) => step.notes.filter((x) => x.path === m.to))]
    .map((x): PlannedNote => ({ rel: x.path, slug: x.slug, branch: x.folders.join("/"), text: x.text, targets: [], unfiled: x.folders.length === 0 }));
  const hubs = hubOps(ctx.files, { added, removed: from, reach: "tree", branches: plan.branches }, today(ctx));
  // A hub whose own list changes too is written once, with both.
  const ops = [...own.ops.filter((o) => o.op !== "modify" || !hubs.some((h) => h.op !== "move" && h.path === o.path)), ...hubs];
  const along = step.moves.length - 1;
  const note = [step.moves.length > 0 ? `now in ${step.after.folders.join("/")}${along > 0 ? `, with ${String(along)} note(s) below it` : ""}` : `parent [[${e.parent ?? ""}]]`, waiting].filter((x) => x !== "").join("; ");
  return land(env, { slug: e.slug, item: itemOf(e), sha: e.sha256, action: e.action, ...(e.parent !== undefined ? { parent: e.parent } : {}), result: entryHash(step.after), note },
    { ops, written: [], archived: own.archived, archivedSha: (await sha256File(path.join(ctx.root, n.path))) ?? "", gone: step.moves.map((m) => m.from), kept: step.moves.map((m) => m.to) }, own.undo);
}

/** One area step, after the entries: its earlier version is archived, and only whole link lines come or go. */
export async function applyArea(env: EntryEnv, a: PlanArea): Promise<EntryResult> {
  const { ctx } = env;
  const done = (status: EntryStatus, reason: string): EntryResult => ({ slug: a.slug, action: "area", status, reason });
  const stepped = stepArea(notesFor(ctx.root, { branches: [] }), a);
  if (!stepped.ok) return done("blocked", stepped.reason);
  const { step } = stepped;
  const { before, after } = step;
  const waiting = step.waiting.join("; ");
  if (after.text === before.text) return waiting === "" ? done("already", "nothing left to change") : done("kept", waiting);
  if (!isText(ctx.root, before)) return done("blocked", `${a.path} ${NOT_TEXT}`);
  const now = entryHash(before);
  if (now !== a.sha256 && !doneBefore(ctx, areaItem(a), a.sha256, "area").some((r) => r.result === now)) return done("blocked", `${a.path} ${CHANGED}`);
  const own = stepOps(ctx, step);
  return land(env, { slug: a.slug, item: areaItem(a), sha: a.sha256, action: "area", result: entryHash(after), ...(waiting !== "" ? { note: waiting } : {}) },
    { ops: own.ops, written: [], archived: own.archived, archivedSha: now }, own.undo);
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
