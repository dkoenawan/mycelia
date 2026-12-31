// Parents on existing notes through a plan (#116): `plan --parents`, then `apply`. All notes are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run } from "../../src/know.ts";
import { parsePlan, PLAN_REL, type MigrationPlan } from "../../src/migrate/model.ts";
import { FakeProvider } from "../../src/notes/adapters/fake.ts";
import { AgentItemError } from "../../src/notes/application/ports.ts";
import { sha256 } from "../../src/notes/index.ts";
import { hub, know, resource } from "../helpers/know.ts";
import { harness, snapshot } from "../helpers/migrate.ts";
import { ANSWERS, askedFor, OLD, suggesting } from "../helpers/old-vault.ts";
import { note, tempVault, type TempVault } from "../helpers/vault.ts";

const R = "30-resources";
type Files = Record<string, string>;

/** Run `know migrate …` with a scripted model. */
async function migrate(root: string, args: string[], fake: FakeProvider = suggesting(ANSWERS)): Promise<{ code: number; out: string; fake: FakeProvider }> {
  const h = harness(root, {}, { provider: () => fake });
  const code = await run(["migrate", ...args], h);
  return { code, out: [...h.stdout, ...h.stderr].join("\n"), fake };
}
async function inVault(files: Files, fn: (v: TempVault) => Promise<void>): Promise<void> {
  const v = tempVault(files);
  try { await fn(v); } finally { v.done(); }
}
const planText = (root: string): string => readFileSync(path.join(root, PLAN_REL), "utf8");
function planOf(root: string): MigrationPlan {
  const p = parsePlan(planText(root), new Set(["baking", "baking/bread", "herbs"]));
  assert.ok(p.ok, p.ok ? "" : p.problems.join("\n"));
  return p.plan;
}
function editPlan(root: string, fn: (t: string) => string): void {
  const before = planText(root);
  const after = fn(before);
  assert.notEqual(after, before, "the edit changed the plan");
  writeFileSync(path.join(root, PLAN_REL), after);
}
const parentIn = (text: string | undefined): string | undefined => /^parent: "\[\[(.*)\]\]"\r?$/m.exec(text ?? "")?.[1];
const treeLines = async (root: string): Promise<string[]> => (await know(root, "check")).lines.filter((l) => /: (parent|folder|no-parent|no-area): /.test(l));
/** A note with its parent line at the end of the frontmatter. */
const withParent = (text: string, parent: string): string => text.replace("\n---\n\n", `\nparent: "[[${parent}]]"\n---\n\n`);

test("the plan has one set-parent entry for each note and hub without a parent, from the top down, and none for a correction", async () => {
  await inVault(OLD, async (v) => {
    const before = snapshot(v.root);
    const r = await migrate(v.root, ["plan", "--parents"]);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(snapshot(v.root), before, "only the plan file is written");
    const plan = planOf(v.root);
    assert.equal(plan.version, 2);
    assert.deepEqual(plan.entries.map((e) => [e.slug, e.action, e.parent]), [
      ["baking", "set-parent", "cooking"], ["herbs", "set-parent", "gardening"], ["bread", "set-parent", "baking"], ["seed-trays", "set-parent", "herbs"],
      ["loaf", "set-parent", "bread"], ["sourdough", "set-parent", "bread"], ["starter-care", "set-parent", "sourdough"], ["feeding-a-starter", "set-parent", "starter-care"],
    ]);
    const entry = (slug: string): unknown => { const e = plan.entries.find((x) => x.slug === slug); return { to: e?.to, unlink: e?.unlink, left: e?.left_alone }; };
    assert.deepEqual(entry("loaf"), { to: "baking/bread", unlink: ["cooking"], left: undefined });
    assert.deepEqual(entry("seed-trays"), { to: "herbs", unlink: undefined, left: undefined });
    assert.deepEqual(entry("sourdough"), { to: undefined, unlink: ["cooking"], left: ["More on [[cooking]] in the area note."] }, "a link inside a sentence is listed as left alone");
    assert.deepEqual(plan.areas.map(({ slug, link, unlink, left_alone }) => ({ slug, link, unlink, left_alone })), [
      { slug: "cooking", link: ["baking"], unlink: ["loaf", "sourdough"], left_alone: ["- Read [[starter-care]] before a holiday."] },
      { slug: "gardening", link: ["herbs"], unlink: [], left_alone: undefined },
    ]);
  });
});

test("one model call with no tools suggests the parents, and it never sees a note's text", async () => {
  await inVault(OLD, async (v) => {
    const { fake } = await migrate(v.root, ["plan", "--parents"]);
    assert.equal(fake.requests.length, 1);
    const req = fake.requests[0];
    assert.deepEqual([req?.stage, req?.access], ["parents", { kind: "none" }]);
    assert.match(req?.userPrompt ?? "", /^starter-care \| baking \| note \| .* \| scope: /m);
    assert.match(req?.userPrompt ?? "", /^cooking \| Food at home$/m);
    for (const body of ["Text for", "holiday", "Cook more", "area note"]) assert.ok(!req?.userPrompt.includes(body), body);
    assert.ok(!req?.userPrompt.includes("weigh-flour"), "a correction isn't in the tree");
  });
});

test("a suggestion that can't be used is asked for once more, and then the note is left without a parent and named", async () => {
  const bad = { ...ANSWERS, loaf: "ghost", sourdough: "cooking", "starter-care": "feeding-a-starter", "feeding-a-starter": "starter-care", bread: "herbs" };
  await inVault(OLD, async (v) => {
    const fake = suggesting(bad, { ...ANSWERS, loaf: "ghost" });
    const r = await migrate(v.root, ["plan", "--parents"], fake);
    assert.equal(fake.requests.length, 2);
    assert.deepEqual(askedFor(fake.requests[1] ?? assert.fail()).sort(), ["bread", "feeding-a-starter", "loaf", "sourdough", "starter-care"]);
    const why = fake.requests[1]?.userPrompt ?? "";
    // It doesn't exist; an area holds only a subject's hub; a loop; another subject.
    for (const re of [/^loaf: .*isn't the file name/m, /^sourdough: .*is an area/m, /^starter-care: .*loop/m, /^bread: .*another subject/m]) assert.match(why, re);
    assert.match(r.out, /1 left without a parent.*\n {2}loaf \(no parent found: /);
    const loaf = planOf(v.root).entries.find((e) => e.slug === "loaf");
    assert.deepEqual([loaf?.action, loaf?.parent], ["keep", undefined]);
    assert.equal(planOf(v.root).entries.filter((e) => e.action === "set-parent").length, 7);
  });
});

test("a model that gives no answer leaves every note without a parent, and nothing is guessed", async () => {
  await inVault(OLD, async (v) => {
    const fake = new FakeProvider(() => { throw new AgentItemError("timed out"); });
    const r = await migrate(v.root, ["plan", "--parents"], fake);
    assert.equal(r.code, 0);
    assert.equal(fake.requests.length, 2);
    assert.match(r.out, /0 parent\(s\) to set[\s\S]*8 left without a parent/);
  });
});

test("apply sets the parents, files the unfiled note, moves the area links and keeps every earlier version", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const before = snapshot(v.root);
    const r = await migrate(v.root, ["apply"]);
    assert.equal(r.code, 0, r.out);
    const after = snapshot(v.root);
    const bread = `${R}/baking/bread`;
    const own = "\n## Related\n\n- [[cooking]]\n";
    assert.equal(after[`${bread}/loaf.md`], withParent(before[`${R}/baking/loaf.md`] ?? "", "bread").replace(own, "\n## Related\n\n"));
    assert.equal(after[`${bread}/sourdough.md`], withParent(before[`${bread}/sourdough.md`] ?? "", "bread").replace("- [[cooking]]\n- [[gardening]]", "- [[gardening]]"));
    assert.equal(after[`${bread}/starter-care.md`], withParent(before[`${R}/baking/starter-care.md`] ?? "", "sourdough"));
    assert.equal(after[`${bread}/feeding-a-starter.md`], withParent(before[`${R}/baking/feeding-a-starter.md`] ?? "", "starter-care"));
    assert.equal(after[`${R}/herbs/seed-trays.md`], withParent(before[`${R}/seed-trays.md`] ?? "", "herbs"));
    assert.equal(after[`${R}/baking/weigh-flour.md`], before[`${R}/baking/weigh-flour.md`]);
    for (const gone of ["baking/loaf", "baking/starter-care", "baking/feeding-a-starter", "seed-trays"]) assert.equal(after[`${R}/${gone}.md`], undefined, gone);
    // The area lists its subject. A note of another area stays, and so does a link in a sentence.
    assert.equal(after["20-areas/cooking.md"], before["20-areas/cooking.md"]?.replace("- [[loaf]]\n- [[sourdough]]\n", "").replace("holiday.\n", "holiday.\n- [[baking]]\n"));
    assert.equal(after["20-areas/gardening.md"], `${before["20-areas/gardening.md"] ?? ""}## Resources\n- [[herbs]]\n`);
    // Every changed file's earlier version is in the archive, byte for byte.
    for (const [rel, text] of Object.entries(before)) {
      if (after[rel] === text) continue;
      assert.equal(after[`40-archive/notes/${path.basename(rel, ".md")}-2026-12-03.md`], text, rel);
    }
    assert.deepEqual(await treeLines(v.root), []);
    assert.ok((await know(v.root, "hubs")).lines.at(-1)?.endsWith("0 created, 0 updated, 0 skipped"), "the hub lists were rebuilt");
    assert.match(after[`${R}/baking/bread/bread.md`] ?? "", /start -->\n- \[\[loaf\]\].*\n- \[\[sourdough\]\].*\n<!--/);
    assert.equal(parentIn(after[`${R}/baking/bread/bread.md`]), "baking", "a hub whose list changes too has both changes");
  });
});

test("a second apply changes nothing, and so does planning and applying again", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    await migrate(v.root, ["apply"]);
    const done = snapshot(v.root);
    const again = await migrate(v.root, ["apply"]);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /0 applied, 10 already done, 0 kept/);
    assert.deepEqual(snapshot(v.root), done);
    const replan = await migrate(v.root, ["plan", "--parents"]);
    assert.equal(replan.fake.requests.length, 0);
    assert.deepEqual([planOf(v.root).entries, planOf(v.root).areas.map((a) => [a.link, a.unlink])], [[], [[[], []]]], "only the sentence left alone is still listed");
    assert.equal((await migrate(v.root, ["apply"])).code, 0);
    assert.deepEqual(snapshot(v.root), done);
  });
});

test("applying any one entry first doesn't block the rest, and the notes end the same", async () => {
  let want: Files = {};
  const notesOnly = (s: Files): Files => Object.fromEntries(Object.entries(s).filter(([p]) => !p.startsWith("40-archive/")));
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    await migrate(v.root, ["apply"]);
    want = notesOnly(snapshot(v.root));
  });
  // The last one: its parent isn't in its folder yet, so it is set and then goes along.
  for (const first of ["baking", "bread", "loaf", "sourdough", "starter-care", "seed-trays", "cooking"]) {
    await inVault(OLD, async (v) => {
      await migrate(v.root, ["plan", "--parents"]);
      const one = await migrate(v.root, ["apply", "--only", first]);
      assert.equal(one.code, 0, `${first}: ${one.out}`);
      const rest = await migrate(v.root, ["apply"]);
      assert.equal(rest.code, 0, `${first}: ${rest.out}`);
      const got = notesOnly(snapshot(v.root));
      if (first === "cooking") assert.deepEqual(got["20-areas/cooking.md"]?.split("\n").sort(), want["20-areas/cooking.md"]?.split("\n").sort());
      else assert.deepEqual(got, want, first);
    });
  }
});

test("an area line stays while the note's path doesn't reach the area", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    editPlan(v.root, (t) => t.replace(/(slug: baking\n[\s\S]*?action: )set-parent/, "$1keep"));
    const r = await migrate(v.root, ["apply"]);
    assert.equal(r.code, 0, r.out);
    const after = snapshot(v.root);
    assert.match(after["20-areas/cooking.md"] ?? "", /- \[\[loaf\]\]\n- \[\[sourdough\]\]\n/);
    assert.match(after[`${R}/baking/bread/loaf.md`] ?? "", /^- \[\[cooking\]\]$/m);
    assert.match(r.out, /area cooking: kept .*\[\[loaf\]\] stays/);
    // Once the subject has its parent, the same plan finishes the rest.
    editPlan(v.root, (t) => t.replace(/(slug: baking\n[\s\S]*?action: )keep/, "$1set-parent"));
    assert.equal((await migrate(v.root, ["apply"])).code, 0);
    assert.doesNotMatch(snapshot(v.root)["20-areas/cooking.md"] ?? "", /^- \[\[(loaf|sourdough)\]\]$/m);
    assert.doesNotMatch(snapshot(v.root)[`${R}/baking/bread/loaf.md`] ?? "", /\[\[cooking\]\]/);
  });
});

test("a move to another subject is refused with the reason, and nothing changes", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    editPlan(v.root, (t) => t.replace(/(slug: loaf\n[\s\S]*?parent: )bread\n {4}to: \S+/, "$1herbs"));
    const before = snapshot(v.root);
    const dry = await migrate(v.root, ["apply", "--dry-run"]);
    assert.match(dry.out, /WOULD BE BLOCKED: \[\[herbs\]\] would move it from the subject "baking" to 30-resources\/herbs/);
    const r = await migrate(v.root, ["apply", "--only", "loaf"]);
    assert.equal(r.code, 1);
    assert.match(r.out, /BLOCKED set-parent loaf: .*a move to another subject isn't supported/);
    assert.deepEqual(snapshot(v.root), before);
  });
});

test("the parent decides: a `to` that doesn't match it is refused", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    editPlan(v.root, (t) => t.replace(/(slug: loaf\n[\s\S]*?parent: )bread/, "$1baking"));
    const r = await migrate(v.root, ["apply", "--only", "loaf"]);
    assert.match(r.out, /BLOCKED set-parent loaf: .*`to` says baking\/bread, but its parent \[\[baking\]\] puts it in baking;/);
  });
});

test("a move inside a subject takes the notes below along, in one change", async () => {
  const files: Files = { ...OLD, [`${R}/baking/loaf.md`]: resource("loaf"), [`${R}/baking/scoring.md`]: resource("scoring", { parent: "loaf" }), [`${R}/baking/slashes.md`]: resource("slashes", { parent: "scoring" }) };
  await inVault(files, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const r = await migrate(v.root, ["apply", "--only", "loaf"]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /now in baking\/bread, with 2 note\(s\) below it/);
    const after = snapshot(v.root);
    for (const s of ["scoring", "slashes"]) {
      assert.equal(after[`${R}/baking/bread/${s}.md`], files[`${R}/baking/${s}.md`], `${s} keeps its bytes`);
      assert.equal(after[`${R}/baking/${s}.md`], undefined);
    }
  });
});

test("planning again keeps the parents the operator edited while the note is unchanged, and asks the model nothing", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const first = planText(v.root);
    const same = await migrate(v.root, ["plan", "--parents"]);
    assert.equal(same.fake.requests.length, 0);
    assert.equal(planText(v.root), first);
    editPlan(v.root, (t) => t.replace(/(slug: feeding-a-starter\n[\s\S]*?parent: )starter-care/, "$1sourdough").replace(/(slug: seed-trays\n[\s\S]*?action: )set-parent/, "$1keep"));
    // Another note in the hub's list doesn't change the hub's hash; a changed note is asked about again.
    v.write(`${R}/baking/baking.md`, (OLD[`${R}/baking/baking.md`] ?? "").replace("- [[loaf]]", "- [[loaf]]\n- [[bun]]"));
    v.write(`${R}/baking/loaf.md`, `${OLD[`${R}/baking/loaf.md`] ?? ""}One more line.\n`);
    const again = await migrate(v.root, ["plan", "--parents"], suggesting({ loaf: "baking" }));
    assert.deepEqual(again.fake.requests.map(askedFor), [["loaf"]]);
    const by = new Map(planOf(v.root).entries.map((e) => [e.slug, e]));
    assert.deepEqual([by.get("feeding-a-starter")?.parent, by.get("feeding-a-starter")?.why], ["sourdough", "[[sourdough]], set by the operator"]);
    assert.equal(by.get("seed-trays")?.action, "keep");
    assert.equal(by.get("loaf")?.parent, "baking");
  });
});

test("a hub can only have its parent set, and filing another note under it doesn't block that", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    v.write(`${R}/baking/bun.md`, resource("bun"));
    await know(v.root, "hubs");
    assert.equal((await migrate(v.root, ["apply", "--only", "baking"])).code, 0);
    editPlan(v.root, (t) => t.replace(/(slug: bread\n[\s\S]*?action: )set-parent/, "$1retire"));
    assert.match((await migrate(v.root, ["apply", "--only", "bread"])).out, /BLOCKED retire bread: .*a hub is generated/);
  });
});

test("a note or an area edited after the plan is refused, not overwritten", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const edited = `${OLD[`${R}/baking/loaf.md`] ?? ""}By hand.\n`;
    v.write(`${R}/baking/loaf.md`, edited);
    const r = await migrate(v.root, ["apply"]);
    assert.equal(r.code, 1);
    assert.match(r.out, /BLOCKED set-parent loaf: .*changed after the plan was made/);
    assert.equal(snapshot(v.root)[`${R}/baking/loaf.md`], edited);
  });
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    v.write("20-areas/gardening.md", note("gardening", "The garden", "By hand.\n"));
    assert.match((await migrate(v.root, ["apply"])).out, /BLOCKED area gardening: .*changed after the plan was made/);
    assert.equal(snapshot(v.root)["20-areas/gardening.md"], note("gardening", "The garden", "By hand.\n"));
  });
});

test("restoring the earlier version from the archive undoes an entry, and it can be applied again", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    await migrate(v.root, ["apply", "--only", "sourdough"]);
    v.write(`${R}/baking/bread/sourdough.md`, snapshot(v.root)["40-archive/notes/sourdough-2026-12-03.md"] ?? "");
    const r = await migrate(v.root, ["apply", "--only", "sourdough"]);
    assert.match(r.out, /1 applied/);
    assert.equal(parentIn(snapshot(v.root)[`${R}/baking/bread/sourdough.md`]), "bread");
  });
});

test("outside the changed lines a file keeps every byte: CRLF, comments, unusual order, a bad parent replaced", async () => {
  const crlf = (s: string): string => s.replace(/\n/g, "\r\n");
  const odd = '---\n# who wrote this\nscope: "Covers loaves: all of them"   # keep\ntype: resource\nupdated: 2026-09-01\nkind: explanation\ntags:\n- a\n-   b\nparent:   # to do\n  - ghost\nname: loaf\ndescription: >-\n  Folded\n  text\n\ncreated: 2026-09-01\n---\n\n## What it is\n\nA loaf.\t \n\n## Related\n\n- [[cooking]] \n- [[cooking]]\n  - under it\n- [[cooking|Food]]\n- [[cooking]]\n\n```\n- [[cooking]]\n```\n';
  const files: Files = {
    ...OLD, [`${R}/baking/bread/loaf.md`]: odd, [`${R}/baking/bread/sourdough.md`]: crlf(OLD[`${R}/baking/bread/sourdough.md`] ?? ""), "20-areas/cooking.md": crlf(OLD["20-areas/cooking.md"] ?? ""),
  };
  Reflect.deleteProperty(files, `${R}/baking/loaf.md`);
  await inVault(files, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    assert.deepEqual(planOf(v.root).entries.find((e) => e.slug === "loaf")?.left_alone, ["- [[cooking]]", "- [[cooking]]", "- [[cooking|Food]]"]);
    const r = await migrate(v.root, ["apply"]);
    assert.equal(r.code, 0, r.out);
    const after = snapshot(v.root);
    assert.equal(after[`${R}/baking/bread/loaf.md`], odd.replace("parent:   # to do\n  - ghost\n", 'parent: "[[bread]]"\n').replace("- [[cooking|Food]]\n- [[cooking]]\n", "- [[cooking|Food]]\n"));
    assert.equal(after[`${R}/baking/bread/sourdough.md`], crlf(withParent(OLD[`${R}/baking/bread/sourdough.md`] ?? "", "bread").replace("- [[cooking]]\n- [[gardening]]", "- [[gardening]]")));
    assert.equal(after["20-areas/cooking.md"], crlf((OLD["20-areas/cooking.md"] ?? "").replace("- [[loaf]]\n- [[sourdough]]\n", "").replace("holiday.\n", "holiday.\n- [[baking]]\n")));
  });
});

test("a version 1 plan is refused with `run plan again`", async () => {
  await inVault(OLD, async (v) => {
    v.write(PLAN_REL, "version: 1\nbranches: []\nentries: []\n");
    const r = await migrate(v.root, ["apply"]);
    assert.equal(r.code, 2);
    assert.match(r.out, /version 1, from an earlier Mycelia; run `plan` again/);
  });
});

test("the dry run shows each line that comes and goes, and writes and asks nothing", async () => {
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const before = snapshot(v.root, () => false);
    const r = await migrate(v.root, ["apply", "--dry-run"]);
    assert.equal(r.code, 0);
    assert.equal(r.fake.requests.length, 0);
    assert.deepEqual(snapshot(v.root, () => false), before);
    assert.match(r.out, /set-parent loaf .*\n {2}- - \[\[cooking\]\]\n {2}\+ parent: "\[\[bread\]\]"\n {2}keep the earlier version in 40-archive\/notes\/loaf-2026-12-03\.md\n {2}move 30-resources\/baking\/loaf\.md -> 30-resources\/baking\/bread\/loaf\.md/);
    assert.match(r.out, /area cooking .*\n {2}- - \[\[loaf\]\]\n {2}- - \[\[sourdough\]\]\n {2}\+ - \[\[baking\]\]/);
    assert.doesNotMatch(r.out, /BLOCKED/);
  });
});

// --- Rewrites and merges ------------------------------------------------------------

/** A tree with parents. Rewriting a note is scripted by the harness. */
const TREE: Files = {
  "20-areas/career.md": note("career", "Work"),
  [`${R}/baking/baking.md`]: hub("baking", "", "Covers baking.", "career"),
  [`${R}/baking/bread/bread.md`]: hub("bread", "", "Covers bread.", "baking"),
  [`${R}/baking/loaf.md`]: resource("loaf", { parent: "baking" }),
  [`${R}/baking/bun.md`]: resource("bun", { parent: "loaf" }),
  [`${R}/baking/scoring.md`]: resource("scoring", { parent: "loaf" }),
};
async function rewrite(entry: string, files: Files = TREE, slug = "loaf"): Promise<{ code: number; out: string; before: Files; after: Files; tree: string[]; models: number }> {
  let got;
  await inVault(files, async (v) => {
    await know(v.root, "hubs");
    const before = snapshot(v.root);
    const rel = `${R}/baking/${slug}.md`;
    v.write(PLAN_REL, `version: 2\nentries:\n  - slug: ${slug}\n    path: ${rel}\n    sha256: ${sha256(files[rel] ?? "")}\n${entry}`);
    const h = harness(v.root);
    const code = await run(["migrate", "apply"], h);
    got = { code, out: [...h.stdout, ...h.stderr].join("\n"), before, after: snapshot(v.root), tree: await treeLines(v.root), models: h.fake.requests.length };
  });
  return got ?? assert.fail();
}

test("a rewrite keeps the note's parent, and doesn't link the note to its own area again", async () => {
  const r = await rewrite("    action: rewrite\n    questions: []\n");
  assert.equal(r.code, 0, r.out);
  assert.notEqual(r.after[`${R}/baking/loaf.md`], r.before[`${R}/baking/loaf.md`]);
  assert.equal(parentIn(r.after[`${R}/baking/loaf.md`]), "baking");
  assert.doesNotMatch(r.after[`${R}/baking/loaf.md`] ?? "", /\[\[career\]\]/);
  assert.equal(r.after["20-areas/career.md"], r.before["20-areas/career.md"]);
  assert.deepEqual(r.tree, []);
});

test("a rewrite takes the parent the plan names, and one it can't have is refused before the model is asked", async () => {
  const files = { ...TREE, [`${R}/baking/rye.md`]: resource("rye", { parent: "baking" }) };
  const r = await rewrite("    action: rewrite\n    parent: bread\n    questions: []\n", files, "rye");
  assert.equal(r.code, 0, r.out);
  assert.equal(parentIn(r.after[`${R}/baking/bread/rye.md`]), "bread");
  assert.deepEqual(r.tree, []);
  for (const parent of ["career", "ghost", "bun"]) {
    const no = await rewrite(`    action: rewrite\n    parent: ${parent}\n    questions: []\n`);
    assert.equal(no.code, 1, parent);
    assert.equal(no.models, 0, parent);
    assert.deepEqual(no.after, no.before, parent);
  }
});

test("every note of a split takes the parent", async () => {
  const files = { ...TREE, [`${R}/baking/huge-note.md`]: resource("huge-note", { parent: "loaf" }) };
  const r = await rewrite("    action: split\n    questions: []\n", files, "huge-note");
  assert.equal(r.code, 0, r.out);
  const made = Object.keys(r.after).filter((p) => p.startsWith(`${R}/`) && r.after[p] !== r.before[p] && !p.endsWith("baking.md"));
  assert.equal(made.length, 2);
  for (const p of made) assert.equal(parentIn(r.after[p]), "loaf", p);
});

test("a merge gives the merged note's children its own parent, or the one the plan names, and the owner keeps its parent", async () => {
  const files = { ...TREE, [`${R}/baking/crust.md`]: resource("crust", { parent: "baking" }) };
  const own = await rewrite("    action: merge\n    merge_into: crust\n    questions: []\n", files);
  assert.equal(own.code, 0, own.out);
  const parents = (a: Files): (string | undefined)[] => ["bun", "scoring", "crust"].map((s) => parentIn(a[`${R}/baking/${s}.md`]));
  assert.deepEqual(parents(own.after), ["baking", "baking", "baking"]);
  assert.deepEqual(own.tree, []);
  const named = await rewrite("    action: merge\n    merge_into: crust\n    parent: crust\n    questions: []\n", files);
  assert.deepEqual(parents(named.after), ["crust", "crust", "baking"], named.out);
  // Merged into its own child: that child moves up.
  const up = await rewrite("    action: merge\n    merge_into: bun\n    questions: []\n");
  assert.equal(up.code, 0, up.out);
  assert.deepEqual(parents(up.after).slice(0, 2), ["baking", "baking"]);
});

// --- The crash gate ---------------------------------------------------------------

const CHILD = path.join(import.meta.dirname, "..", "helpers", "migrate-child.ts");

test("killing apply in the middle of an entry or an area step and running it again gives the uninterrupted vault", async () => {
  let want: Files = {};
  let steps = 0;
  await inVault(OLD, async (v) => {
    await migrate(v.root, ["plan", "--parents"]);
    const h = harness(v.root, {}, { onApplyStep: () => { steps++; } });
    assert.equal(await run(["migrate", "apply"], h), 0, h.stdout.join("\n"));
    want = snapshot(v.root);
  });
  assert.ok(steps > 20, String(steps));
  for (const k of [0, 3, Math.floor(steps / 3), Math.floor(steps / 2), steps - 4, steps - 2, steps - 1]) {
    await inVault(OLD, async (v) => {
      await migrate(v.root, ["plan", "--parents"]);
      const child = spawnSync(process.execPath, [CHILD, v.root, String(k)], { encoding: "utf8" });
      assert.equal(child.signal, "SIGKILL", child.stderr);
      assert.ok(existsSync(path.join(v.root, ".state/ingest-inbox/journal.json")));
      const r = await migrate(v.root, ["apply"]);
      assert.equal(r.code, 0, `killed at ${String(k)}\n${r.out}`);
      assert.deepEqual(snapshot(v.root), want, `killed at ${String(k)}`);
      assert.equal(existsSync(path.join(v.root, ".state/ingest-inbox/journal.json")), false);
    });
  }
});
