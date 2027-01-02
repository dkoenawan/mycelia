// #122: the plugin's chart page draws everything from the JSON that `goals show`
// prints. The page's own script runs here on a few DOM methods; how it looks is
// checked in a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { showJson } from "../../src/goals/cli.ts";
import type { YearView } from "../../src/goals/domain/view.ts";
import { REPO_ROOT } from "../../src/lib/paths.ts";

const PAGE = readFileSync(path.join(REPO_ROOT, "plugin/skills/goals/chart.html"), "utf8");
const MARK = "PASTE THE JSON HERE";

class El {
  className = "";
  children: (El | string)[] = [];
  readonly tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  append(...c: (El | string)[]): void {
    this.children.push(...c);
  }
  get text(): string {
    return this.children.map((c) => (typeof c === "string" ? c : c.text)).join("|");
  }
  all(cls: string): El[] {
    return this.children.flatMap((c) => (typeof c === "string" ? [] : [...(c.className.split(" ").includes(cls) || c.tag === cls ? [c] : []), ...c.all(cls)]));
  }
}

function scripts(html: string): { type: string; text: string }[] {
  const out: { type: string; text: string }[] = [];
  const walk = (n: DefaultTreeAdapterTypes.ParentNode): void => {
    for (const c of n.childNodes) {
      if (!("childNodes" in c)) continue;
      if (c.nodeName === "script") out.push({ type: ("attrs" in c ? c.attrs : []).find((a) => a.name === "type")?.value ?? "", text: c.childNodes.map((t) => ("value" in t ? t.value : "")).join("") });
      walk(c);
    }
  };
  walk(parse(html));
  return out;
}

/** Paste `json` as the skill says, and run the page as a browser would read it. */
function draw(json: string): El {
  const [saved, code, ...more] = scripts(PAGE.replace(MARK, () => json));
  assert.ok(saved && code && more.length === 0, "the page has its two script blocks");
  const page = new El("main");
  const document = { createElement: (t: string) => new El(t), getElementById: (id: string) => (id === "saved" ? { textContent: saved.text } : page) };
  vm.runInNewContext(code.text, { document });
  return page;
}

const year = (v: Partial<YearView>): YearView => ({
  year: 2027, state: "draft", code: "3f9a1c20b7de", mainGoals: [], secondaryGoals: [], notOnChart: [], replaces: null, warnings: [], knownAreas: ["home-environment"], ...v,
});
const pillar = (name: string, actions: string[] = [], areas = ["home-environment"]) => ({ name, areas, actions });
const words = (e: El | undefined): string[] => (e?.children ?? []).map((c) => (typeof c === "string" ? c : c.text));

test("the page has one place to paste, and reaches no outside host", () => {
  assert.equal(PAGE.split(MARK).length, 2);
  assert.doesNotMatch(PAGE, /https?:|\/\/[a-z]|@import|url\(|innerHTML|insertAdjacentHTML|document\.write/);
});

test("a main goal is a block of pillars around the goal, and a block for each pillar in the same place", () => {
  const page = draw(showJson(year({ mainGoals: [{ centre: "Grow vegetables", pillars: [pillar("Soil", ["Test the soil", "Add compost"]), pillar("Planting"), pillar("Water"), pillar("Tools"), pillar("Harvest", ["Pick beans"])] }] })));
  const [middle, ...around] = page.all("block");
  assert.deepEqual(words(middle), ["Soil|home-environment", "Planting|home-environment", "Water|home-environment", "Tools|home-environment", "Grow vegetables", "Harvest|home-environment", "", "", ""]);
  assert.ok(middle?.className.includes("middle"));
  assert.equal(around.length, 8);
  assert.deepEqual(words(around[0]), ["Test the soil", "Add compost", "", "", "Soil|home-environment", "", "", "", ""]);
  assert.deepEqual(words(around[4]), ["Pick beans", "", "", "", "Harvest|home-environment", "", "", "", ""]);
  // 81 cells: the goal, 5 pillars twice, 3 actions, and the rest empty.
  assert.equal(page.all("cell").length, 81);
  assert.equal(page.all("empty").length, 81 - 1 - 10 - 3);
});

test("a pillar with no area, and an area without a note, are marked", () => {
  const page = draw(showJson(year({ mainGoals: [{ centre: "Grow vegetables", pillars: [pillar("Soil", [], []), pillar("Planting", [], ["home-environment", "orchard"])] }] })));
  assert.deepEqual(page.all("block")[0]?.all("miss").map((m) => m.text), ["no area yet", "orchard: no note yet"]);
  assert.equal(page.all("goal")[0]?.all("area").length, 0);
});

test("below the grids: what is beyond 8, the secondary goals, then what is not on the chart", () => {
  const page = draw(showJson(year({
    mainGoals: [{ centre: "Grow vegetables", pillars: [pillar("Soil", Array.from({ length: 9 }, (_, i) => `Step ${i + 1}`)), ...Array.from({ length: 7 }, (_, i) => pillar(`Bed ${i + 2}`)), pillar("Seeds", ["Swap seeds"])] }],
    secondaryGoals: [{ text: "Learn to bake bread", areas: ["home-environment"] }, { text: "Visit a farm", areas: [] }],
    notOnChart: ["Step 1: Cadence: weekly"],
  })));
  const after = page.children.slice(4).map((c) => (typeof c === "string" ? c : c.text));
  assert.deepEqual(after, [
    "Beyond the chart's 8: Grow vegetables", "Soil: Step 9|Seeds|home-environment|Swap seeds",
    "Secondary goals", "Learn to bake bread|home-environment|Visit a farm",
    "Also in your note, not on the chart", "Step 1: Cadence: weekly",
  ]);
});

test("the page says if the goals are a draft or signed off, and when nothing is saved", () => {
  const line = (v: Partial<YearView>): string => draw(showJson(year(v))).all("state")[0]?.text ?? "";
  assert.match(line({}), /^Draft\| 3f9a1c20b7de/);
  assert.equal(line({ state: "signed-off", code: null }), "Signed off");
  const none = draw(showJson(year({ state: "none", code: null })));
  assert.equal(none.text, "2027 goals|Nothing is saved for 2027 yet.");
});

test("goals that look like HTML stay text, also when they would end the script block", () => {
  const centre = "Grow </script><script>alert(1)</script><!-- <b>big</b> & \\u003c $& \"beans\"";
  assert.equal(draw(showJson(year({ mainGoals: [{ centre, pillars: [] }] }))).all("goal")[0]?.text, centre);
});

test("a page without readable goals says so", () => {
  assert.match(draw(MARK).text, /can't be read/);
});
