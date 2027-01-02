// #122: show a year, and save or sign off only the draft that was shown.
// The command line on a temp vault, with made-up goals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { EXIT, run, type CliDeps } from "../../src/goals/cli.ts";
import { REPO_ROOT } from "../../src/lib/paths.ts";
import { note, tempVault, type TempVault } from "../helpers/vault.ts";
import { FixedClock } from "./fakes.ts";

const DRAFT = "00-inbox/2027-goals.md";
const CURRENT = "01-vision/2027-goals.md";

const GARDEN = {
  mainGoals: [{ centre: "Grow vegetables", pillars: [{ name: "Planting", areas: ["home-environment"], actions: ["Draw a bed plan"] }, { name: "Soil", areas: [], actions: [] }] }],
  secondaryGoals: [{ text: "Learn to bake bread", areas: [] as string[] }],
};

interface View {
  year: number;
  state: string;
  code: string | null;
  mainGoals: unknown[];
  secondaryGoals: unknown[];
  notOnChart: string[];
  replaces: { signedOff: string | null; notOnChart: string[] } | null;
  warnings: string[];
  knownAreas: string[];
}

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function withVault(body: (v: TempVault) => Promise<void>): Promise<void> {
  const v = tempVault({ "20-areas/home-environment.md": note("home-environment", "Home"), "20-areas/career.md": note("career", "Career") });
  try {
    copyFileSync(path.join(REPO_ROOT, ".gitignore"), path.join(v.root, ".gitignore"));
    execFileSync("git", ["init", "-q"], { cwd: v.root });
    await body(v);
  } finally {
    v.done();
  }
}

async function goals(v: TempVault, args: string[], stdin: unknown = "", date = "2026-12-20"): Promise<Result> {
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    root: v.root, cwd: v.root, clock: new FixedClock(date),
    io: { out: (l) => out.push(l), err: (l) => err.push(l), readStdin: () => Promise.resolve(typeof stdin === "string" ? stdin : JSON.stringify(stdin)) },
  };
  const code = await run(args, deps);
  return { code, stdout: out.join("\n"), stderr: err.join("\n") };
}

async function shown(v: TempVault): Promise<View> {
  const r = await goals(v, ["show", "2027"]);
  assert.equal(r.code, EXIT.ok, r.stderr);
  return JSON.parse(r.stdout) as View;
}

/** Every file of the vault's goal folders, with its text, to show that nothing changed. */
function files(v: TempVault): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(v.root, { recursive: true, withFileTypes: true })) {
    const p = path.join(e.parentPath, e.name);
    if (e.isFile() && !p.includes(`${path.sep}.git${path.sep}`)) out[path.relative(v.root, p)] = readFileSync(p, "utf8");
  }
  return out;
}

const draft = (body: string): string => `---\nname: 2027-goals\ndescription: x\ntype: vision\nyear: 2027\nstatus: draft\ncreated: 2026-12-01\nupdated: 2026-12-01\n---\n\n# 2027 goals\n\n${body}`;
const signed = (body: string): string => draft(body).replace("status: draft", "status: signed-off\nsigned_off: 2026-12-20");

test("show prints a year with nothing saved as `none`, with the areas there are", () => withVault(async (v) => {
  const before = files(v);
  assert.deepEqual(await shown(v), {
    year: 2027, state: "none", code: null, mainGoals: [], secondaryGoals: [], notOnChart: [], replaces: null, warnings: [], knownAreas: ["career", "home-environment"],
  });
  assert.deepEqual(files(v), before);
}));

test("show prints the draft if there is one, with a code made from the whole note", () => withVault(async (v) => {
  assert.equal((await goals(v, ["save-draft", "2027"], GARDEN)).code, EXIT.ok);
  const view = await shown(v);
  assert.equal(view.state, "draft");
  assert.deepEqual(view.mainGoals, GARDEN.mainGoals);
  assert.deepEqual(view.secondaryGoals, GARDEN.secondaryGoals);
  assert.equal(view.replaces, null);
  assert.equal(view.code, createHash("sha256").update(readFileSync(path.join(v.root, DRAFT))).digest("hex").slice(0, 12));
  v.write(DRAFT, `${readFileSync(path.join(v.root, DRAFT), "utf8")}\n`);
  assert.notEqual((await shown(v)).code, view.code);
}));

test("show prints the signed-off goals when there is no draft, without a code", () => withVault(async (v) => {
  v.write(CURRENT, signed("## Main goal: Grow vegetables\n\n### Pillar: Planting\n\n- Draw a bed plan Cadence: weekly\n\n## Changes\n\n- 2027-02-01: planted early\n"));
  const view = await shown(v);
  assert.equal(view.state, "signed-off");
  assert.equal(view.code, null);
  assert.equal(view.replaces, null);
  // Its change entries are carried over by a later sign-off, so they are not listed.
  assert.deepEqual(view.notOnChart, ["Draw a bed plan: Cadence: weekly"]);
}));

test("show lists what the note holds beyond goals, pillars, actions and areas, in note order", () => withVault(async (v) => {
  v.write(DRAFT, draft([
    "Written on a rainy day.", "",
    "## Main goal: Grow vegetables", "",
    "- Spring: seeds", "",
    "### Pillar: Planting", "",
    "Areas: [[home-environment|home]], [[career]]",
    "Notes: [[bed-plans]]", "",
    "- Draw a bed plan Cadence: weekly",
    "  - on squared paper",
    "- Sow peas Cadence: once Notes: [[peas]] ask a neighbour", "",
    "### By quarter", "",
    "- Q1: dig", "",
    "```", "a sketch", "```", "",
    "## Secondary goals", "",
    "- Learn to bake bread Areas: [[home-environment]] some day", "",
    "## Changes", "",
    "- 2027-02-01: planted early", "",
  ].join("\n")));
  const view = await shown(v);
  assert.deepEqual(view.mainGoals, [{ centre: "Grow vegetables", pillars: [{ name: "Planting", areas: ["home-environment", "career"], actions: ["Draw a bed plan", "Sow peas"] }] }]);
  assert.deepEqual(view.notOnChart, [
    "Written on a rainy day.",
    "- Spring: seeds",
    "Planting: Notes: [[bed-plans]]",
    "Draw a bed plan: Cadence: weekly",
    "- on squared paper",
    "Sow peas: Cadence: once Notes: [[peas]] ask a neighbour",
    "### By quarter",
    "- Q1: dig",
    "a sketch",
    "Learn to bake bread: Areas: [[home-environment]] some day",
    "Change on 2027-02-01: planted early",
  ]);
}));

test("show lists an area written without brackets, because no area is read from it", () => withVault(async (v) => {
  v.write(DRAFT, draft("## Main goal: Grow vegetables\n\n### Pillar: Planting\n\nAreas: home-environment\n"));
  assert.deepEqual((await shown(v)).notOnChart, ["Planting: Areas: home-environment"]);
}));

test("show says which signed-off goals a sign-off of the draft would archive", () => withVault(async (v) => {
  v.write(CURRENT, signed("## Main goal: Grow herbs\n\n### Pillar: Pots\n\n- Buy pots Cadence: monthly\n"));
  assert.equal((await goals(v, ["save-draft", "2027"], GARDEN)).code, EXIT.ok);
  const view = await shown(v);
  assert.equal(view.state, "draft");
  assert.deepEqual(view.replaces, { signedOff: "2026-12-20", notOnChart: ["Buy pots: Cadence: monthly"] });
}));

test("show gives the warnings in the words the other commands print", () => withVault(async (v) => {
  const pillars = Array.from({ length: 9 }, (_, i) => ({ name: `Bed ${i + 1}`, areas: i === 0 ? ["orchard"] : [], actions: [] }));
  const saved = await goals(v, ["save-draft", "2027"], { mainGoals: [{ centre: "Grow vegetables", pillars }] });
  const printed = saved.stdout.split("\n").filter((l) => l.includes(": warning: ")).map((l) => l.replace(`${DRAFT}: warning: `, ""));
  const view = await shown(v);
  assert.equal(view.warnings.length, 2);
  assert.match(view.warnings[0] ?? "", /9 pillars, above the chart's 8/);
  assert.match(view.warnings[1] ?? "", /"orchard", which has no note in 20-areas\//);
  assert.deepEqual(view.warnings, printed);
}));

test("show refuses a note with errors, for another year or in the wrong state, with the reason", () => withVault(async (v) => {
  const cases: [string, string, RegExp][] = [
    [DRAFT, draft("## Main goal: Grow vegetables\n\n### Pillar:\n"), /00-inbox\/2027-goals\.md has errors/],
    [DRAFT, draft("## Secondary goals\n\n- Bake\n").replace("year: 2027", "year: 2026"), /is for year 2026, not 2027/],
    [DRAFT, signed("## Secondary goals\n\n- Bake\n"), /isn't a draft \(status: signed-off\)/],
    [CURRENT, draft("## Secondary goals\n\n- Bake\n"), /01-vision\/2027-goals\.md isn't signed off \(status: draft\)/],
    [CURRENT, signed("nothing here\n"), /01-vision\/2027-goals\.md has errors/],
  ];
  for (const [rel, text, reason] of cases) {
    execFileSync("rm", ["-rf", path.join(v.root, DRAFT), path.join(v.root, CURRENT)]);
    v.write(rel, text);
    const r = await goals(v, ["show", "2027"]);
    assert.equal(r.code, EXIT.refused, r.stdout);
    assert.match(r.stderr, reason);
  }
}));

test("show needs a four-digit year and nothing else, or prints its usage and exits 2", () => withVault(async (v) => {
  for (const args of [["show"], ["show", "27"], ["show", "2027", "x"]]) {
    const r = await goals(v, args);
    assert.equal(r.code, EXIT.usage);
    assert.match(r.stderr, /usage: mycelia goals show <year>/);
  }
}));

test("show writes < as an escape, so its JSON can't end the script block of the page it is pasted into", () => withVault(async (v) => {
  const centre = "Grow </script><!-- <script> & \"more\"";
  await goals(v, ["save-draft", "2027"], { mainGoals: [{ centre }] });
  const r = await goals(v, ["show", "2027"]);
  assert.ok(!r.stdout.includes("<"));
  assert.deepEqual((JSON.parse(r.stdout) as View).mainGoals, [{ centre, pillars: [] }]);
}));
