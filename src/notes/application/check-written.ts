// Per-item check (DES-016, REQ-024): runs after apply and before commit, and
// collects every problem. Any problem rolls the item back.
import { addBacklink } from "../domain/backlinks.ts";
import { writtenPaths, type JournalOp } from "../domain/change.ts";
import { checkIndex, checkTree } from "../domain/check.ts";
import { checkAdditive } from "../domain/fold.ts";
import { parseFrontmatter, splitFrontmatter } from "../domain/frontmatter.ts";
import { parseWikilinks } from "../domain/links.ts";
import { isTreeCode, principlesOf, type Finding } from "../domain/model.ts";
import type { VaultIndex } from "../domain/names.ts";
import { relink } from "../domain/principles.ts";
import { readOrNull, type VaultFiles } from "./ports.ts";

export interface CheckedNote {
  rel: string;
  slug: string;
  /** Filed in the resources root on purpose. */
  unfiled: boolean;
  /** It has no parent, and an ask says so. */
  asked: boolean;
  /** Area and project slugs the note links. */
  targets: readonly string[];
  /** The addresses its Sources must list, when they aren't the capture's. */
  urls?: readonly string[];
}

export interface IngestCheck {
  kind: "ingest";
  files: VaultFiles;
  runDate: string;
  vault: VaultIndex;
  itemRel: string;
  itemName: string;
  itemSha: string;
  archivedRel: string;
  archivedLinkTarget: string;
  urls: readonly string[];
  notes: readonly CheckedNote[];
  /** Notes an existing note was folded into: the exact new text, and the archived earlier version. */
  folds?: readonly { rel: string; archiveRel: string; original: string; text: string; archiveText: string; moved?: readonly string[] }[];
  /** Existing notes that change only by a link to a principle's explanation (#73). */
  links?: readonly { rel: string; original: string; text: string }[];
  /** What the tree's check said before this change: a problem that was there never blocks a capture. */
  treeBefore: readonly Finding[];
  /** Hubs the transaction wrote, new pages included. */
  hubs: readonly string[];
  /** Side asks the transaction created. */
  askRels: readonly string[];
  /** Each modified area or project, and the note slugs that were added to it, in order. */
  backlinks: readonly { relPath: string; slugs: readonly string[] }[];
  /** Pre-image of each modified area or project note. */
  pre: ReadonlyMap<string, Buffer>;
  ops: readonly JournalOp[];
  allowed: ReadonlySet<string>;
}

export interface HoldCheck {
  kind: "hold";
  files: VaultFiles;
  itemRel: string;
  itemName: string;
  itemSha: string;
  askRel: string;
  ops: readonly JournalOp[];
  allowed: ReadonlySet<string>;
}

function section(body: string, heading: string): string | null {
  const re = new RegExp(`^## ${heading}\\s*$`, "m");
  const m = re.exec(body);
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length);
  const next = /^## /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Wikilinks that name no file and aren't a declared principle still to be written. */
function unresolved(vault: VaultIndex, split: { yaml: string | null; body: string }): string[] {
  const open = principlesOf(parseFrontmatter(split.yaml).data ?? null);
  return parseWikilinks(split.body).map((l) => l.target).filter((t) => !vault.resolves(t) && !open.includes(t));
}

function writeSet(ops: readonly JournalOp[], allowed: ReadonlySet<string>): string[] {
  return writtenPaths(ops).filter((p) => !allowed.has(p)).map((p) => `write outside the allowed set: ${p}`);
}

export async function checkIngest(c: IngestCheck): Promise<string[]> {
  const problems: string[] = [];
  // 1. The note standard, on everything written: know check, read from disk after apply.
  const index = c.files.notes();
  const findings = checkIndex(index, { resolves: (t) => c.vault.resolves(t) });
  const written = new Set([...c.notes.map((n) => n.rel), ...c.hubs]);
  const unfiled = new Set(c.notes.filter((n) => n.unfiled).map((n) => n.rel));
  for (const f of findings) {
    if (isTreeCode(f.code)) continue; // below, by its own rule
    const ours = written.has(f.path) || [...written].some((w) => f.message.includes(w));
    if (ours && !(f.code === "unfiled" && unfiled.has(f.path))) problems.push(`${f.path}: ${f.code}: ${f.message}`);
  }
  // 1b. The tree: nothing this change adds may be wrong, except what the brief only reports (#117).
  const before = new Set(c.treeBefore.map((f) => `${f.code} ${f.path}`));
  const asked = new Set(c.notes.filter((n) => n.unfiled && n.asked).map((n) => n.rel));
  for (const f of checkTree(index)) {
    if (f.code === "no-area" || before.has(`${f.code} ${f.path}`)) continue;
    // A parent that can be used again shows a folder that was wrong all along.
    if (f.code === "folder" && before.has(`parent ${f.path}`)) continue;
    if (f.code === "no-parent" && asked.has(f.path)) continue;
    problems.push(`${f.path}: ${f.code}: ${f.message}`);
  }
  // 2. Each note: written, dated, sourced, linking its areas and projects.
  for (const n of c.notes) {
    const text = readOrNull(c.files, n.rel);
    if (text === null) {
      problems.push(`note ${n.rel} is missing`);
      continue;
    }
    const split = splitFrontmatter(text);
    const d = parseFrontmatter(split.yaml).data ?? {};
    if (d["type"] !== "resource") problems.push(`${n.rel}: type isn't resource`);
    if (d["created"] !== c.runDate || d["updated"] !== c.runDate) problems.push(`${n.rel}: created/updated aren't the run date`);
    const source = section(split.body, "Sources") ?? "";
    if (!source.includes(`[[${c.archivedLinkTarget}]]`)) problems.push(`${n.rel}: sources section doesn't link the archived original`);
    for (const u of n.urls ?? c.urls) if (!source.includes(`<${u}>`)) problems.push(`${n.rel}: sources section doesn't list ${u}`);
    const related = section(split.body, "Related") ?? "";
    if (!n.targets.every((t) => related.includes(`[[${t}]]`))) problems.push(`${n.rel}: doesn't link every placement target`);
    for (const l of unresolved(c.vault, split)) problems.push(`${n.rel}: unresolved [[${l}]]`);
  }
  // 2b. Each fold: exactly the planned text, additive over the earlier version, sourced, and the earlier version kept.
  for (const f of c.folds ?? []) {
    const post = readOrNull(c.files, f.rel);
    if (post === null) { problems.push(`folded note ${f.rel} is missing`); continue; }
    if (post !== f.text) problems.push(`${f.rel}: the folded note isn't the planned text`);
    const before = c.pre.get(f.rel)?.toString("utf8") ?? f.original;
    if (before !== f.original) problems.push(`${f.rel}: changed between planning and applying the fold`);
    for (const p of checkAdditive((f.moved ?? []).reduce(relink, before), post)) problems.push(`${f.rel}: not additive: ${p}`);
    if (!(section(splitFrontmatter(post).body, "Sources") ?? "").includes(`[[${c.archivedLinkTarget}]]`)) problems.push(`${f.rel}: sources section doesn't link the archived original`);
    for (const l of unresolved(c.vault, splitFrontmatter(post))) problems.push(`${f.rel}: unresolved [[${l}]]`);
    const kept = readOrNull(c.files, f.archiveRel);
    if (kept !== f.archiveText) problems.push(`${f.archiveRel}: the earlier version wasn't kept as planned`);
  }
  // 2c. Each link-only change: exactly the planned text, over the note as planned against.
  for (const l of c.links ?? []) {
    if (readOrNull(c.files, l.rel) !== l.text) problems.push(`${l.rel}: the linked note isn't the planned text`);
    if (c.pre.get(l.rel)?.toString("utf8") !== l.original) problems.push(`${l.rel}: changed between planning and linking`);
  }
  // 3. Side asks exist.
  for (const a of c.askRels) if ((await c.files.hash(a)) === null) problems.push(`ask ${a} is missing`);
  // 4. Item state.
  if ((await c.files.hash(c.itemRel)) !== null) problems.push(`${c.itemName} is still in the capture folder`);
  if ((await c.files.hash(c.archivedRel)) !== c.itemSha) problems.push(`archived ${c.archivedRel} doesn't have the item's original hash`);
  const archivedMatches = c.vault.matches(c.archivedLinkTarget);
  if (archivedMatches.length !== 1 || archivedMatches[0] !== c.archivedRel) problems.push("the source link doesn't resolve to exactly the archived original");
  // 5. Exact diffs: each target is its pre-image plus one back-link per note, nothing else.
  for (const b of c.backlinks) {
    const pre = c.pre.get(b.relPath);
    if (!pre) continue;
    let expected = pre.toString("utf8");
    for (const slug of b.slugs) expected = addBacklink(expected, slug).content;
    const post = readOrNull(c.files, b.relPath) ?? "";
    if (post !== expected) problems.push(`${b.relPath}: the change isn't exactly one added back-link per new note`);
  }
  // 6. Write set.
  problems.push(...writeSet(c.ops, c.allowed));
  return problems;
}

export async function checkHold(c: HoldCheck): Promise<string[]> {
  const problems: string[] = [];
  if ((await c.files.hash(c.itemRel)) !== c.itemSha) problems.push(`${c.itemName} isn't in place with its original hash`);
  const asks = (await c.files.asks()).filter((a) => a.item === c.itemName && a.sha === c.itemSha);
  if (asks.length !== 1 || asks[0]?.rel !== c.askRel) problems.push(`expected exactly one open ask for ${c.itemName}, found ${String(asks.length)}`);
  problems.push(...writeSet(c.ops, c.allowed));
  return problems;
}
