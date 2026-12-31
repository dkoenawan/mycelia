// The tree of notes (#115): reading `parent`, what `know check` says about it, the hub
// lists that follow from it, and how `near`, `find` and `map` show it. All notes are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildNames, readIndex } from "../../src/notes/adapters/vault-files.ts";
import { KnowReader } from "../../src/notes/application/reader.ts";
import { checkIndex } from "../../src/notes/domain/check.ts";
import { NoteTree, parentSlug } from "../../src/notes/domain/tree.ts";
import { hub, know, resource } from "../helpers/know.ts";
import { note, tempVault } from "../helpers/vault.ts";

const R = "30-resources";
const SCOPE = "Covers the branch. Leaves out other branches.";
const AREA = { "20-areas/cooking.md": note("cooking", "Food at home") };
type Files = Record<string, string>;

/** Six levels: cooking > baking > bread > sourdough > starter-care > feeding-a-starter. */
const CHAIN: Files = {
  ...AREA,
  [`${R}/baking/baking.md`]: hub("baking", "", SCOPE, "cooking"),
  [`${R}/baking/bread/bread.md`]: hub("bread", "", SCOPE, "baking"),
  [`${R}/baking/bread/sourdough.md`]: resource("sourdough", { parent: "bread", desc: "Bread raised by a wild culture" }),
  [`${R}/baking/bread/starter-care.md`]: resource("starter-care", { parent: "sourdough", desc: "Keeping the culture alive" }),
  [`${R}/baking/bread/feeding-a-starter.md`]: resource("feeding-a-starter", { parent: "starter-care", desc: "Flour and water once a day" }),
};
const PATH = "cooking > baking > bread > sourdough > starter-care > feeding-a-starter";

function withVault<T>(files: Files, fn: (root: string) => T): T {
  const v = tempVault(files);
  try { return fn(v.root); } finally { v.done(); }
}
/** The four codes about a note's place in the tree, as `code:slug`. */
const treeFindings = (files: Files): string[] => withVault(files, (root) => {
  const vault = buildNames(root);
  return checkIndex(readIndex(root), { resolves: (t) => vault.resolves(t) }).filter((f) => ["parent", "no-parent", "no-area", "folder"].includes(f.code)).map((f) => `${f.code}:${path.basename(f.path, ".md")}`);
});
const messages = (files: Files): string => withVault(files, (root) => checkIndex(readIndex(root), { resolves: () => true }).map((f) => f.message).join("\n"));
const reader = (files: Files): KnowReader => withVault(files, (root) => new KnowReader(readIndex(root)));
/** A clean subject `baking` in the area, plus one note under test. */
const baking = (slug: string, text: string, more: Files = {}): Files => ({ ...AREA, [`${R}/baking/baking.md`]: hub("baking", "", SCOPE, "cooking"), [`${R}/baking/${slug}.md`]: text, ...more });

test("near shows a note six levels deep: its level, path, parent, and what is next to it and inside it", () => {
  const r = reader({ ...CHAIN, [`${R}/baking/bread/drying-a-starter.md`]: resource("drying-a-starter", { parent: "starter-care" }) });
  assert.equal(r.near("feeding-a-starter").text, ["feeding-a-starter, level 6", `path: ${PATH}`, "parent: starter-care", "next to it: drying-a-starter", "inside it: (none)"].join("\n"));
  assert.equal(r.near("starter-care").text, ["starter-care, level 5", "path: cooking > baking > bread > sourdough > starter-care", "parent: sourdough", "next to it: (none)", "inside it: drying-a-starter, feeding-a-starter"].join("\n"));
  assert.equal(r.near("cooking").text, ["cooking, level 1", "path: cooking", "parent: (none, an area is the top)", "next to it: (none)", "inside it: baking"].join("\n"));
});

test("find shows the path down to the parent of a note six levels deep", () => {
  assert.equal(reader(CHAIN).find("feeding").text, "feeding-a-starter | cooking > baking > bread > sourdough > starter-care | Flour and water once a day | name");
});

test("map goes from an area down to a note six levels deep, one step at a time, with counts", () => {
  const r = reader(CHAIN);
  assert.match(r.map().text, /^areas:\n {2}cooking: Food at home \(3 notes; subjects: baking\)\nalso: 0 project notes/);
  assert.equal(r.map("cooking").text, "cooking\n  baking: Hub for baking. (3 notes)");
  assert.equal(r.map("baking").text, "baking\n  bread: Hub for bread. (3 notes)");
  assert.equal(r.map("bread").text, "bread\n  sourdough: Bread raised by a wild culture (2 notes)");
  assert.equal(r.map("sourdough").text, "sourdough\n  starter-care: Keeping the culture alive (1 note)");
  assert.equal(r.map("starter-care").text, "starter-care\n  feeding-a-starter: Flour and water once a day");
  assert.equal(r.map("feeding-a-starter").text, "feeding-a-starter\n  (nothing inside)");
});

test("map counts the notes with no parent yet, and still finds a topic folder without a hub", () => {
  const r = reader({ [`${R}/baking/baking.md`]: hub("baking"), [`${R}/baking/bread/loaf.md`]: resource("loaf") });
  assert.equal(r.map().text, "subjects in no area yet:\n  baking: Hub for baking. (1 note; topics: bread)\nno parent yet: 2 notes\nalso: 0 project notes (use find)");
  assert.equal(r.map("baking").text, "baking\n  bread: bread (1 note)\nno parent yet: 2 notes");
});

test("lookups say so when the path stops before an area, and when the parent can't be used", () => {
  const files = { ...CHAIN, [`${R}/baking/baking.md`]: hub("baking"), [`${R}/baking/bread/loaf.md`]: resource("loaf", { parent: "ghost" }) };
  const r = reader(files);
  assert.match(r.near("sourdough").text, /^sourdough, no level yet\npath: \(no area\) > baking > bread > sourdough\nparent: bread\n/);
  assert.match(r.find("raised").text, /^sourdough \| \(no area\) > baking > bread \|/);
  assert.match(r.near("loaf").text, /^loaf, no level yet\nparent: \(not usable: \[\[ghost\]\] isn't .*\), in the folder baking\/bread\nnext to it: sourdough\n/);
  assert.match(r.find("loaf").text, /^loaf \| baking\/bread \|/);
});

test("a correction and a project are shown as outside the tree", () => {
  const r = reader({ ...CHAIN, [`${R}/baking/weigh-flour.md`]: resource("weigh-flour", { type: "feedback", kind: null }), "10-projects/oven.md": note("oven", "Build an oven") });
  assert.equal(r.near("weigh-flour").text, "weigh-flour, a correction from the operator, not in the tree");
  assert.equal(r.near("oven").text, "oven, a project, not in the tree");
  assert.doesNotMatch(r.near("baking").text, /weigh-flour/);
  assert.doesNotMatch(r.map("baking").text, /weigh-flour/);
});

test("check: a complete six-level chain has no finding", () => {
  assert.deepEqual(treeFindings(CHAIN), []);
});

test("check: no-parent is reported for a resource note and for a hub, an empty value included", () => {
  assert.deepEqual(treeFindings({ [`${R}/baking/baking.md`]: hub("baking"), [`${R}/baking/loaf.md`]: resource("loaf"), [`${R}/baking/bun.md`]: resource("bun", { parent: '""' }) }), ["no-parent:baking", "no-parent:bun", "no-parent:loaf"]);
});

test("check: a feedback note without a parent gives nothing", () => {
  assert.deepEqual(treeFindings(baking("weigh-flour", resource("weigh-flour", { type: "feedback", kind: null }))), []);
});

test("check: parent is reported when it is badly written: a list, no quotes, no brackets, a label, a heading or a folder", () => {
  for (const raw of ['["[[baking]]"]', "[[baking]]", '"baking"', '"[[baking|Baking]]"', '"[[baking#Scope]]"', '"[[baking/baking]]"', '"[[baking]] and [[cooking]]"']) {
    assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: raw }))), ["parent:loaf"], raw);
  }
  assert.equal(parentSlug({ parent: "[[baking]]" }), "baking");
  assert.equal(parentSlug({ parent: ["[[baking]]"] }), null);
  assert.equal(parentSlug(null), null);
});

test("check: parent is reported when the note doesn't exist, and when it is only an alias", () => {
  assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: "ghost" }))), ["parent:loaf"]);
  const levain = resource("starter", { parent: "baking" }).replace("type: resource", "type: resource\naliases: [levain]");
  assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: "levain" }), { [`${R}/baking/starter.md`]: levain })), ["parent:loaf"]);
});

test("check: parent is reported when two notes share the name", () => {
  assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: "bun" }), { [`${R}/baking/bun.md`]: resource("bun", { parent: "baking" }), "10-projects/bun.md": note("bun", "Sell buns") })), ["parent:loaf"]);
});

test("check: parent is reported when it isn't allowed: a project, a correction, the note itself, an area for a note, an unfiled note for a hub", () => {
  const more = { "10-projects/oven.md": note("oven", "Build an oven"), [`${R}/baking/weigh-flour.md`]: resource("weigh-flour", { type: "feedback", kind: null }) };
  for (const parent of ["oven", "weigh-flour", "loaf", "cooking"]) assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent }), more)), ["parent:loaf"], parent);
  assert.deepEqual(treeFindings({ [`${R}/loose.md`]: resource("loose"), [`${R}/baking/baking.md`]: hub("baking", "", SCOPE, "loose") }), ["parent:baking", "no-parent:loose"]);
});

test("check: every note of a loop is reported, and a note that leads into it only has no area", () => {
  const files = baking("a", resource("a", { parent: "b" }), { [`${R}/baking/b.md`]: resource("b", { parent: "c" }), [`${R}/baking/c.md`]: resource("c", { parent: "a" }), [`${R}/baking/d.md`]: resource("d", { parent: "a" }) });
  assert.deepEqual(treeFindings(files), ["parent:a", "parent:b", "parent:c", "no-area:d"]);
  assert.match(messages(files), /loop: a > b > c > a/);
  assert.match(reader(files).near("a").text, /not usable: the parents go round in a loop/);
});

test("check: no-area is reported below the note where the path stops, and not on that note", () => {
  const files = { ...CHAIN, [`${R}/baking/baking.md`]: hub("baking") };
  assert.deepEqual(treeFindings(files), ["no-parent:baking", "no-area:bread", "no-area:feeding-a-starter", "no-area:sourdough", "no-area:starter-care"]);
  assert.match(messages(files), /the path stops at \[\[baking\]\], before an area/);
});

test("check: folder follows the parent for each kind of note", () => {
  // A resource note belongs in its parent's folder.
  assert.deepEqual(treeFindings({ ...CHAIN, [`${R}/baking/loaf.md`]: resource("loaf", { parent: "sourdough" }) }), ["folder:loaf"]);
  assert.match(messages({ ...CHAIN, [`${R}/baking/loaf.md`]: resource("loaf", { parent: "sourdough" }) }), /belongs in 30-resources\/baking\/bread\/, because its parent is \[\[sourdough\]\]/);
  // A subject's hub has its own folder, directly in 30-resources.
  assert.deepEqual(treeFindings({ ...AREA, [`${R}/baking/baking.md`]: hub("baking", "", SCOPE, "cooking"), [`${R}/baking/bread/bread.md`]: hub("bread", "", SCOPE, "cooking") }), ["folder:bread"]);
  // A topic's hub has its own folder inside the subject, also under a note of that subject.
  assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: "baking" }), { [`${R}/baking/crust/crust.md`]: hub("crust", "", SCOPE, "loaf") })), []);
  assert.deepEqual(treeFindings(baking("loaf", resource("loaf", { parent: "baking" }), { [`${R}/crust/crust.md`]: hub("crust", "", SCOPE, "loaf") })), ["folder:crust"]);
  // Under an unfiled note, a note is unfiled too.
  const loose = { [`${R}/loose.md`]: resource("loose"), [`${R}/looser.md`]: resource("looser", { parent: "loose" }) };
  assert.deepEqual(treeFindings(loose), ["no-parent:loose", "no-area:looser"]);
  assert.deepEqual(treeFindings({ ...loose, [`${R}/baking/bun.md`]: resource("bun", { parent: "loose" }) }).filter((f) => f.startsWith("folder")), ["folder:bun"]);
});

test("the tree itself: levels, children and counts", () => {
  withVault(CHAIN, (root) => {
    const notes = readIndex(root).notes;
    const tree = new NoteTree(notes);
    const at = (slug: string) => { const n = notes.find((x) => x.slug === slug); assert.ok(n, slug); return n; };
    assert.deepEqual(["cooking", "baking", "bread", "sourdough", "starter-care", "feeding-a-starter"].map((s) => tree.levelOf(at(s))), [1, 2, 3, 4, 5, 6]);
    assert.equal(tree.countBelow(at("cooking")), 3, "hubs aren't counted");
    assert.deepEqual(tree.insideOf(at("sourdough")).map((n) => n.slug), ["starter-care"]);
  });
});

test("counting ends when a hub's parent sits in its own topic", () => {
  // The topic has no parent, so its folder's hub lists it, and that hub names a note inside the topic.
  const files = { [`${R}/baking/baking.md`]: hub("baking", "", SCOPE, "loaf"), [`${R}/baking/bread/bread.md`]: hub("bread"), [`${R}/baking/bread/loaf.md`]: resource("loaf") };
  assert.match(reader(files).map("baking").text, /bread: Hub for bread\. \(1 note\)/);
});

async function hubAfter(files: Files, rel: string): Promise<string> {
  const v = tempVault(files);
  try {
    await know(v.root, "hubs");
    const text = readFileSync(path.join(v.root, rel), "utf8");
    assert.match((await know(v.root, "hubs")).lines.at(-1) ?? "", / 0 created, 0 updated/, "a second run changes nothing");
    return text;
  } finally { v.done(); }
}

test("a hub lists the notes that name it, a note without a parent stays on its folder's list, and only the list changes", async () => {
  const before = hub("bread", "- [[stale]] — old", "The operator's own scope.", "baking");
  const files = {
    ...CHAIN, [`${R}/baking/bread/bread.md`]: before,
    [`${R}/baking/bread/loaf.md`]: resource("loaf", { desc: "No parent yet" }),
    [`${R}/baking/bread/bun.md`]: resource("bun", { desc: "Its parent is missing", parent: "ghost" }),
    [`${R}/baking/bread/weigh-flour.md`]: resource("weigh-flour", { type: "feedback", kind: null }),
  };
  assert.equal(await hubAfter(files, `${R}/baking/bread/bread.md`),
    before.replace("- [[stale]] — old", "- [[bun]] — Its parent is missing\n- [[loaf]] — No parent yet\n- [[sourdough]] — Bread raised by a wild culture"));
  // A note filed in the wrong folder is on the list of the hub it names, and only there.
  const misfiled = { ...CHAIN, [`${R}/baking/loaf.md`]: resource("loaf", { desc: "Shaped dough", parent: "bread" }) };
  assert.match(await hubAfter(misfiled, `${R}/baking/bread/bread.md`), /- \[\[loaf\]\] — Shaped dough/);
  assert.doesNotMatch(await hubAfter(misfiled, `${R}/baking/baking.md`), /loaf/);
});

test("a missing hub is created without a parent, and a note that already names it is on its list", async () => {
  const files = { [`${R}/baking/baking.md`]: hub("baking"), [`${R}/baking/loaf.md`]: resource("loaf", { desc: "Shaped dough", parent: "bread" }), [`${R}/baking/bread/bun.md`]: resource("bun") };
  const text = await hubAfter(files, `${R}/baking/bread/bread.md`);
  assert.doesNotMatch(text, /^parent:/m);
  assert.match(text, /- \[\[bun\]\].*\n- \[\[loaf\]\] — Shaped dough/);
});
