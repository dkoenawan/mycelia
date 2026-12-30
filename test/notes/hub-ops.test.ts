// hubOps, one function with two behaviours (#99, #102): a capture updates the hub of a
// note's own folder ("own"), a migration also the folders above it ("tree"). Every
// difference between the two has a test here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { vaultFiles } from "../../src/notes/adapters/vault-files.ts";
import { hubOps, type HubChange, type PlannedNote, type PlanOp } from "../../src/notes/index.ts";
import { hub, resource } from "../helpers/know.ts";
import { tempVault } from "../helpers/vault.ts";

const R = "30-resources";
const TODAY = "2026-12-03";
const OLD_CHILDREN = "- [[stale]] — not a note any more";

/** A planned note in `branch` ("" is unfiled). */
function planned(branch: string, slug: string): PlannedNote {
  const rel = [R, ...(branch === "" ? [] : [branch]), `${slug}.md`].join("/");
  return { rel, slug, branch, text: resource(slug, { desc: `about ${slug}` }), targets: [], unfiled: branch === "" };
}

function ops(files: Record<string, string>, change: HubChange): PlanOp[] {
  const v = tempVault(files);
  try { return hubOps(vaultFiles(v.root), change, TODAY); } finally { v.done(); }
}

const summary = (list: readonly PlanOp[]): string[] => list.map((o) => `${o.op} ${o.op === "move" ? o.src : o.path}`);
const textOf = (list: readonly PlanOp[], rel: string): string => {
  const o = list.find((x) => x.op !== "move" && x.path === rel);
  assert.ok(o !== undefined && o.op !== "move", `${rel} is written`);
  return o.content.toString();
};

/** Two levels, both hubs out of date, and an unrelated branch that is out of date too. */
const TWO_LEVELS = {
  [`${R}/baking/baking.md`]: hub("baking", OLD_CHILDREN),
  [`${R}/baking/bread/bread.md`]: hub("bread", OLD_CHILDREN),
  [`${R}/baking/bread/loaf.md`]: resource("loaf", { desc: "shaping a loaf" }),
  [`${R}/garden/garden.md`]: hub("garden", OLD_CHILDREN),
};

test("folders looked at: own is only the note's folder, tree is that folder and the ones above", () => {
  const added = [planned("baking/bread", "crust")];
  const own = ops(TWO_LEVELS, { added, reach: "own" });
  assert.deepEqual(summary(own), [`modify ${R}/baking/bread/bread.md`]);
  const tree = ops(TWO_LEVELS, { added, reach: "tree" });
  assert.deepEqual(summary(tree), [`modify ${R}/baking/baking.md`, `modify ${R}/baking/bread/bread.md`]);
  assert.equal(textOf(own, `${R}/baking/bread/bread.md`), hub("bread", "- [[crust]] — about crust\n- [[loaf]] — shaping a loaf"));
  assert.equal(textOf(tree, `${R}/baking/bread/bread.md`), textOf(own, `${R}/baking/bread/bread.md`));
});

test("folders looked at: an unfiled note touches no hub", () => {
  const added = [planned("", "loose")];
  assert.deepEqual(ops(TWO_LEVELS, { added, reach: "own" }), []);
  assert.deepEqual(ops(TWO_LEVELS, { added, reach: "tree" }), []);
});

test("folders looked at: tree includes the folder a note was removed from", () => {
  const tree = ops(TWO_LEVELS, { added: [planned("garden", "loaf")], removed: [`${R}/baking/bread/loaf.md`], reach: "tree" });
  assert.deepEqual(summary(tree), [`modify ${R}/baking/baking.md`, `modify ${R}/baking/bread/bread.md`, `modify ${R}/garden/garden.md`]);
});

test("missing hub: own never creates one, tree scaffolds it when the plan names no such branch", () => {
  const files = { [`${R}/baking/loaf.md`]: resource("loaf", { desc: "shaping a loaf" }) };
  const added = [planned("baking", "crust")];
  assert.deepEqual(ops(files, { added, reach: "own" }), []);
  const branches = [{ path: "garden", description: "Growing things.", scope: "Covers gardens." }];
  const tree = ops(files, { added, reach: "tree", branches });
  assert.deepEqual(summary(tree), [`create ${R}/baking/baking.md`]);
  const text = textOf(tree, `${R}/baking/baking.md`);
  assert.match(text, /^description: Hub for the baking branch\.$/m);
  assert.match(text, /^_Operator: say what this branch covers/m);
  assert.match(text, /start -->\n- \[\[crust\]\] — about crust\n- \[\[loaf\]\] — shaping a loaf\n<!--/);
});

test("missing hub: tree takes the description and scope from the plan's branch", () => {
  const branches = [{ path: "baking", description: "Bread and heat.", scope: "Covers baking. Leaves out cooking." }];
  const text = textOf(ops({}, { added: [planned("baking", "crust")], reach: "tree", branches }), `${R}/baking/baking.md`);
  assert.match(text, /^description: Bread and heat\.$/m);
  assert.match(text, /^scope: Covers baking\. Leaves out cooking\.$/m);
  assert.match(text, /^## Scope\n\nCovers baking\. Leaves out cooking\.$/m);
  assert.doesNotMatch(text, /_Operator:/);
});

test("folder not on disk yet: own leaves it out, tree adds it so its parent lists it", () => {
  const files = { [`${R}/baking/baking.md`]: hub("baking", OLD_CHILDREN) };
  const added = [planned("baking/bread", "crust")];
  assert.deepEqual(ops(files, { added, reach: "own" }), []);
  const tree = ops(files, { added, reach: "tree", branches: [{ path: "baking/bread", description: "Loaves.", scope: "Covers bread." }] });
  assert.deepEqual(summary(tree), [`modify ${R}/baking/baking.md`, `create ${R}/baking/bread/bread.md`]);
  assert.equal(textOf(tree, `${R}/baking/baking.md`), hub("baking", "- [[bread]] — Loaves."));
});

test("hubs written: one that is already right is left out, and a new one is written even when it lists nothing", () => {
  const current = { [`${R}/baking/baking.md`]: hub("baking", "- [[crust]] — about crust") };
  assert.deepEqual(ops(current, { added: [planned("baking", "crust")], reach: "own" }), []);
  assert.deepEqual(ops(current, { added: [planned("baking", "crust")], reach: "tree" }), []);
  const last = ops({ [`${R}/baking/loaf.md`]: resource("loaf") }, { added: [], removed: [`${R}/baking/loaf.md`], reach: "tree" });
  assert.deepEqual(summary(last), [`create ${R}/baking/baking.md`]);
  assert.match(textOf(last, `${R}/baking/baking.md`), /start -->\n_No notes yet\._\n<!--/);
});

test("a hub without markers is skipped in both", () => {
  const files = { ...TWO_LEVELS, [`${R}/baking/bread/bread.md`]: "---\nname: bread\ndescription: Written by hand.\ntype: hub\n---\n\nNo markers.\n" };
  const added = [planned("baking/bread", "crust")];
  assert.deepEqual(ops(files, { added, reach: "own" }), []);
  assert.deepEqual(summary(ops(files, { added, reach: "tree" })), [`modify ${R}/baking/baking.md`]);
});

test("removed notes: own still lists them, tree leaves them out", () => {
  const change = { added: [planned("baking/bread", "crust")], removed: [`${R}/baking/bread/loaf.md`] };
  assert.match(textOf(ops(TWO_LEVELS, { ...change, reach: "own" }), `${R}/baking/bread/bread.md`), /- \[\[crust\]\][^\n]*\n- \[\[loaf\]\]/);
  const tree = textOf(ops(TWO_LEVELS, { ...change, reach: "tree" }), `${R}/baking/bread/bread.md`);
  assert.match(tree, /\[\[crust\]\]/);
  assert.doesNotMatch(tree, /\[\[loaf\]\]/);
});

test("order: own keeps the order of the folders on disk, tree sorts the hub paths", () => {
  // Folder order puts `art` before `art-history`; path order compares `art/` with `art-`.
  const files = { [`${R}/art/art.md`]: hub("art", OLD_CHILDREN), [`${R}/art-history/art-history.md`]: hub("art-history", OLD_CHILDREN) };
  const added = [planned("art-history", "mosaics"), planned("art", "pigments")];
  assert.deepEqual(summary(ops(files, { added, reach: "own" })), [`modify ${R}/art/art.md`, `modify ${R}/art-history/art-history.md`]);
  assert.deepEqual(summary(ops(files, { added, reach: "tree" })), [`modify ${R}/art-history/art-history.md`, `modify ${R}/art/art.md`]);
});

test("order: tree puts a new parent first only when its path sorts first", () => {
  const branches = [{ path: "baking", description: "b", scope: "s" }];
  const create = (branch: string): string[] => summary(ops({}, { added: [planned(branch, "crust")], reach: "tree", branches }));
  assert.deepEqual(create("baking/bread"), [`create ${R}/baking/baking.md`, `create ${R}/baking/bread/bread.md`]);
  assert.deepEqual(create("baking/apples"), [`create ${R}/baking/apples/apples.md`, `create ${R}/baking/baking.md`]);
});

test("reads go through the port, so a file that disappears counts as missing", () => {
  const v = tempVault(TWO_LEVELS);
  try {
    const files = vaultFiles(v.root);
    const index = files.notes();
    rmSync(path.join(v.root, R, "baking/bread/bread.md"));
    const change = { added: [planned("baking/bread", "crust")] };
    assert.deepEqual(hubOps({ ...files, notes: () => index }, { ...change, reach: "own" }, TODAY), []);
    assert.ok(summary(hubOps(files, { ...change, reach: "tree" }, TODAY)).includes(`create ${R}/baking/bread/bread.md`));
  } finally { v.done(); }
});
