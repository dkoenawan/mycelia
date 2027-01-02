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
    "Planting: Areas: [[home-environment|home]], [[career]]",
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

test("every word that saving the shown goals drops from the note was listed by show", () => withVault(async (v) => {
  const bodyOf = (text: string): string[] => (text.split(/^---$/m)[2] ?? "").match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const extra of [
    "```text compost ratio three to one\na sketch\n``` remember the peas",
    "```compost ratio three to one```",
    "~~~\nan open block",
    "Areas: [[home-environment#Greenhouse]]",
    "Areas: [[home-environment|the back yard]]",
    "# 2026 goals",
    "#### Later\n\n> quoted words\n\n1. numbered",
    "- Sow peas Notes: [[peas]] Cadence: odd order\n\tindented",
  ]) {
    const text = draft(`## Main goal: Grow vegetables\n\n### Pillar: Planting\n\n- Draw a bed plan\n\n${extra}\n`);
    v.write(DRAFT, text);
    const view = await shown(v);
    const r = await goals(v, ["save-draft", "2027", "--over", view.code ?? ""], view);
    assert.equal(r.code, EXIT.ok, r.stderr);
    const kept = new Set([...bodyOf(readFileSync(path.join(v.root, DRAFT), "utf8")), ...bodyOf(`---\n---\n${view.notOnChart.join("\n")}`)]);
    assert.deepEqual(bodyOf(text).filter((w) => !kept.has(w)), [], extra);
  }
}));

test("the note's own title isn't listed, however it is cased or spaced", () => withVault(async (v) => {
  v.write(DRAFT, draft("## Secondary goals\n\n- Bake\n").replace("# 2027 goals", "# 2027  Goals"));
  assert.deepEqual((await shown(v)).notOnChart, []);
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

test("show and a save write <, > and & as escapes, so neither a page nor a message can change the goals", () => withVault(async (v) => {
  const centre = "Grow </script><!-- <script> & > 3 &lt; \"more\"";
  const json = JSON.stringify({ mainGoals: [{ centre, pillars: [{ name: "Peas & beans", areas: ["orchard"] }] }] });
  // The machine is sent the three characters as escapes too.
  const sent = json.replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
  const saved = await goals(v, ["save-draft", "2027", "--over", "none"], sent);
  const r = await goals(v, ["show", "2027"]);
  assert.equal(saved.stdout, r.stdout);
  assert.doesNotMatch(r.stdout, /[<>&]/);
  const view = JSON.parse(r.stdout) as View;
  assert.deepEqual(view.mainGoals, [{ centre, pillars: [{ name: "Peas & beans", areas: ["orchard"], actions: [] }] }]);
  assert.match(view.warnings[0] ?? "", / > pillar "Peas & beans"/);
}));

// --- saving over, and signing off, only the draft that was shown ------------

const OTHER = { mainGoals: [{ centre: "Grow herbs" }] };

test("save-draft --over none saves a year's first draft and prints it as show does", () => withVault(async (v) => {
  v.write(CURRENT, signed("## Secondary goals\n\n- Bake\n"));
  const r = await goals(v, ["save-draft", "2027", "--over", "none"], GARDEN);
  assert.equal(r.code, EXIT.ok, r.stderr);
  assert.equal(r.stdout, (await goals(v, ["show", "2027"])).stdout);
  assert.equal((JSON.parse(r.stdout) as View).state, "draft");
}));

test("save-draft --over <code> replaces the draft with that code, and gives the next code", () => withVault(async (v) => {
  const first = JSON.parse((await goals(v, ["save-draft", "2027", "--over", "none"], GARDEN)).stdout) as View;
  const r = await goals(v, ["save-draft", "2027", "--over", first.code ?? ""], OTHER);
  assert.equal(r.code, EXIT.ok, r.stderr);
  const second = JSON.parse(r.stdout) as View;
  assert.deepEqual(second.mainGoals, [{ centre: "Grow herbs", pillars: [] }]);
  assert.notEqual(second.code, first.code);
}));

test("save-draft --over exits 3 and changes nothing when the draft isn't the one that was shown", () => withVault(async (v) => {
  const gone = await goals(v, ["save-draft", "2027", "--over", "3f9a1c20b7de"], GARDEN);
  assert.equal(gone.code, 3);
  assert.match(gone.stderr, /there is no draft for 2027/);

  const { code } = JSON.parse((await goals(v, ["save-draft", "2027", "--over", "none"], GARDEN)).stdout) as View;
  v.write(DRAFT, `${readFileSync(path.join(v.root, DRAFT), "utf8")}\nA line added by hand.\n`);
  const before = files(v);
  for (const over of [code ?? "", "none"]) {
    const r = await goals(v, ["save-draft", "2027", "--over", over], OTHER);
    assert.equal(r.code, 3);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /the draft has changed since it was shown.*mycelia goals show 2027.*Nothing was changed/);
  }
  assert.deepEqual(files(v), before);
}));

test("sign-off --draft <code> signs off the draft with that code", () => withVault(async (v) => {
  const { code } = JSON.parse((await goals(v, ["save-draft", "2027", "--over", "none"], GARDEN)).stdout) as View;
  const r = await goals(v, ["sign-off", "2027", "--draft", code ?? ""]);
  assert.equal(r.code, EXIT.ok, r.stderr);
  assert.match(r.stdout, /signed off: 01-vision\/2027-goals\.md/);
  assert.equal((await shown(v)).state, "signed-off");
}));

test("sign-off --draft exits 3 and changes nothing when the draft was edited, or is gone", () => withVault(async (v) => {
  v.write(CURRENT, signed("## Secondary goals\n\n- Bake\n"));
  const { code } = JSON.parse((await goals(v, ["save-draft", "2027", "--over", "none"], GARDEN)).stdout) as View;
  // An edit that also breaks the note still counts as an edit first.
  v.write(DRAFT, readFileSync(path.join(v.root, DRAFT), "utf8").replace("- Draw a bed plan", "-"));
  const before = files(v);
  const edited = await goals(v, ["sign-off", "2027", "--draft", code ?? ""]);
  assert.equal(edited.code, 3);
  assert.match(edited.stderr, /the draft has changed since it was shown/);
  assert.deepEqual(files(v), before);

  const exists = await goals(v, ["sign-off", "2027", "--draft", "none"]);
  assert.equal(exists.code, 3);
  assert.match(exists.stderr, /the draft has changed since it was shown/);

  execFileSync("rm", [path.join(v.root, DRAFT)]);
  for (const gone of [code ?? "", "none"]) assert.equal((await goals(v, ["sign-off", "2027", "--draft", gone])).code, 3);
}));

test("with --over or --draft, the other refusals keep their exit codes", () => withVault(async (v) => {
  assert.equal((await goals(v, ["save-draft", "2027", "--over", "none"], "{not json")).code, EXIT.refused);
  assert.equal((await goals(v, ["save-draft", "2027", "--over", "none"], {})).code, EXIT.refused);
  for (const args of [
    ["save-draft", "2027", "--over"],
    ["save-draft", "2027", "--over", ""],
    ["save-draft", "27", "--over", "none"],
    ["save-draft", "2027", "{}", "--over", "none"],
    ["save-draft", "2027", "--draft", "none"],
    ["sign-off", "2027", "--draft"],
    ["sign-off", "2027", "--over", "none"],
    ["sign-off", "2027", "--draft", "a", "b"],
  ]) {
    const r = await goals(v, args, GARDEN);
    assert.equal(r.code, EXIT.usage, args.join(" "));
    assert.match(r.stderr, /^usage: mycelia goals /);
  }
}));
