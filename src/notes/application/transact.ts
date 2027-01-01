// One change to the vault, landed whole or not at all (DES-015): journal, apply,
// check, then commit or roll back. Everything that writes a note goes through here,
// with the hub updates that belong to the same change.
import path from "node:path";
import { RollbackConflict, type PlanOp, type Txn } from "../domain/change.ts";
import { newHub, planHubs, type HubBranch } from "../domain/hubs.ts";
import { RESOURCES_DIR } from "../domain/layout.ts";
import type { KnowIndex } from "../domain/model.ts";
import { noteFromText } from "../domain/note.ts";
import type { ItemRecord } from "../domain/record.ts";
import { branchDir, NoteTree, pagePath } from "../domain/tree.ts";
import type { FiledNote } from "./planned.ts";
import { readOrNull, type VaultFiles, type WriteContext } from "./ports.ts";

/** A fault that must stop the run (D12): exit 4, no strike. */
export class RunAbort extends Error {
  override name = "RunAbort";
}

async function rollbackOrAbort(ctx: WriteContext, txn: Txn): Promise<void> {
  try {
    await ctx.journal.rollback(txn.journal);
  } catch (e) {
    if (e instanceof RollbackConflict) throw new RunAbort(e.message);
    throw e;
  }
}

/** Journal, apply, then commit with `record` if `check` finds nothing; otherwise roll back. */
export async function transact(
  ctx: WriteContext, item: { name: string; sha: string }, plan: PlanOp[], record: ItemRecord,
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

export interface HubChange {
  added: readonly FiledNote[];
  /** Notes that leave their path. Only "tree" looks at them. */
  removed?: readonly string[];
  /** Notes that stay where they are with a new text, such as a parent that now names another note. Only "tree" looks at them. */
  edited?: readonly { rel: string; text: string }[];
  /**
   * own: each added note's own folder. Only a hub that exists is updated.
   * tree: the folders of the added and removed notes, and those above them. A missing hub is created.
   * Also the hub that any of its notes, edited ones included, names as parent before or after the change.
   */
  reach: "own" | "tree";
  /** tree: the description, scope and parent of a hub it creates. A folder not named here gets the plain scaffold. */
  branches?: readonly HubBranch[];
  /** New subject pages to write with this change, as the operator approved them. Their lists are filled in here. */
  pages?: readonly { rel: string; text: string }[];
}

const dirOf = (rel: string): string => path.posix.dirname(rel);
const foldersOf = (rel: string): string[] => rel.split("/").slice(1, -1);
/** Branch folders (`30-resources/a`, `30-resources/a/b`) from the top down to a note's own folder. */
const branchDirs = (rel: string): string[] => foldersOf(rel).map((_, n, parts) => branchDir(parts.slice(0, n + 1)));

/** The hub writes that belong to a change of notes (`know hubs` rules), for the same transaction. */
export function hubOps(files: VaultFiles, c: HubChange, today: string): PlanOp[] {
  const index = files.notes();
  const tree = c.reach === "tree";
  const removed = tree ? (c.removed ?? []) : [];
  const touched = new Set(tree
    ? [...removed, ...c.added.map((n) => n.rel)].flatMap(branchDirs)
    : c.added.filter((n) => n.branch !== "").map((n) => dirOf(n.rel)));
  const folders = [...index.folders];
  /** The hubs this change creates, by path. */
  const fresh = new Map<string, string>();
  if (tree) {
    const known = new Set(folders.map((f) => f.path));
    for (const d of touched) {
      if (!known.has(d)) { known.add(d); folders.push({ path: d, depth: d.split("/").length - 1 }); }
      if (readOrNull(files, pagePath(d)) !== null) continue;
      fresh.set(pagePath(d), newHub(path.posix.basename(d), today, c.branches?.find((b) => `${RESOURCES_DIR}/${b.path}` === d)));
    }
  }
  for (const p of c.pages ?? []) {
    const dir = dirOf(p.rel);
    touched.add(dir);
    if (!folders.some((f) => f.path === dir)) folders.push({ path: dir, depth: foldersOf(p.rel).length });
    fresh.set(p.rel, p.text);
  }
  const edited = tree ? (c.edited ?? []) : [];
  const asNote = (rel: string, text: string): KnowIndex["notes"][number] => noteFromText(rel, text, "resource", foldersOf(rel));
  const gone = new Set([...removed, ...edited.map((e) => e.rel)]);
  const notes = [...index.notes.filter((n) => !gone.has(n.path)), ...edited.map((e) => asNote(e.rel, e.text)), ...c.added.map((n) => asNote(n.rel, n.text)), ...[...fresh].map(([p, t]) => asNote(p, t))];
  if (tree) {
    const changed = new Set([...gone, ...c.added.map((n) => n.rel)]);
    for (const state of [index.notes, notes]) {
      const t = new NoteTree(state);
      for (const n of state) {
        const parent = changed.has(n.path) ? t.parentOf(n) : null;
        if (parent !== null && parent.path === pagePath(dirOf(parent.path))) touched.add(dirOf(parent.path));
      }
    }
  }
  const ops: PlanOp[] = [];
  // A hub can be one of the added notes, when its own parent changes: its list goes into that new text.
  const given = new Map(tree ? c.added.map((n) => [n.rel, n.text]) : []);
  for (const w of planHubs({ notes, folders }, (rel) => given.get(rel) ?? readOrNull(files, rel) ?? fresh.get(rel) ?? null, today)) {
    if (!touched.has(dirOf(w.path)) || w.action === "skipped") continue;
    const scaffolded = fresh.get(w.path);
    if (scaffolded !== undefined) ops.push({ op: "create", path: w.path, content: w.text ?? scaffolded });
    else if (w.action === "updated" && w.text !== undefined) ops.push({ op: "modify", path: w.path, content: w.text });
  }
  // The journal applies and undoes in this order, so it is part of the behaviour. tree sorts by
  // path: `baking/baking.md` before `baking/bread/bread.md`, but after `baking/apples/apples.md`.
  return tree ? ops.sort((a, b) => (("path" in a ? a.path : "") < ("path" in b ? b.path : "") ? -1 : 1)) : ops;
}
