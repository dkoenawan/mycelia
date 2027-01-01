// Migrating notes that others name as parent (#115): a retire, a redirect or a move never
// leaves a parent that can't be used, and the hub lists follow. All notes are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { run } from "../../src/know.ts";
import { inboundFiles, linkTargets, retarget } from "../../src/migrate/links.ts";
import { renderPlan, type PlanEntry } from "../../src/migrate/model.ts";
import { sha256 } from "../../src/notes/index.ts";
import { hub, know, resource } from "../helpers/know.ts";
import { harness, snapshot } from "../helpers/migrate.ts";
import { note, tempVault } from "../helpers/vault.ts";

const R = "30-resources";
const SCOPE = "Covers the branch. Leaves out other branches.";
const LOAF = `${R}/baking/loaf.md`;
const FILES: Record<string, string> = {
  "20-areas/cooking.md": note("cooking", "Food at home"),
  [`${R}/baking/baking.md`]: hub("baking", "- [[loaf]]", SCOPE, "cooking"),
  [LOAF]: resource("loaf", { parent: "baking" }),
  [`${R}/baking/scoring.md`]: resource("scoring", { parent: "loaf", desc: "Cutting the crust" }),
  [`${R}/baking/bread/bread.md`]: hub("bread", "", SCOPE, "baking"),
};

/** Apply one entry for `loaf`. Returns the exit code, the output and the files before and after. */
async function apply(entry: Partial<PlanEntry>, files = FILES): Promise<{ code: number; out: string; before: Record<string, string>; after: Record<string, string>; tree: string[] }> {
  const v = tempVault(files);
  try {
    v.write(".state/know/migrate-plan.yaml", renderPlan({ version: 2, branches: [], areas: [], entries: [{ slug: "loaf", path: LOAF, sha256: sha256(readFileSync(path.join(v.root, LOAF))), action: "retire", why: "", ...entry }] }));
    await know(v.root, "hubs");
    const before = snapshot(v.root);
    const h = harness(v.root);
    const code = await run(["migrate", "apply"], h);
    const tree = (await know(v.root, "check")).lines.filter((l) => /: (parent|folder|no-parent|no-area): /.test(l));
    return { code, out: h.stdout.join("\n"), before, after: snapshot(v.root), tree };
  } finally { v.done(); }
}

test("a parent counts as a link to the note: it is listed and it can be pointed elsewhere", () => {
  const child = resource("scoring", { parent: "loaf" });
  assert.ok(linkTargets(child).includes("loaf"));
  assert.equal(retarget(child, "loaf", "bun"), child.replace("[[loaf]]", "[[bun]]"));
  const v = tempVault(FILES);
  try { assert.deepEqual(inboundFiles(v.root, "loaf", []), [`${R}/baking/baking.md`, `${R}/baking/scoring.md`]); } finally { v.done(); }
});

test("retiring a note that is only a parent gives its children its own parent", async () => {
  const r = await apply({});
  assert.equal(r.code, 0, r.out);
  assert.equal(r.after[`${R}/baking/scoring.md`], r.before[`${R}/baking/scoring.md`]?.replace("[[loaf]]", "[[baking]]"));
  assert.match(r.after[`${R}/baking/baking.md`] ?? "", /- \[\[scoring\]\] — Cutting the crust/);
  assert.deepEqual(r.tree, []);
});

test("retiring gives the children the parent the plan names, and other links still need a redirect", async () => {
  const files = { ...FILES, [`${R}/baking/crust.md`]: resource("crust", { parent: "baking" }) };
  const named = await apply({ parent: "crust" }, files);
  assert.equal(named.code, 0, named.out);
  assert.match(named.after[`${R}/baking/scoring.md`] ?? "", /^parent: "\[\[crust\]\]"$/m);
  const linked = await apply({}, { ...files, [`${R}/baking/bun.md`]: resource("bun", { parent: "baking", extra: "\nSee [[loaf]].\n" }) });
  assert.match(linked.out, /1 note links to \[\[loaf\]\] \(30-resources\/baking\/bun\.md\); set `redirect`/);
  assert.deepEqual(linked.after, linked.before);
});

test("retiring a note that has children and no parent of its own is blocked until the plan names one", async () => {
  const r = await apply({}, { ...FILES, [LOAF]: resource("loaf") });
  assert.equal(r.code, 1);
  assert.match(r.out, /1 note sits inside \[\[loaf\]\] \(30-resources\/baking\/scoring\.md\).*set `parent`/);
  assert.deepEqual(r.after, r.before);
});

test("retiring with a redirect gives the children the new parent, and the hub lists them", async () => {
  const r = await apply({ redirect: "baking" });
  assert.equal(r.code, 0, r.out);
  assert.match(r.after[`${R}/baking/scoring.md`] ?? "", /^parent: "\[\[baking\]\]"$/m);
  assert.match(r.after[`${R}/baking/baking.md`] ?? "", /- \[\[scoring\]\] — Cutting the crust/);
  assert.deepEqual(r.tree, []);
});

test("a redirect that would leave a parent that isn't allowed, or a loop, is rolled back", async () => {
  for (const redirect of ["cooking", "scoring", "bread"]) {
    const r = await apply({ redirect });
    assert.equal(r.code, 1, redirect);
    // An area can't hold a note; a child can't be its own parent; the topic is another folder.
    assert.match(r.out, redirect === "bread" ? /standard \(folder\): .*scoring/ : /standard \(parent\): .*scoring/, redirect);
    assert.deepEqual(r.after, r.before, redirect);
  }
});

test("a move that would leave a note outside its parent's folder is rolled back, and one without parents still lands", async () => {
  const refused = await apply({ action: "move", to: "baking/bread" });
  assert.match(refused.out, /standard \(folder\)/);
  assert.deepEqual(refused.after, refused.before);
  const old = Object.fromEntries(Object.entries(FILES).map(([p, t]) => [p, t.replace(/^parent: .*\n/m, "")]));
  const moved = await apply({ action: "move", to: "baking/bread" }, old);
  assert.equal(moved.code, 0, moved.out);
  assert.ok(moved.after[`${R}/baking/bread/loaf.md`]);
});

test("a problem with a parent that was there before doesn't block an entry", async () => {
  const r = await apply({ redirect: "baking" }, { ...FILES, [`${R}/baking/bun.md`]: resource("bun", { parent: "ghost" }) });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.tree.length, 1);
});
