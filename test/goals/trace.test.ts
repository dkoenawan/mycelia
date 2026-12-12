// #37: goal <-> vault traceability, end to end through the CLI on a temp vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, splitAction } from "../../src/goals/domain/parse.ts";
import { cells, checkLinks, proposeCells, slugify, unnamedCells } from "../../src/goals/domain/trace.ts";
import { EXIT, run, type CliDeps } from "../../src/goals/cli.ts";
import { note, tempVault } from "../helpers/vault.ts";
import { FixedClock } from "./fakes.ts";

const GOALS = [
  "---", "name: 2027-goals", "description: x", "type: vision", "year: 2027", "status: signed-off", "signed_off: 2026-12-20", "created: 2026-12-01", "updated: 2026-12-20", "---", "",
  "## Main goal: Run a marathon", "",
  "### Pillar: Endurance", "", "Areas: [[health]]", "Notes: [[running-guide]]", "",
  "- Run four times a week Cadence: weekly Notes: [[running-routine]]",
  "- Enter the autumn marathon Notes: [[autumn-marathon]], [[ghost]]",
  "- Log every run", "",
  "### Pillar: Strength", "", "Areas: [[career]]", "",
].join("\n");

const withServes = (name: string, serves: string[]): string => `---\nname: ${name}\ndescription: x\ntype: project\nserves: [${serves.map((s) => JSON.stringify(s)).join(", ")}]\ncreated: 2026-09-01\nupdated: 2026-09-01\n---\n`;

function setup() {
  return tempVault({
    "01-vision/2027-goals.md": GOALS,
    "10-projects/autumn-marathon.md": withServes("autumn-marathon", ["2027/endurance/enter-the-autumn-marathon"]),
    "20-areas/running-routine.md": note("running-routine", "x"),
    "30-resources/health/running-guide.md": withServes("running-guide", ["2027/endurance", "2027/strength/no-such-action"]),
  });
}

function cli(root: string): CliDeps & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { root, cwd: root, clock: new FixedClock("2026-12-20"), out, err, io: { out: (l) => out.push(l), err: (l) => err.push(l), readStdin: () => Promise.resolve("") } };
}

test("an action's Cadence and Notes are read, and stripped from its text", () => {
  assert.deepEqual(splitAction("Run four times a week Cadence: weekly Notes: [[a]], [[b|alias]]"), { text: "Run four times a week", cadence: "weekly", notes: ["a", "b"] });
  assert.deepEqual(splitAction("Log every run"), { text: "Log every run", cadence: null, notes: [] });
  assert.deepEqual(parse(GOALS).mainGoals[0]?.pillars[0]?.actions, ["Run four times a week", "Enter the autumn marathon", "Log every run"]);
});

test("cells: a pillar and each action get stable slug ids", () => {
  assert.deepEqual(cells(GOALS).map((c) => c.id), ["endurance", "endurance/run-four-times-a-week", "endurance/enter-the-autumn-marathon", "endurance/log-every-run", "strength"]);
});

test("proposeCells: the cells of pillars touching the areas", () => {
  assert.deepEqual(proposeCells(GOALS, ["career"]).map((c) => c.id), ["strength"]);
  assert.deepEqual(proposeCells(GOALS, ["sailing"]), []);
});

test("trace --cell lists its projects, routines and resources, through either link direction, and the missing", async () => {
  const v = setup();
  try {
    const c = cli(v.root);
    assert.equal(await run(["trace", "2027", "--cell", "endurance/enter-the-autumn-marathon"], c), EXIT.ok);
    assert.deepEqual(c.out.slice(1), ["  project: autumn-marathon", "  missing: ghost"]);
    const p = cli(v.root);
    await run(["trace", "2027", "--cell", "endurance"], p);
    assert.deepEqual(p.out.slice(1), ["  resource: running-guide"]);
    const r = cli(v.root);
    await run(["trace", "2027", "--cell", "endurance/run-four-times-a-week"], r);
    assert.match(r.out[0] ?? "", /, weekly$/);
    assert.deepEqual(r.out.slice(1), ["  area: running-routine"]);
  } finally { v.done(); }
});

test("trace --note finds a note's cells from either side", async () => {
  const v = setup();
  try {
    const c = cli(v.root);
    assert.equal(await run(["trace", "2027", "--note", "running-guide"], c), EXIT.ok);
    assert.match(c.out[0] ?? "", /serves 1 cell:/);
    assert.match(c.out[1] ?? "", /^endurance:/);
    const d = cli(v.root);
    await run(["trace", "2027", "--note", "autumn-marathon"], d);
    assert.match(d.out[1] ?? "", /^endurance\/enter-the-autumn-marathon:/);
  } finally { v.done(); }
});

test("trace: an unknown cell or note is refused; no signed-off note is refused", async () => {
  const v = setup();
  try {
    const c = cli(v.root);
    assert.equal(await run(["trace", "2027", "--cell", "nope"], c), EXIT.refused);
    assert.equal(await run(["trace", "2027", "--note", "nope"], c), EXIT.refused);
    assert.equal(await run(["trace", "2028"], c), EXIT.refused);
    assert.equal(await run(["trace", "2027", "--bogus", "x"], c), EXIT.usage);
  } finally { v.done(); }
});

test("links flags a link to a missing note and a serves naming no cell as errors, one-sided links as warnings", async () => {
  const v = setup();
  try {
    const c = cli(v.root);
    assert.equal(await run(["links", "2027"], c), EXIT.refused);
    const text = c.out.join("\n");
    assert.match(text, /error: line \d+ \(cell endurance\/enter-the-autumn-marathon\): links \[\[ghost\]\]/);
    assert.match(text, /error: running-guide \(serves 2027\/strength\/no-such-action\): .*no cell strength\/no-such-action/);
    assert.match(text, /warning: .*links \[\[running-routine\]\], which doesn't name this cell back/);
    assert.doesNotMatch(text, /running-guide.*doesn't/);
    assert.match(c.out.at(-1) ?? "", /checked 5 cells; 2 errors, 1 warning/);
  } finally { v.done(); }
});

test("links is clean when both sides agree", () => {
  const d = checkLinks(2027, cells(GOALS).slice(0, 1), [{ slug: "running-guide", kind: "resource", serves: ["2027/endurance"] }]);
  assert.deepEqual(d, []);
});

const goalsWith = (body: string[]): string => [...GOALS.split("\n").slice(0, 11), ...body].join("\n");

test("slugify keeps letters and digits of any script and drops Latin accents", () => {
  assert.equal(slugify("Run four times a week!"), "run-four-times-a-week");
  assert.equal(slugify("Café déjà vu"), "cafe-deja-vu");
  assert.equal(slugify("持久力"), "持久力");
  assert.equal(slugify("毎週 ガイド を 読む"), "毎週-ガイド-を-読む");
  assert.equal(slugify("ব্যায়াম"), "ব্যায়াম".normalize("NFC"));
  assert.equal(slugify("🏃 ✨"), "");
});

test("cells: a pillar and actions in a non-Latin script are traceable", () => {
  const text = goalsWith(["## Main goal: マラソン", "", "### Pillar: 持久力", "", "- 毎週走る Cadence: weekly", ""]);
  assert.deepEqual(cells(text).map((c) => c.id), ["持久力", "持久力/毎週走る"]);
  assert.deepEqual(unnamedCells(text), []);
});

test("links: a cell with no letter or digit is an error, not silently dropped", async () => {
  const v = tempVault({ "01-vision/2027-goals.md": goalsWith(["## Main goal: Run", "", "### Pillar: 🏃", "", "- Log runs", ""]) });
  try {
    const c = cli(v.root);
    assert.equal(await run(["links", "2027"], c), EXIT.refused);
    assert.match(c.out.join("\n"), /error: line \d+: pillar "🏃" has no letter or digit/);
  } finally { v.done(); }
});

test("a cell id two cells share is an error in links and refused by trace --cell", async () => {
  const text = goalsWith(["## Main goal: Run a marathon", "", "### Pillar: Health", "", "## Main goal: Lead a team", "", "### Pillar: Health", ""]);
  const v = tempVault({ "01-vision/2027-goals.md": text });
  try {
    const c = cli(v.root);
    assert.equal(await run(["links", "2027"], c), EXIT.refused);
    const out = c.out.join("\n");
    assert.match(out, /error: .*cell id health is shared by 2 cells \(lines \d+, \d+\)/);
    assert.equal(out.match(/shared by/g)?.length, 1);
    const t = cli(v.root);
    assert.equal(await run(["trace", "2027", "--cell", "health"], t), EXIT.refused);
    assert.match(t.err.join("\n"), /2 cells share the id health/);
  } finally { v.done(); }
});
