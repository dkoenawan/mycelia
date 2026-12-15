// Per-item check (DES-016, REQ-024): runs after apply and before commit, and
// collects every problem. Any problem rolls the item back.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addBacklink } from "./backlinks.ts";
import { readIndex } from "../know/adapters/disk.ts";
import { checkIndex } from "../know/application/check.ts";
import { principlesOf } from "../know/domain/model.ts";
import { parseFrontmatter, splitFrontmatter } from "./frontmatter.ts";
import { sha256File, writtenPaths, type JournalOp } from "./journal.ts";
import { scanAsks } from "./asks.ts";
import { checkAdditive } from "./fold.ts";
import { relink } from "./principles.ts";
import { parseWikilinks, type VaultIndex } from "./vault.ts";

export interface CheckedNote {
  rel: string;
  slug: string;
  /** Filed in the resources root on purpose, with a branch ask. */
  unfiled: boolean;
  /** Area and project slugs the note links. */
  targets: readonly string[];
  /** The addresses its Sources must list, when they aren't the capture's. */
  urls?: readonly string[];
}

export interface IngestCheck {
  kind: "ingest";
  root: string;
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
  /** Hubs the transaction rewrote. */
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
  root: string;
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
  const abs = (rel: string): string => path.join(c.root, rel);
  // 1. The note standard, on everything written: know check, read from disk after apply.
  const index = readIndex(c.root);
  const findings = checkIndex(index, { resolves: (t) => c.vault.resolves(t) });
  const written = new Set([...c.notes.map((n) => n.rel), ...c.hubs]);
  const unfiled = new Set(c.notes.filter((n) => n.unfiled).map((n) => n.rel));
  for (const f of findings) {
    const ours = written.has(f.path) || [...written].some((w) => f.message.includes(w));
    if (ours && !(f.code === "unfiled" && unfiled.has(f.path))) problems.push(`${f.path}: ${f.code}: ${f.message}`);
  }
  // 2. Each note: written, dated, sourced, linking its areas and projects.
  for (const n of c.notes) {
    let text: string;
    try {
      text = await readFile(abs(n.rel), "utf8");
    } catch {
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
    const post = await readFile(abs(f.rel), "utf8").catch(() => null);
    if (post === null) { problems.push(`folded note ${f.rel} is missing`); continue; }
    if (post !== f.text) problems.push(`${f.rel}: the folded note isn't the planned text`);
    const before = c.pre.get(f.rel)?.toString("utf8") ?? f.original;
    if (before !== f.original) problems.push(`${f.rel}: changed between planning and applying the fold`);
    for (const p of checkAdditive((f.moved ?? []).reduce(relink, before), post)) problems.push(`${f.rel}: not additive: ${p}`);
    if (!(section(splitFrontmatter(post).body, "Sources") ?? "").includes(`[[${c.archivedLinkTarget}]]`)) problems.push(`${f.rel}: sources section doesn't link the archived original`);
    for (const l of unresolved(c.vault, splitFrontmatter(post))) problems.push(`${f.rel}: unresolved [[${l}]]`);
    const kept = await readFile(abs(f.archiveRel), "utf8").catch(() => null);
    if (kept !== f.archiveText) problems.push(`${f.archiveRel}: the earlier version wasn't kept as planned`);
  }
  // 2c. Each link-only change: exactly the planned text, over the note as planned against.
  for (const l of c.links ?? []) {
    if ((await readFile(abs(l.rel), "utf8").catch(() => null)) !== l.text) problems.push(`${l.rel}: the linked note isn't the planned text`);
    if (c.pre.get(l.rel)?.toString("utf8") !== l.original) problems.push(`${l.rel}: changed between planning and linking`);
  }
  // 3. Side asks exist.
  for (const a of c.askRels) if ((await sha256File(abs(a))) === null) problems.push(`ask ${a} is missing`);
  // 4. Item state.
  if ((await sha256File(abs(c.itemRel))) !== null) problems.push(`${c.itemName} is still in the capture folder`);
  if ((await sha256File(abs(c.archivedRel))) !== c.itemSha) problems.push(`archived ${c.archivedRel} doesn't have the item's original hash`);
  const archivedMatches = c.vault.matches(c.archivedLinkTarget);
  if (archivedMatches.length !== 1 || archivedMatches[0] !== c.archivedRel) problems.push("the source link doesn't resolve to exactly the archived original");
  // 5. Exact diffs: each target is its pre-image plus one back-link per note, nothing else.
  for (const b of c.backlinks) {
    const pre = c.pre.get(b.relPath);
    if (!pre) continue;
    let expected = pre.toString("utf8");
    for (const slug of b.slugs) expected = addBacklink(expected, slug).content;
    const post = await readFile(abs(b.relPath), "utf8").catch(() => "");
    if (post !== expected) problems.push(`${b.relPath}: the change isn't exactly one added back-link per new note`);
  }
  // 6. Write set.
  problems.push(...writeSet(c.ops, c.allowed));
  return problems;
}

export async function checkHold(c: HoldCheck): Promise<string[]> {
  const problems: string[] = [];
  if ((await sha256File(path.join(c.root, c.itemRel))) !== c.itemSha) problems.push(`${c.itemName} isn't in place with its original hash`);
  const asks = (await scanAsks(c.root)).filter((a) => a.item === c.itemName && a.sha === c.itemSha);
  if (asks.length !== 1 || asks[0]?.rel !== c.askRel) problems.push(`expected exactly one open ask for ${c.itemName}, found ${String(asks.length)}`);
  problems.push(...writeSet(c.ops, c.allowed));
  return problems;
}
