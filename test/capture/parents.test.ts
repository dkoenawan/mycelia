// New notes under a parent (#117), through the commands every channel runs. All notes are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DraftChange } from "../../src/capture/domain/outcome.ts";
import { FakeProvider } from "../../src/notes/adapters/fake.ts";
import { Journal } from "../../src/notes/adapters/journal.ts";
import { deps, hub, know, resource } from "../helpers/know.ts";
import { run as knowRun } from "../../src/know.ts";
import { BOOTSTRAP_AREA } from "../helpers/pipeline.ts";
import { staged, type Script } from "../helpers/staged.ts";
import { drafted, saved, world, type World } from "../helpers/world.ts";

const R = "30-resources";
const TEXT = "Plain words about bread, jars and seedlings for a made-up kitchen and garden. ".repeat(12);

/** Two areas, a project, and a chain from cooking down to starter-care, every note with a parent. */
const VAULT: Record<string, string> = {
  "20-areas/cooking.md": BOOTSTRAP_AREA("cooking", "Food at home"),
  "20-areas/gardening.md": BOOTSTRAP_AREA("gardening", "The garden"),
  "10-projects/bake-sale.md": BOOTSTRAP_AREA("bake-sale", "A sale of bread").replace("type: area", "type: project"),
  [`${R}/baking/baking.md`]: hub("baking", "- [[bread]]", "Covers baking.", "cooking"),
  [`${R}/baking/bread/bread.md`]: hub("bread", "- [[sourdough]]", "Covers bread.", "baking"),
  [`${R}/baking/bread/sourdough.md`]: resource("sourdough", { parent: "bread" }),
  [`${R}/baking/bread/starter-care.md`]: resource("starter-care", { parent: "sourdough" }),
  [`${R}/herbs/herbs.md`]: hub("herbs", "", "Covers herbs.", "gardening"),
  [`${R}/herbs/basil.md`]: resource("basil", { parent: "herbs" }),
};

const kitchen = (body: (w: World) => Promise<void>, files: Record<string, string> = {}): Promise<void> => world(body, { ...VAULT, ...files });

/** Save a capture and draft it with this script. */
async function draft(w: World, script: Script, title = "Kitchen", extra: string[] = []): Promise<{ id: string; draft: string }> {
  w.setModel(staged(script));
  const id = await saved(w, title, `${TEXT} ${title}`, extra);
  return { id, draft: await drafted(w, id) };
}
const approve = (w: World, d: { id: string; draft: string }): Promise<{ code: number; text: string }> => w.mycelia(["decide", "--approve", `${d.id}@${d.draft}`]);
const setParent = (w: World, d: { id: string; draft: string }, note: string, parent: string): Promise<{ code: number; text: string }> =>
  w.mycelia(["set-parent", `${d.id}@${d.draft}`, "--note", note, "--parent", parent]);

async function changes(w: World, id: string): Promise<DraftChange[]> {
  const s = await w.status(id);
  assert.ok(s.state === "ready", JSON.stringify(s));
  return s.draft.changes;
}
async function newNote(w: World, id: string, slug: string): Promise<Extract<DraftChange, { kind: "new" }>> {
  const n = (await changes(w, id)).find((c) => c.kind === "new" && c.slug === slug);
  assert.ok(n?.kind === "new", slug);
  return n;
}
const placeCalls = (w: World): number => w.model.requests.filter((r) => r.stage === "place").length;
const check = async (w: World): Promise<string[]> => (await know(w.v.root, "check")).lines.slice(0, -1);
const relatedLines = (text: string): string[] => (/^## Related\n\n([\s\S]*?)\n\n/m.exec(text)?.[1] ?? "").split("\n").filter((l) => l !== "");

const BROAD_AND_NARROW: Script = {
  topics: [{ title: "Hydrating a dough", kind: "how-to" }, { title: "Dough hydration" }],
  places: [{ parent: "topic 1", targets: [] }, { parent: "bread", targets: [] }],
};

test("one capture with a broad and a narrow idea: the narrow note is drafted and filed under the broad one, and status shows both paths", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, BROAD_AND_NARROW);
    assert.equal(placeCalls(w), 1);
    const list = (await w.mycelia(["status"])).text;
    assert.match(list, /new note dough-hydration in baking\/bread: .*\n {6}path: cooking > baking > bread > dough-hydration$/m);
    assert.match(list, /new note hydrating-a-dough in baking\/bread: .*\n {6}path: cooking > baking > bread > dough-hydration > hydrating-a-dough/);
    assert.match((await newNote(w, d.id, "hydrating-a-dough")).text, /^parent: "\[\[dough-hydration\]\]"$/m);
    assert.equal((await approve(w, d)).code, 0);
    const bread = w.read(`${R}/baking/bread/bread.md`);
    assert.ok(bread.includes("[[dough-hydration]]") && !bread.includes("[[hydrating-a-dough]]"), "the hub lists only what sits directly under it");
    assert.deepEqual(await check(w), []);
    const near = deps(w.v.root);
    await knowRun(["near", "hydrating-a-dough"], near);
    assert.ok(near.stdout.join("\n").includes("\npath: cooking > baking > bread > dough-hydration > hydrating-a-dough\n"), near.stdout.join("\n"));
  });
});

test("a capture naming one area: a parent under it, and neither the note nor the area links the other", async () => {
  await kitchen(async (w) => {
    const area = w.read("20-areas/cooking.md");
    const d = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "bread" }] }, "Scoring", ["--area", "cooking"]);
    const n = await newNote(w, d.id, "scoring-a-loaf");
    assert.deepEqual([n.path, n.parent, n.links, relatedLines(n.text)], [["cooking", "baking", "bread", "scoring-a-loaf"], "bread", [], []]);
    assert.equal((await approve(w, d)).code, 0);
    assert.equal(w.read("20-areas/cooking.md"), area);
    assert.deepEqual(await check(w), []);
  });
});

test("a capture naming an area while the model picks a parent elsewhere: it is asked once more, then the operator sees the choice", async () => {
  await kitchen(async (w) => {
    // The second answer moves under the area.
    let calls = 0;
    const base = staged({ topics: [{ title: "Drying seeds" }], places: [{ parent: "bread" }] });
    const better = staged({ topics: [{ title: "Drying seeds" }], places: [{ parent: "herbs" }] });
    w.model = new FakeProvider((req, n) => (req.stage === "place" && ++calls === 2 ? better(req, n) : base(req, n)));
    const id = await saved(w, "Seeds", TEXT, ["--area", "gardening"]);
    await drafted(w, id);
    assert.equal(calls, 2);
    assert.match(w.model.requests.filter((r) => r.stage === "place")[1]?.userPrompt ?? "", /its path cooking > baking > bread is under another area, and the capture names gardening/);
    assert.deepEqual((await newNote(w, id, "drying-seeds")).path, ["gardening", "herbs", "drying-seeds"]);
    // The same poor answer twice is kept: the area it named goes in Related.
    const stuck = await draft(w, { topics: [{ title: "Freezing dough" }], places: [{ parent: "bread" }] }, "Freezing", ["--area", "gardening"]);
    const n = await newNote(w, stuck.id, "freezing-dough");
    assert.deepEqual([placeCalls(w), n.path[0], n.links, relatedLines(n.text)], [2, "cooking", ["gardening"], ["- [[gardening]]"]]);
  });
});

test("a capture naming two areas and a project: the other area and the project are linked both ways, the note's own area isn't", async () => {
  await kitchen(async (w) => {
    w.setModel(staged({ topics: [{ title: "Herb bread" }], places: [{ parent: "bread" }] }));
    const id = await saved(w, "Herb bread", `${TEXT}\n\n[[cooking]] [[gardening]] [[bake-sale]]`);
    const d = { id, draft: await drafted(w, id) };
    const n = await newNote(w, id, "herb-bread");
    assert.deepEqual([placeCalls(w), n.links.toSorted(), relatedLines(n.text).toSorted()], [1, ["bake-sale", "gardening"], ["- [[bake-sale]]", "- [[gardening]]"]]);
    assert.equal((await approve(w, d)).code, 0);
    const links = (f: string): boolean => w.read(f).includes("[[herb-bread]]");
    assert.deepEqual([links("20-areas/gardening.md"), links("10-projects/bake-sale.md"), links("20-areas/cooking.md")], [true, true, false]);
    assert.deepEqual(await check(w), []);
  });
});

const NEW_PAGE: Script = {
  topics: [{ title: "Pickling cucumbers", kind: "how-to" }], places: [{ parent: "food preservation", targets: ["cooking"] }], pages: [{ name: "Food preservation", area: "cooking" }],
};
const PAGE = `${R}/food-preservation/food-preservation.md`;
const PICKLES = `${R}/food-preservation/pickling-cucumbers.md`;

test("an area with nothing suitable: the draft adds a subject page with its folder, and one approval files both", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, NEW_PAGE);
    const list = (await w.mycelia(["status"])).text;
    assert.match(list, /new page food-preservation, a new subject with its own folder: About food preservation\.\n {6}path: cooking > food-preservation\n {6}scope: Covers food preservation\. Leaves out cooking\./);
    assert.match(list, /path: cooking > food-preservation > pickling-cucumbers/);
    assert.deepEqual([w.has(PAGE), w.has(PICKLES)], [false, false]);
    const shown = (await changes(w, d.id)).find((c) => c.kind === "page");
    const ok = await approve(w, d);
    assert.match(ok.text, /landed, new: pickling-cucumbers, new page: food-preservation/);
    assert.equal(w.read(PAGE), shown?.text, "the page is filed as it was shown");
    for (const s of ['parent: "[[cooking]]"', "scope: Covers food preservation. Leaves out cooking.", "- [[pickling-cucumbers]] — "]) assert.ok(w.read(PAGE).includes(s), s);
    const area = w.read("20-areas/cooking.md");
    assert.ok(area.includes("- [[food-preservation]]") && !area.includes("[[pickling-cucumbers]]"), "the area links the subject, not the note");
    assert.deepEqual(await check(w), []);
    assert.equal(w.git("status", "--porcelain"), "");
    const s = await w.status(d.id);
    assert.deepEqual(s.state === "landed" ? [s.notes, s.pages] : s, [["pickling-cucumbers"], ["food-preservation"]]);
  });
});

test("a new page can't take the name of a note or an area, or sit under anything but an area", async () => {
  await kitchen(async (w) => {
    for (const [page, says] of [[{ name: "Basil", area: "cooking" }, /has this name already/], [{ name: "gardening", area: "cooking" }, /has this name already/], [{ name: "Jars", area: "bake-sale" }, /isn't an area/]] as const) {
      w.setModel(staged({ topics: [{ title: `On ${page.name}` }], places: [{ parent: page.name, targets: [] }], pages: [page] }));
      const id = await saved(w, `About ${page.name}`, `${TEXT} ${page.name}`);
      assert.equal((await w.mycelia(["draft"])).code, 1);
      const s = await w.status(id);
      assert.ok(s.state === "waiting" && says.test(s.lastFailure ?? ""), JSON.stringify(s));
      assert.equal(placeCalls(w), 2, "the model gets one more try");
      await w.mycelia(["decide", "--drop", id]);
    }
    assert.deepEqual(readdirSync(path.join(w.v.root, R)).toSorted(), ["README.md", "baking", "herbs"]);
  });
});

test("a proposed page that no note sits under isn't drafted", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { ...NEW_PAGE, places: [{ parent: "bread", targets: [] }] });
    assert.deepEqual((await changes(w, d.id)).map((c) => c.kind), ["new"]);
  });
});

test("parents that go round in a loop, or are an area, a project or a correction, fail the draft and write nothing", async () => {
  await kitchen(async (w) => {
    const bad: [Script["places"], RegExp][] = [
      [[{ parent: "topic 1", targets: [] }, { parent: "topic 0", targets: [] }], /round in a loop/],
      [[{ parent: "cooking", targets: [] }, { parent: "bread", targets: [] }], /is an area/],
      [[{ parent: "bake-sale", targets: [] }, { parent: "bread", targets: [] }], /can't be a parent/],
      [[{ parent: "weigh-flour", targets: [] }, { parent: "bread", targets: [] }], /can't be a parent/],
      [[{ parent: "no-such-note", targets: [] }, { parent: "bread", targets: [] }], /isn't the file name/],
    ];
    for (const [n, [places, says]] of bad.entries()) {
      w.setModel(staged({ topics: [{ title: "Proofing baskets" }, { title: "Dough scrapers" }], places: places ?? [] }));
      const id = await saved(w, `Bad ${String(n)}`, `${TEXT} ${String(n)}`);
      await w.mycelia(["draft"]);
      const s = await w.status(id);
      assert.ok(s.state === "waiting" && says.test(s.lastFailure ?? ""), JSON.stringify(s));
      await w.mycelia(["decide", "--drop", id]);
    }
  }, { [`${R}/baking/weigh-flour.md`]: resource("weigh-flour", { type: "feedback", kind: null }) });
});

test("a vault with no parents at all: captures keep working, and the note goes under a hub whose path reaches no area", async () => {
  const old = Object.fromEntries(Object.entries(VAULT).map(([f, t]) => [f, t.replace(/^parent: .*\n/m, "")]));
  await world(async (w) => {
    const before = await check(w);
    const d = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "bread" }] }, "Scoring", ["--area", "cooking"]);
    assert.equal(placeCalls(w), 1, "a parent that reaches no area yet is allowed");
    const n = await newNote(w, d.id, "scoring-a-loaf");
    assert.deepEqual([n.path, n.links], [["bread", "scoring-a-loaf"], ["cooking"]]);
    assert.equal((await approve(w, d)).code, 0);
    assert.ok(w.read("20-areas/cooking.md").includes("[[scoring-a-loaf]]"));
    assert.ok(w.read(`${R}/baking/bread/bread.md`).includes("[[scoring-a-loaf]]"));
    assert.deepEqual((await check(w)).filter((l) => !before.includes(l)), [`${R}/baking/bread/scoring-a-loaf.md: no-area: the path stops at [[bread]], before an area`]);
  }, old);
});

test("a note six levels deep is drafted with its whole path", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Feeding a starter", kind: "how-to" }], places: [{ parent: "starter-care", targets: [] }] });
    assert.match((await w.mycelia(["status"])).text, /path: cooking > baking > bread > sourdough > starter-care > feeding-a-starter/);
    assert.equal((await approve(w, d)).code, 0);
    assert.ok(w.has(`${R}/baking/bread/feeding-a-starter.md`));
    assert.deepEqual(await check(w), []);
  });
});

test("a how-to's shared explanation goes under the page that fits, else the first hub above the how-to, never the how-to itself", async () => {
  const script = (parent: string): Script => ({
    topics: [{ title: "Feeding a starter", kind: "how-to" }], places: [{ parent: "starter-care", targets: [] }], principles: [{ title: "Wild yeast" }], principlePlaces: [{ parent }],
  });
  for (const [named, above] of [["sourdough", "sourdough"], ["", "bread"], ["topic 0", "bread"], ["no-such-note", "bread"]] as const) {
    await kitchen(async (w) => {
      const d = await draft(w, script(named));
      assert.equal((await newNote(w, d.id, "wild-yeast")).parent, above, `named "${named}"`);
      assert.equal(placeCalls(w), 1);
      assert.equal((await approve(w, d)).code, 0);
      assert.deepEqual(await check(w), []);
    });
  }
});

test("a note that a capture is folded into keeps its parent", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Sourdough in winter" }], places: [{ decision: "fold", owner: "sourdough", addition: "It rises slower in the cold.", parent: "herbs" }] });
    assert.equal((await approve(w, d)).code, 0);
    assert.match(w.read(`${R}/baking/bread/sourdough.md`), /^parent: "\[\[bread\]\]"$/m);
    assert.deepEqual(await check(w), []);
  });
});

test("approving after the parent moved: the path it showed has changed, so nothing lands and it is drafted again", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Feeding a starter" }], places: [{ parent: "starter-care", targets: [] }] });
    const rel = `${R}/baking/bread/starter-care.md`;
    w.v.write(rel, w.read(rel).replace("[[sourdough]]", "[[bread]]"));
    const r = await approve(w, d);
    assert.equal(r.code, 1);
    assert.match(r.text, /NOT landed, the path of feeding-a-starter changed from cooking > baking > bread > sourdough > starter-care > feeding-a-starter to cooking > baking > bread > starter-care > feeding-a-starter/);
    assert.equal(w.has(`${R}/baking/bread/feeding-a-starter.md`), false);
    const again = await drafted(w, d.id);
    assert.notEqual(again, d.draft);
    assert.equal((await approve(w, { id: d.id, draft: again })).code, 0);
  });
});

test("approving after the parent was retired: nothing lands", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Feeding a starter" }], places: [{ parent: "starter-care", targets: [] }] });
    rmSync(path.join(w.v.root, R, "baking/bread/starter-care.md"));
    assert.match((await approve(w, d)).text, /NOT landed, the parent of feeding-a-starter can't be used any more/);
  });
});

test("approving after the parent was only reworded: it lands", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Feeding a starter" }], places: [{ parent: "starter-care", targets: [] }] });
    const rel = `${R}/baking/bread/starter-care.md`;
    w.v.write(rel, w.read(rel).replace("Text for How it works.", "New words on how it works.").replace(/^description: .*$/m, "description: Keeping a starter alive"));
    assert.equal((await approve(w, d)).code, 0);
    assert.deepEqual(await check(w), []);
  });
});

test("two waiting drafts that propose the same page: the second is drafted again once the first is filed, and finds it", async () => {
  await kitchen(async (w) => {
    const first = await draft(w, NEW_PAGE);
    const second = await draft(w, { ...NEW_PAGE, topics: [{ title: "Drying tomatoes", kind: "how-to" }] }, "Tomatoes");
    assert.equal((await approve(w, first)).code, 0);
    assert.match((await approve(w, second)).text, /NOT landed, a note named food-preservation exists now/);
    w.setModel(staged({ topics: [{ title: "Drying tomatoes", kind: "how-to" }], places: [{ parent: "food-preservation", targets: [] }] }));
    const again = await drafted(w, second.id);
    assert.match(w.model.requests.find((r) => r.stage === "place")?.userPrompt ?? "", /- food-preservation — cooking > food-preservation — /);
    assert.equal((await approve(w, { id: second.id, draft: again })).code, 0);
    const page = w.read(PAGE);
    assert.ok(page.includes("[[drying-tomatoes]]") && page.includes("[[pickling-cucumbers]]"));
    assert.deepEqual(await check(w), []);
  });
});

/** The sentences of a note: everything but what set-parent may change. */
const said = (text: string): string => text.replace(/^parent: .*\n/m, "").replace(/^related:\n(?: {2}- .*\n)+/m, "").replace(/^## Related\n\n[\s\S]*?\n\n/m, "").replace(/\[\[([^\]]+)\]\]/g, "$1");

test("set-parent: another path and another draft code, no sentence changes, and the old code can't be approved", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "sourdough", targets: ["cooking", "gardening"] }] });
    const before = await newNote(w, d.id, "scoring-a-loaf");
    const calls = w.model.requests.length;
    const r = await setParent(w, d, "scoring-a-loaf", "bread");
    assert.equal(r.code, 0, r.text);
    const next = new RegExp(`approve with ${d.id}@([0-9a-f]{12})`).exec(r.text)?.[1] ?? "";
    assert.match(r.text, /path: cooking > baking > bread > scoring-a-loaf/);
    assert.notEqual(next, d.draft);
    assert.equal(w.model.requests.length, calls, "no model call");
    const after = await newNote(w, d.id, "scoring-a-loaf");
    assert.equal(after.text, before.text.replace('parent: "[[sourdough]]"', 'parent: "[[bread]]"'));
    assert.match((await approve(w, d)).text, new RegExp(`refused, that draft is out of date: the current one is ${next}`));
    assert.equal(w.has(`${R}/baking/bread/scoring-a-loaf.md`), false);
    assert.equal((await approve(w, { id: d.id, draft: next })).code, 0);
    assert.deepEqual(await check(w), []);
  });
});

test("set-parent on a note with draft notes below it, into another subject: they go along, links and area lines follow, sentences stay", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, {
      topics: [{ title: "Hydrating a dough", kind: "how-to" }, { title: "Dough hydration" }, { title: "Weighing water" }],
      places: [{ parent: "topic 1", targets: ["cooking", "gardening"], neighbours: ["basil"] }, { parent: "bread", targets: ["cooking"], neighbours: ["sourdough"] }, { parent: "bread", targets: [] }],
      draft: (t) => (t === "Dough hydration" ? { leaves_out: [{ slug: "sourdough", what: "wild yeast" }] } : {}),
      principles: [{ title: "Gluten" }], principlePlaces: [{ parent: "bread" }],
    });
    const slugs = ["hydrating-a-dough", "dough-hydration", "weighing-water", "gluten"];
    const before = new Map(await Promise.all(slugs.map(async (s) => [s, await newNote(w, d.id, s)] as const)));
    const r = await setParent(w, d, "dough-hydration", "herbs");
    assert.equal(r.code, 0, r.text);
    const now = new Map(await Promise.all(slugs.map(async (s) => [s, await newNote(w, d.id, s)] as const)));
    for (const s of slugs) assert.equal(said(now.get(s)?.text ?? ""), said(before.get(s)?.text ?? "x"), s);
    assert.deepEqual(slugs.map((s) => now.get(s)?.folder), ["herbs", "herbs", "baking/bread", "baking/bread"]);
    assert.deepEqual(now.get("hydrating-a-dough")?.path, ["gardening", "herbs", "dough-hydration", "hydrating-a-dough"]);
    assert.deepEqual([before.get("hydrating-a-dough")?.links, now.get("hydrating-a-dough")?.links], [["gardening"], ["cooking"]]);
    const narrow = now.get("hydrating-a-dough")?.text ?? "";
    assert.ok(relatedLines(narrow).includes("- [[basil]]") && !narrow.includes("[[gluten]]") && /related:\n(?: {2}- .*\n)*? {2}- gluten\n/.test(narrow), narrow);
    assert.ok(now.get("dough-hydration")?.text.includes("(see sourdough)") && before.get("dough-hydration")?.text.includes("(see [[sourdough]])"));
    const s = await w.status(d.id);
    assert.equal((await approve(w, { id: d.id, draft: s.state === "ready" ? s.draft.id : "" })).code, 0);
    assert.deepEqual(await check(w), []);
  });
});

test("set-parent drops a subject page it leaves empty, and the question about a note that had no parent", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, NEW_PAGE);
    assert.equal((await setParent(w, d, "pickling-cucumbers", "herbs")).code, 0);
    assert.deepEqual((await changes(w, d.id)).map((c) => c.kind), ["new"]);
    const loose = await draft(w, { topics: [{ title: "Sharpening knives" }], places: [{ targets: [], proposed_branch: "tools" }] }, "Knives");
    assert.match((await w.mycelia(["status", loose.id])).text, /path: no parent yet/);
    assert.deepEqual((await changes(w, loose.id)).map((c) => c.kind), ["new", "ask"]);
    const r = await setParent(w, loose, "sharpening-knives", "[[baking]]");
    assert.equal(r.code, 0, r.text);
    assert.deepEqual((await changes(w, loose.id)).map((c) => c.kind), ["new"]);
  });
});

test("set-parent on a new subject page: a hub or a resource note is refused as its parent and the draft can still be approved, another area works", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, NEW_PAGE);
    const before = await w.status(d.id);
    for (const parent of ["baking", "sourdough", "pickling-cucumbers", "bake-sale", "no-such-note"]) {
      const r = await setParent(w, d, "food-preservation", parent);
      assert.deepEqual([r.code, r.text], [1, `refused: food-preservation is a new subject page, so it can only sit under an area, and ${parent} isn't one`]);
    }
    assert.deepEqual(await w.status(d.id), before, "the draft and its code are unchanged");
    assert.equal((await approve(w, d)).code, 0);
    assert.match(w.read(PAGE), /^parent: "\[\[cooking\]\]"$/m);
    assert.deepEqual(await check(w), []);
  });
  await kitchen(async (w) => {
    const d = await draft(w, NEW_PAGE);
    const r = await setParent(w, d, "food-preservation", "gardening");
    assert.equal(r.code, 0, r.text);
    const s = await w.status(d.id);
    assert.ok(s.state === "ready" && s.draft.id !== d.draft);
    assert.equal((await approve(w, { id: d.id, draft: s.draft.id })).code, 0);
    assert.match(w.read(PAGE), /^parent: "\[\[gardening\]\]"$/m);
    assert.deepEqual(await check(w), []);
  });
});

test("set-parent says why not: unknown capture, old code, unknown note, a parent that isn't allowed or doesn't exist, a loop, the same parent", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, BROAD_AND_NARROW);
    const broad = "dough-hydration";
    for (const [r, says] of [
      [await setParent(w, { id: "nothing", draft: "abc" }, broad, "herbs"), /refused: there is no such capture/],
      [await setParent(w, { id: d.id, draft: "000000000000" }, broad, "herbs"), new RegExp(`refused: that draft is out of date: the current one is ${d.draft}`)],
      [await setParent(w, d, "basil", "herbs"), /refused: the draft has no new note named basil: it has /],
      [await setParent(w, d, broad, "cooking"), /refused: dough-hydration can't sit under cooking: .*is an area/],
      [await setParent(w, d, broad, "bake-sale"), /can't be a parent/],
      [await setParent(w, d, broad, "no-such-note"), /isn't the file name/],
      [await setParent(w, d, broad, "hydrating-a-dough"), /round in a loop/],
      [await setParent(w, d, broad, broad), /its own parent/],
      [await setParent(w, d, broad, "bread"), /bread is the parent of dough-hydration already/],
    ] as const) assert.ok(r.code === 1 && says.test(r.text), r.text);
    assert.equal((await w.mycelia(["set-parent", `${d.id}@${d.draft}`, "--note", broad])).code, 2);
    const s = await w.status(d.id);
    assert.ok(s.state === "ready" && s.draft.id === d.draft, "nothing changed");
    assert.equal((await approve(w, d)).code, 0);
  });
});

test("a crash while a new page and its first note are filed leaves no page, note or folder, and the draft can still be approved", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, NEW_PAGE);
    const stateDir = path.join(w.v.root, ".state/ingest-inbox");
    const j = new Journal(w.v.root, stateDir);
    const txn = await j.begin({ run: "2026-10-12T07:00:00Z", item: `${d.id}.md`, itemSha: "0".repeat(64) }, [
      { op: "create", path: PICKLES, content: "half written" }, { op: "create", path: PAGE, content: "half written" }, { op: "create", path: `${R}/never.md`, content: "x" },
    ]);
    await j.apply(txn, (i) => { if (i === 1) throw new Error("kill"); }).catch(() => undefined);
    assert.deepEqual([w.has(PICKLES), w.has(PAGE)], [true, true]);
    assert.match((await w.mycelia(["set-parent", `${d.id}@${d.draft}`, "--note", "pickling-cucumbers", "--parent", "herbs"])).text, /a drafting run is in progress/, "nothing changes before the undo");
    const r = await approve(w, d);
    assert.equal(r.code, 0, r.text);
    assert.ok(w.read(PICKLES).includes("# ") && w.read(PAGE).includes("[[pickling-cucumbers]]"));
    // The undo on its own takes the folder away too.
    const txn2 = await j.begin({ run: "2026-10-12T08:00:00Z", item: "x.md", itemSha: "0".repeat(64) }, [{ op: "create", path: `${R}/jars/jar.md`, content: "x" }, { op: "create", path: `${R}/jars/jars.md`, content: "x" }]);
    await j.apply(txn2);
    await j.recover(() => false);
    assert.equal(w.has(`${R}/jars`), false);
    assert.deepEqual(await check(w), []);
  });
});

test("a draft made before notes had parents isn't filed: the capture is drafted again and needs a new approval", async () => {
  await kitchen(async (w) => {
    const d = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "bread", targets: [] }] });
    const file = path.join(w.v.root, ".state/capture/drafts", `${d.id}.md.json`);
    const old = JSON.parse(w.read(`.state/capture/drafts/${d.id}.md.json`)) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...old, version: 1 }));
    assert.equal((await w.status(d.id)).state, "waiting");
    assert.match((await approve(w, d)).text, /refused, it has no draft/);
    assert.equal((await approve(w, { id: d.id, draft: await drafted(w, d.id) })).code, 0);
  });
});

test("filing is refused and undone when the note would be in the wrong folder, or has no parent and no question about it", async () => {
  await kitchen(async (w) => {
    const edit = (id: string, change: (c: { asks: unknown[]; notes: { text: string }[] }) => void): void => {
      const rel = `.state/capture/drafts/${id}.md.json`;
      const d = JSON.parse(w.read(rel)) as { composed: { asks: unknown[]; notes: { text: string }[] } };
      change(d.composed);
      w.v.write(rel, JSON.stringify(d));
    };
    const folder = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "bread", targets: [] }] });
    edit(folder.id, (c) => { for (const n of c.notes) n.text = n.text.replace("[[bread]]", "[[herbs]]"); });
    assert.match((await approve(w, folder)).text, /NOT landed, 30-resources\/baking\/bread\/scoring-a-loaf\.md: folder: belongs in 30-resources\/herbs\//);
    const loose = await draft(w, { topics: [{ title: "Sharpening knives" }], places: [{ targets: [] }] }, "Knives");
    edit(loose.id, (c) => { c.asks = []; });
    assert.match((await approve(w, loose)).text, /NOT landed, 30-resources\/sharpening-knives\.md: no-parent: /);
    assert.deepEqual([w.has(`${R}/baking/bread/scoring-a-loaf.md`), w.has(`${R}/sharpening-knives.md`)], [false, false]);
  });
});

test("problems the tree had before never block a capture", async () => {
  await kitchen(async (w) => {
    mkdirSync(path.join(w.v.root, R, "baking"), { recursive: true });
    renameSync(path.join(w.v.root, R, "herbs/basil.md"), path.join(w.v.root, R, "baking/basil.md")); // wrong folder
    const before = await check(w);
    assert.ok(before.some((l) => l.includes(": folder: ")) && before.some((l) => l.includes(": parent: ")), before.join("\n"));
    const d = await draft(w, { topics: [{ title: "Scoring a loaf" }], places: [{ parent: "bread", targets: [] }] });
    assert.equal((await approve(w, d)).code, 0);
    assert.deepEqual(await check(w), before);
  }, { [`${R}/herbs/mint.md`]: resource("mint", { parent: "no-such-note" }) });
});
