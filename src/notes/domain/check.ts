// `mycelia know check`: the note standard as code (ADR-0011). Pure: takes the
// index and a link resolver, returns findings. Report only, it changes nothing.
import { parseWikilinks, stripCode } from "./links.ts";
import {
  asKind, CODE_SECTIONS, HUB_END, HUB_SECTIONS, HUB_START, KIND_SECTIONS, MAX_L2_NOTES, NOTE_KINDS, NOTE_TYPES, OVERLAP_THRESHOLD,
  principlesOf, REQUIRED_FIELDS, type Finding, type FindingCode, type KnowIndex, type KnowNote,
} from "./model.ts";
import { branchDir, NoteTree } from "./tree.ts";

export interface CheckDeps {
  /** True when a wikilink target or `related` slug names a file in the vault (Obsidian's rule). */
  resolves(target: string): boolean;
}

const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const isHub = (n: KnowNote): boolean => str(n.fm?.["type"]) === "hub";

function aliasesOf(n: KnowNote): string[] {
  const a = n.fm?.["aliases"];
  return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
}

function headings(body: string): Set<string> {
  const out = new Set<string>();
  for (const line of stripCode(body).split("\n")) {
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m?.[1]) out.add(m[1].toLowerCase());
  }
  return out;
}

const STOP = new Set("the and for with that this are not its from into only what when how who which about than also but can has have was were will your you our their there them then they any all one two out use used using via per".split(" "));

/**
 * The words that say what a note covers: its name, description and the covers part of its scope.
 * What a scope leaves out, and the note that owns it, is the opposite of a claim, so it never
 * counts towards overlap; counting it made a note that named its sibling overlap that sibling (#66).
 */
export function words(n: KnowNote): Set<string> {
  const covers = str(n.fm?.["scope"]).split(/\bleaves out\b/i)[0] ?? "";
  const text = `${n.slug.replace(/-/g, " ")} ${str(n.fm?.["description"])} ${covers}`.toLowerCase();
  return new Set(text.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** Two notes of different types on one subject (the how-to and its explanation) are not one topic (#73). */
export function typesDiffer(a: KnowNote, b: KnowNote): boolean {
  // `concept` is what `explanation` was called before the types.
  const typeOf = (n: KnowNote): string | null => (n.fm?.["kind"] === "concept" ? "explanation" : asKind(n.fm?.["kind"]));
  const x = typeOf(a);
  const y = typeOf(b);
  return x !== null && y !== null && x !== y;
}

export function similarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared);
}

const quoted = (items: readonly string[]): string => items.map((s) => `"${s}"`).join(", ");

/** A hub's sections and markers; a resource note's own type's sections and no others. An untyped note has only the frontmatter finding. */
function checkSections(n: KnowNote, add: (code: FindingCode, p: string, msg: string) => void): void {
  const have = headings(n.body);
  const missingFrom = (required: readonly string[]): void => {
    const missing = required.map((s) => s.toLowerCase()).filter((s) => !have.has(s));
    if (missing.length > 0) add("sections", n.path, `missing section${missing.length === 1 ? "" : "s"}: ${quoted(missing)}`);
  };
  if (isHub(n)) {
    missingFrom(HUB_SECTIONS);
    if (!(n.body.includes(HUB_START) && n.body.indexOf(HUB_END) > n.body.indexOf(HUB_START))) add("sections", n.path, `hub is missing its generated-children markers (${HUB_START} … ${HUB_END})`);
    return;
  }
  const kind = asKind(n.fm?.["kind"]);
  if (str(n.fm?.["type"]) !== "resource" || !kind) return;
  missingFrom([...KIND_SECTIONS[kind].required, ...CODE_SECTIONS.required]);
  const allowed = new Set([...KIND_SECTIONS[kind].order, ...CODE_SECTIONS.required, ...CODE_SECTIONS.optional].map((s) => s.toLowerCase()));
  const foreign = [...have].filter((s) => !allowed.has(s));
  if (foreign.length > 0) add("sections", n.path, `not ${kind === "explanation" ? "an" : "a"} ${kind} section: ${quoted(foreign)} (another type's content belongs in its own note)`);
}

function checkNote(n: KnowNote, deps: CheckDeps, byName: Map<string, KnowNote[]>, add: (code: FindingCode, p: string, msg: string) => void): void {
  const fm = n.fm;
  if (fm === null) {
    add("frontmatter", n.path, n.fmError === null || n.fmError === "no frontmatter" ? "no frontmatter" : `frontmatter can't be read: ${n.fmError}`);
  } else {
    for (const f of REQUIRED_FIELDS) if (str(fm[f]) === "" && !(fm[f] instanceof Date)) add("frontmatter", n.path, `missing field \`${f}\``);
    if (str(fm["name"]) !== "" && str(fm["name"]) !== n.slug) add("frontmatter", n.path, `\`name\` is "${str(fm["name"])}" but the filename stem is "${n.slug}"`);
    const type = str(fm["type"]);
    if (type !== "" && !(NOTE_TYPES as readonly string[]).includes(type)) add("frontmatter", n.path, `unknown type "${type}"`);
    if (str(fm["scope"]) === "") add("scope", n.path, "missing `scope`: one line saying what it covers, and what it leaves out and which slug owns that");
    const rel = fm["related"];
    if (rel !== undefined && !(Array.isArray(rel) && rel.every((r) => typeof r === "string"))) add("related", n.path, "`related` must be a list of plain slugs");
    else for (const r of (rel) ?? []) {
      if (/\[\[|\]\]/.test(r)) add("related", n.path, `related entry "${r}" must be a plain slug, without [[ ]]`);
      else if (!deps.resolves(r)) add("related", n.path, `related slug "${r}" doesn't resolve to a note`);
    }
    const kind = str(fm["kind"]);
    if (kind !== "" && !asKind(kind)) add("frontmatter", n.path, `unknown kind "${kind}" (use ${NOTE_KINDS.join(", ")})`);
    else if (kind === "" && type === "resource") add("frontmatter", n.path, `missing field \`kind\` (${NOTE_KINDS.join(", ")})`);
    const al = fm["aliases"];
    if (al !== undefined && !(Array.isArray(al) && al.every((r) => typeof r === "string"))) add("frontmatter", n.path, "`aliases` must be a list of strings");
  }

  checkSections(n, add);

  const l1 = n.folders[0];
  const seen = new Set<string>();
  // A declared principle's note may not be written yet: that link marks something worth writing (#73).
  const open = new Set(principlesOf(fm).map((p) => p.toLowerCase()));
  for (const l of parseWikilinks(n.body)) {
    if (l.embed || seen.has(l.target.toLowerCase())) continue;
    seen.add(l.target.toLowerCase());
    if (!deps.resolves(l.target)) {
      if (!open.has(l.target.toLowerCase())) add("link", n.path, `[[${l.target}]] doesn't resolve to a note`);
      continue;
    }
    const slug = (l.target.split("/").pop() ?? l.target).replace(/\.md$/i, "").toLowerCase();
    const targets = (byName.get(slug) ?? []).filter((t) => t.kind === "resource" && t.folders[0] !== undefined);
    if (l1 !== undefined && targets.length > 0 && !targets.some((t) => t.folders[0] === l1)) {
      add("cross-branch", n.path, `[[${l.target}]] is in branch "${targets[0]?.folders[0] ?? ""}", not "${l1}"; link across branches with \`related:\``);
    }
  }
}

/** Each note's place in the tree. A note gets one finding for its parent or its path, and one for its folder. */
export function checkTree(index: Pick<KnowIndex, "notes">): Finding[] {
  const tree = new NoteTree(index.notes);
  const out: Finding[] = [];
  for (const n of index.notes) {
    const problem = tree.problemOf(n);
    if (problem !== null) { out.push({ code: "parent", path: n.path, message: problem }); continue; }
    if (tree.lacksParent(n)) { out.push({ code: "no-parent", path: n.path, message: 'no `parent`: name the broader note it sits inside, as parent: "[[slug]]"' }); continue; }
    if (tree.parentOf(n) === null) continue;
    const top = tree.pathOf(n)[0];
    if (top !== undefined && tree.levelOf(n) === null) out.push({ code: "no-area", path: n.path, message: `the path stops at [[${top.slug}]], before an area` });
    const folders = tree.folderOf(n);
    if (folders !== null && folders.join("/") !== n.folders.join("/")) out.push({ code: "folder", path: n.path, message: `belongs in ${branchDir(folders)}/, because its parent is [[${tree.parentOf(n)?.slug ?? ""}]]` });
  }
  return out;
}

export function checkIndex(index: KnowIndex, deps: CheckDeps): Finding[] {
  const findings: Finding[] = [];
  const add = (code: FindingCode, path: string, message: string): void => { findings.push({ code, path, message }); };
  const resources = index.notes.filter((n) => n.kind === "resource");

  // Names (and aliases) a link may use, across everything the index reads.
  const byName = new Map<string, KnowNote[]>();
  const push = (k: string, n: KnowNote): void => { byName.set(k, [...(byName.get(k) ?? []), n]); };
  for (const n of index.notes) {
    push(n.slug.toLowerCase(), n);
    for (const a of aliasesOf(n)) push(a.toLowerCase(), n);
  }
  const resolves = (t: string): boolean => deps.resolves(t) || byName.has(t.trim().toLowerCase());
  const d: CheckDeps = { resolves };

  for (const n of resources) checkNote(n, d, byName, add);
  findings.push(...checkTree(index));

  for (const [slug, notes] of [...byName].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const stems = notes.filter((n) => n.slug.toLowerCase() === slug);
    if (stems.length > 1 && stems.some((n) => n.kind === "resource")) {
      add("duplicate", stems[0]?.path ?? slug, `slug "${slug}" is used by ${stems.map((n) => n.path).join(", ")}`);
    }
  }

  const cands = resources.filter((n) => !isHub(n) && n.fm !== null);
  const sets = cands.map(words);
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i];
      const b = cands[j];
      if (!a || !b || typesDiffer(a, b)) continue;
      const s = similarity(sets[i] ?? new Set(), sets[j] ?? new Set());
      if (s >= OVERLAP_THRESHOLD) add("overlap", a.path, `likely overlaps ${b.path} (similarity ${s.toFixed(2)} ≥ ${OVERLAP_THRESHOLD}); one of them should own the topic`);
    }
  }

  for (const f of index.folders) {
    if (f.depth > 2) add("depth", f.path, "folder is deeper than L2 (30-resources/<subject>/<topic>/)");
    if (f.depth === 2) {
      const count = resources.filter((n) => n.folders.length === 2 && `30-resources/${n.folders.join("/")}` === f.path && !isHub(n)).length;
      if (count > MAX_L2_NOTES) add("crowded", f.path, `${count} notes, over the ${MAX_L2_NOTES} limit for an L2; split the topic`);
    }
  }
  for (const n of resources) {
    if (n.folders.length === 0) add("unfiled", n.path, "note is in the resources root; file it under a subject folder (or raise an ask for a new one)");
  }

  return findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}
