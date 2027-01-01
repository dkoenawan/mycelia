// Parents through a plan (#116): what `know migrate plan --parents` proposes, and what one entry
// or one area step will change. The model only suggests a parent, from names, folders, descriptions
// and scopes; the tree (notes/domain/tree.ts) decides whether it can be used. Reads only: apply.ts
// writes, and a dry run takes the same steps in memory.
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  addBacklink, AgentItemError, branchDir, buildPrompt, dataLine, hubHash, linkMentions, NO_ACCESS, noteFromText, NoteTree, pagePath, parentSlug, PARENTS_SCHEMA, parseRawOutput,
  placeNote, removeLinkLine, RESOURCES_DIR, sha256, topDown, validateParents, writeParent, type AgentProvider, type KnowNote, type ParentAnswer,
} from "../notes/index.ts";
import { readIndex } from "../notes/adapters.ts";
import { parsePlan, PLAN_VERSION, type MigrationPlan, type PlanArea, type PlanEntry } from "./model.ts";

const isHub = (n: KnowNote): boolean => n.fm?.["type"] === "hub";
const lower = (s: string): string => s.toLowerCase();
const folderName = (n: Pick<KnowNote, "folders">): string => n.folders.join("/");
const line = (n: KnowNote, key: string): string => (typeof n.fm?.[key] === "string" ? n.fm[key] : "");

/** The hash an entry is checked against: a hub's leaves out its generated list. */
export const entryHash = (n: Pick<KnowNote, "fm" | "text">): string => (n.fm?.["type"] === "hub" ? hubHash(n.text) : sha256(n.text));

/** The notes on disk, and the hubs of the plan's new branches as they will be created. */
export function notesFor(root: string, plan: Pick<MigrationPlan, "branches">): KnowNote[] {
  const { notes } = readIndex(root);
  const known = new Set(notes.map((n) => n.path));
  const planned = plan.branches.map((b) => {
    const folders = b.path.split("/");
    const rel = pagePath(branchDir(folders));
    const name = folders.at(-1) ?? "";
    return noteFromText(rel, `---\nname: ${name}\ntype: hub\n${b.parent === undefined ? "" : `parent: "[[${b.parent}]]"\n`}---\n`, "resource", folders);
  });
  return [...notes, ...planned.filter((n) => !known.has(n.path))];
}

/** The note of an entry: at its planned path, or where an earlier entry took it. Names are unique. */
export function noteOf(notes: readonly KnowNote[], e: Pick<PlanEntry, "path" | "slug">): KnowNote | undefined {
  return notes.find((n) => n.path === e.path) ?? notes.find((n) => n.kind === "resource" && n.slug === e.slug);
}

export interface Step {
  /** The note or area before and after. */
  before: KnowNote;
  after: KnowNote;
  /** Files that change folder, the note's own first. Empty for an area. */
  moves: { from: string; to: string }[];
  /** Link lines that stay for now, and why. */
  waiting: string[];
  /** Every note after the step. */
  notes: KnowNote[];
}
export type Stepped = { ok: true; step: Step } | { ok: false; reason: string };

/** What one `set-parent` entry changes: the `parent` line, the folder, and the plain links to the area its path ends in. */
export function stepParent(notes: readonly KnowNote[], n: KnowNote, e: Pick<PlanEntry, "parent" | "to" | "unlink">): Stepped {
  const placed = placeNote(notes, n, e.parent ?? "");
  if (!placed.ok) return { ok: false, reason: placed.problem };
  const { parent, note } = placed;
  const folder = folderName(note);
  if (e.to !== undefined && e.to !== folder) return { ok: false, reason: `\`to\` says ${e.to}, but its parent [[${parent.slug}]] puts it in ${folder || "the resources root, unfiled"}; delete \`to\`, or apply the parent's own entry first` };
  let text: string | null = n.text;
  if (parentSlug(n.fm) !== parent.slug) text = writeParent(n.text, parent.slug);
  if (text === null) return { ok: false, reason: "one line can't be set safely in its frontmatter; write the parent by hand" };
  const area = new NoteTree(placed.notes).areaOf(note);
  const waiting: string[] = [];
  for (const slug of e.unlink ?? []) {
    if (area !== null && lower(area.slug) === lower(slug)) text = removeLinkLine(text, area.slug, "related");
    else if (linkMentions(text, slug, "related").removable) waiting.push(`- [[${slug}]] stays: the note's path doesn't reach that area`);
  }
  const after = noteFromText(note.path, text, "resource", note.folders);
  return { ok: true, step: { before: n, after, moves: placed.moves, waiting, notes: placed.notes.map((x) => (x.path === note.path ? after : x)) } };
}

/** What one area step changes: a line for each subject hub in it, and no plain line for a note further down. */
export function stepArea(notes: readonly KnowNote[], a: Pick<PlanArea, "path" | "link" | "unlink">): Stepped {
  const area = notes.find((n) => n.path === a.path && n.kind === "area");
  if (area === undefined) return { ok: false, reason: `${a.path} is gone; run \`plan --parents\` again` };
  const tree = new NoteTree(notes);
  const named = (slug: string): KnowNote | undefined => notes.find((n) => n.kind === "resource" && lower(n.slug) === lower(slug));
  let text = area.text;
  const waiting: string[] = [];
  for (const slug of a.link) {
    const hub = named(slug);
    if (hub !== undefined && isHub(hub) && tree.parentOf(hub)?.path === area.path) text = addBacklink(text, hub.slug).content;
    else waiting.push(`- [[${slug}]] isn't added: it isn't a hub whose parent is this area`);
  }
  for (const slug of a.unlink) {
    const n = named(slug);
    if (n !== undefined && tree.areaOf(n)?.path === area.path && tree.parentOf(n)?.path !== area.path) text = removeLinkLine(text, n.slug, "resources");
    else if (linkMentions(text, slug, "resources").removable) waiting.push(`- [[${slug}]] stays: that note's path doesn't reach this area through a subject`);
  }
  const after = noteFromText(area.path, text, "area", []);
  return { ok: true, step: { before: area, after, moves: [], waiting, notes: notes.map((n) => (n.path === area.path ? after : n)) } };
}

/** The entries in the order to apply them: the others as the plan has them, then parents from the top of the tree down. */
export function inOrder(notes: readonly KnowNote[], entries: readonly PlanEntry[]): PlanEntry[] {
  const sets = new Map(entries.filter((e) => e.action === "set-parent").map((e) => [lower(e.slug), e]));
  const { order } = topDown(notes, new Map([...sets].map(([slug, e]) => [slug, lower(e.parent ?? "")])));
  return [...entries.filter((e) => e.action !== "set-parent"), ...order.flatMap((s) => sets.get(s) ?? [])];
}

// --- plan ----------------------------------------------------------------------

interface Wanted { note: KnowNote; parent: string; reason: string }

/** One model call with no tools. It sees no note's text. An answer that can't be read counts as no answer. */
async function ask(provider: AgentProvider, notes: readonly KnowNote[], need: readonly KnowNote[], refused: ReadonlyMap<string, string>, log: (msg: string) => void): Promise<ParentAnswer[]> {
  const tree = new NoteTree(notes);
  const about = (n: KnowNote): string => dataLine(`${n.slug} | ${folderName(n) || "(unfiled)"} | ${isHub(n) ? "hub" : "note"} | ${line(n, "description")} | scope: ${line(n, "scope")}${tree.parentOf(n) ? ` | parent: ${tree.parentOf(n)?.slug ?? ""}` : ""}`, 800);
  const members = notes.filter((n) => tree.needsParent(n) || tree.parentOf(n) !== null);
  const built = buildPrompt("parents", (w) => [
    "Areas (name | description):", w("areas", "vault", notes.filter((n) => n.kind === "area").map((n) => dataLine(`${n.slug} | ${line(n, "description")}`)).join("\n") || "(none)"), "",
    "Hubs and resource notes (name | folder | hub or note | description | scope | its parent, when it has one):", w("notes", "vault", members.map(about).join("\n")), "",
    "Notes that need a parent:", w("need", "vault", need.map((n) => dataLine(n.slug, 200)).join("\n")),
    ...(refused.size > 0 ? ["", "Your earlier suggestions for these can't be used. Suggest another, or \"\" when nothing fits:", w("refused", "code", [...refused].map(([slug, why]) => dataLine(`${slug}: ${why}`)).join("\n"))] : []),
  ]);
  try {
    const res = await provider.run({ stage: "parents", systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: PARENTS_SCHEMA, access: NO_ACCESS, maxTurns: 3, timeoutMs: 600_000 });
    const v = validateParents(res.output ?? parseRawOutput(res.rawText), { canary: built.canary, all: [built.canary, built.blockNonce] });
    if (v.ok) return v.value;
    log(`  the model's answer couldn't be read: ${v.problems.slice(0, 3).join("; ")}`);
  } catch (e) {
    if (!(e instanceof AgentItemError)) throw e;
    log(`  the model gave no answer: ${e.message}`);
  }
  return [];
}

/** Set the wanted parents in memory, top down. Says for each one that can't be used why not. */
function trySet(notes: KnowNote[], wanted: ReadonlyMap<string, Wanted>): { notes: KnowNote[]; good: { w: Wanted; moved: boolean }[]; bad: Map<string, string> } {
  const bad = new Map<string, string>();
  const { order, loops } = topDown(notes, new Map([...wanted].map(([k, w]) => [k, lower(w.parent)])));
  const good: { w: Wanted; moved: boolean }[] = [];
  let now = notes;
  for (const k of order) {
    const w = wanted.get(k);
    const n = w && now.find((x) => x.kind === "resource" && lower(x.slug) === k);
    if (!w || !n) continue;
    if (loops.has(k)) { bad.set(n.slug, `[[${w.parent}]] makes the parents go round in a loop`); continue; }
    const placed = placeNote(now, n, w.parent);
    if (!placed.ok) { bad.set(n.slug, placed.problem); continue; }
    now = placed.notes;
    good.push({ w: { ...w, parent: placed.parent.slug }, moved: placed.moves.length > 0 });
  }
  return { notes: now, good, bad };
}

export interface ParentsInput {
  root: string;
  provider: AgentProvider;
  /** The previous plan's text, if any: a parent in it is kept while the note's hash is unchanged. */
  previous: string | null;
  log: (msg: string) => void;
}

const NOT_FOUND = "no parent found";

/** The parents plan. Notes left without one are `keep` entries, so the operator can fill them in. */
export async function buildParentsPlan(i: ParentsInput): Promise<MigrationPlan> {
  const index = readIndex(i.root);
  const start = index.notes;
  const tree = new NoteTree(start);
  const need = start.filter((n) => tree.needsParent(n));
  for (const f of index.folders) if (f.depth <= 2 && !start.some((n) => n.path === pagePath(f.path))) i.log(`  ${f.path}/ has no hub, so it can't be a parent; run \`mycelia know hubs\` and plan again`);

  const parsed = i.previous === null ? null : parsePlan(i.previous, new Set(index.folders.map((f) => f.path.replace(`${RESOURCES_DIR}/`, ""))));
  const before = new Map((parsed?.ok ? parsed.plan.entries : []).map((e) => [`${lower(e.slug)}:${e.sha256}`, e]));
  const wanted = new Map<string, Wanted>();
  const kept: PlanEntry[] = [];
  const base = (n: KnowNote): Pick<PlanEntry, "slug" | "path" | "sha256"> => ({ slug: n.slug, path: n.path, sha256: entryHash(n) });
  for (const n of need) {
    const e = before.get(`${lower(n.slug)}:${entryHash(n)}`);
    // The operator said no to this one: a `keep` that still names the parent it was offered.
    if (e?.action === "keep" && e.parent !== undefined) kept.push({ ...base(n), action: "keep", why: e.why, parent: e.parent });
    else if (e?.action === "set-parent" && e.parent !== undefined) wanted.set(lower(n.slug), { note: n, parent: e.parent, reason: e.why.startsWith(`[[${e.parent}]]`) ? e.why : `[[${e.parent}]], set by the operator` });
  }
  const names = new Map(need.map((n) => [lower(n.slug), n]));
  let refused = trySet(start, wanted).bad;
  for (const [slug, why] of refused) i.log(`  ${slug}: the parent in the earlier plan can't be used any more: ${why}`);
  const open = (): KnowNote[] => need.filter((n) => (!wanted.has(lower(n.slug)) || refused.has(n.slug)) && !kept.some((k) => k.slug === n.slug));
  for (let round = 0; round < 2; round++) {
    const left = open();
    if (left.length === 0) break;
    for (const n of left) wanted.delete(lower(n.slug));
    const asked = new Set(left.map((n) => lower(n.slug)));
    const answers = await ask(i.provider, start, left, refused, i.log);
    for (const a of answers) {
      const n = names.get(lower(a.note));
      if (n && asked.has(lower(a.note)) && a.parent !== "") wanted.set(lower(a.note), { note: n, parent: a.parent, reason: `[[${a.parent}]]${a.reason === "" ? "" : `: ${dataLine(a.reason, 200)}`}` });
    }
    refused = new Map([...left.filter((n) => !wanted.has(lower(n.slug))).map((n) => [n.slug, "nothing was suggested"] as const), ...trySet(start, wanted).bad]);
  }
  for (const slug of refused.keys()) wanted.delete(lower(slug));

  const { notes: after, good } = trySet(start, wanted);
  const done = new NoteTree(after);
  const entries = good.map(({ w, moved }): PlanEntry => {
    const n = after.find((x) => x.kind === "resource" && x.slug === w.note.slug) ?? w.note;
    const area = done.areaOf(n);
    const m = area === null ? { removable: false, other: [] } : linkMentions(n.text, area.slug, "related");
    return {
      ...base(w.note), action: "set-parent", why: w.reason, parent: w.parent, ...(moved ? { to: folderName(n) } : {}),
      ...(area !== null && m.removable ? { unlink: [area.slug] } : {}), ...(m.other.length > 0 ? { left_alone: m.other } : {}),
    };
  });
  for (const n of need) if (refused.has(n.slug)) kept.push({ ...base(n), action: "keep", why: `${NOT_FOUND}: ${dataLine(refused.get(n.slug) ?? "", 300)}` });
  return { version: PLAN_VERSION, branches: [], entries: [...entries, ...kept.sort((a, b) => (a.path < b.path ? -1 : 1))], areas: areaSteps(after) };
}

/** The area notes to tidy, once every parent in `notes` is set. */
function areaSteps(notes: readonly KnowNote[]): PlanArea[] {
  const tree = new NoteTree(notes);
  const out: PlanArea[] = [];
  for (const area of notes.filter((n) => n.kind === "area")) {
    const inside = notes.filter((n) => n.kind === "resource" && tree.areaOf(n)?.path === area.path);
    const subjects = inside.filter((n) => tree.parentOf(n)?.path === area.path);
    const link = subjects.filter((n) => addBacklink(area.text, n.slug).changed).map((n) => n.slug).sort();
    const unlink: string[] = [];
    const left: string[] = [];
    for (const n of inside.filter((x) => !subjects.includes(x))) {
      const m = linkMentions(area.text, n.slug, "resources");
      if (m.removable) unlink.push(n.slug);
      left.push(...m.other);
    }
    if (link.length + unlink.length + left.length === 0) continue;
    out.push({ slug: area.slug, path: area.path, sha256: entryHash(area), why: "an area lists its subjects, and each note is reached through its parents", link, unlink: unlink.sort(), ...(left.length > 0 ? { left_alone: [...new Set(left)] } : {}) });
  }
  return out;
}

/** The summary of a parents plan: what is set, and each note left without a parent. */
export function summariseParents(plan: MigrationPlan): string[] {
  const set = plan.entries.filter((e) => e.action === "set-parent").length;
  const none = plan.entries.filter((e) => e.action === "keep" && e.parent === undefined);
  const kept = plan.entries.length - set - none.length;
  return [
    `${String(set)} parent(s) to set, ${String(plan.areas.length)} area note(s) to tidy${kept > 0 ? `, ${String(kept)} kept as they are, as you chose` : ""}`,
    ...(none.length > 0 ? [`${String(none.length)} left without a parent; name one in the plan, or leave them:`, ...none.map((e) => `  ${e.slug} (${e.why})`)] : []),
  ];
}

/** True when the bytes on disk are the text, so writing the text back changes nothing else. */
export const isText = (root: string, n: KnowNote): boolean => sha256(readFileSync(path.join(root, n.path))) === sha256(n.text);
